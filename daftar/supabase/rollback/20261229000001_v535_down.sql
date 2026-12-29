-- التراجع من 5.3.5 إلى 5.3.4 (وقبل التراجع لـ 5.2 يتنفذ هذا أولاً ثم 20261226000001_v53_down.sql)
-- ما نحذف بيانات. اللي يرجع مثل 5.3.4: الدفتر (ledger) ومشغل إعادة فحص الروابط.
-- اللي يبقى عن قصد (آمن مع 5.3.4 و5.2، وما يستخدمونه مباشرة):
--   - نصوص الربط اللي صارت عامة تبقى عامة (رجوعها يكشف مستندات خدمة ثانية). الأصل في v535_link_backup لمدير النظام
--   - actor_name و ws_plan مقفولة على المستخدم (التطبيق ما يناديهم؛ دوال الخادم بس)
--   - storage_doc_unused تجاوب لعضو المساحة بس (نفس النتيجة داخل سياسات التخزين)
--   - report_date تبقى (دالة مساعدة ما تغيّر شي)

drop view if exists public.ledger;
create view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount when d.doc_subtype = 'credit_note' then -abs(d.amount) else d.amount end as amount,
  d.currency
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null and d.currency_confirmed
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null;

create or replace function public.documents_v53_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  if new.kind in ('lease', 'lease_cancel', 'invoice') then
    update public.documents set updated_at = now()
      where workspace_id = new.workspace_id and kind in ('receipt', 'invoice') and id <> new.id
        and linked_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists documents_v53_after on public.documents;
create trigger documents_v53_after after update of currency, unit_id, start_date, end_date, cancel_date, doc_no, kind
  on public.documents for each row execute function public.documents_v53_after();

-- رجوع دالة documents_v53 لنسخة 5.3.4 (بدون ربط المتأخرات اليدوي)
CREATE OR REPLACE FUNCTION public.documents_v53()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.documents; c int; why text; reasons text[] := coalesce(new.review_reasons, '{}');
  rd date := coalesce(new.doc_date, (now() at time zone 'utc')::date); cancel date;
begin
  -- العملة: تتأكد لما المستخدم يغيّرها أو يعلّم المستند «تمت المراجعة»
  if tg_op = 'UPDATE' and not new.currency_confirmed
     and (new.currency is distinct from old.currency or (new.reviewed and not old.reviewed)) then
    new.currency_confirmed := true;
  end if;
  if not new.currency_confirmed and not ('العملة غير مؤكدة' = any(reasons)) then reasons := reasons || 'العملة غير مؤكدة'::text; end if;
  if new.currency_confirmed then reasons := array_remove(reasons, 'العملة غير مؤكدة'); end if;

  -- الإشعار الدائن: المبالغ تنحفظ موجبة دائماً، والإشارة تنحسب في التقارير (ما تنقلب مرتين)
  if new.kind = 'invoice' and new.doc_subtype = 'credit_note' then
    new.amount := abs(new.amount); new.vat_amount := abs(new.vat_amount); new.net_amount := abs(new.net_amount);
    -- ينقص المصاريف والضريبة، مو دخل نقدي
    if not new.direction_manual then new.direction := 'out'; end if;
  end if;
  -- المرتجع (إشعار دائن) والإشعار المدين: ينربطون بالفاتورة الأصلية من رقمها، بس إذا المورد نفسه ولقينا فاتورة وحدة
  if new.kind = 'invoice' and new.doc_subtype in ('credit_note', 'debit_note') then
    if not new.link_manual then
      new.linked_id := null; new.link_issue := null;
      if public.norm_no(new.ref_no) <> '' then
        select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice' and x.id <> new.id
          and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
          and public.same_vendor(x, new);
        if c = 1 then
          select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice' and x.id <> new.id
            and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
            and public.same_vendor(x, new);
          new.linked_id := l.id; new.link_note := case when new.doc_subtype = 'debit_note' then 'إشعار مدين للفاتورة ' else 'مرتجع للفاتورة ' end || coalesce(l.doc_no, '');
          if l.currency is distinct from new.currency then new.link_issue := 'عملة الإشعار تختلف عن عملة الفاتورة الأصلية'; end if;
        elsif c > 1 then new.link_issue := 'أكثر من فاتورة بنفس الرقم ' || new.ref_no || '، اختر الأصلية';
        else new.link_issue := 'ما لقيت الفاتورة الأصلية رقم ' || new.ref_no;
        end if;
      end if;
    end if;
  end if;

  -- سند دفع لفاتورة مشتريات (مو كهرباء/ماء/إيجار): ينربط بالفاتورة إذا رقمها مكتوب
  if new.kind = 'receipt' and coalesce(new.service, 'other') = 'other' and not new.link_manual and new.linked_id is null
     and public.norm_no(new.ref_no) <> '' then
    select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice'
      and coalesce(x.doc_subtype, 'invoice') in ('invoice', 'debit_note') and public.norm_no(x.doc_no) = public.norm_no(new.ref_no);
    if c = 1 then
      select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice'
        and coalesce(x.doc_subtype, 'invoice') in ('invoice', 'debit_note') and public.norm_no(x.doc_no) = public.norm_no(new.ref_no);
      if l.currency is distinct from new.currency then new.link_issue := 'عملة السند تختلف عن عملة الفاتورة، ما انحسب دفعة';
      else new.linked_id := l.id; new.link_issue := null; new.link_note := 'دفعة للفاتورة ' || coalesce(l.doc_no, '') || coalesce(' · ' || l.party, '');
      end if;
    elsif c > 1 then new.link_issue := 'أكثر من فاتورة بنفس الرقم ' || new.ref_no || '، اختر الصحيحة';
    end if;
  end if;

  -- سند الإيجار: ما يخصم من عقد إلا إذا الوحدة والتاريخ والعملة مطابقة. عند الشك: مراجعة
  if new.kind = 'receipt' and coalesce(new.service, '') = 'rent' then
    -- غيّر المستخدم الوحدة يدوياً: نختار عقد الوحدة الجديدة
    if new.link_manual and new.unit_id is not null and (tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id
       or new.linked_id is null or not exists (select 1 from public.documents x where x.id = new.linked_id and x.kind = 'lease' and x.unit_id = new.unit_id)) then
      new.linked_id := null; new.link_note := null; new.link_issue := null;
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
        and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
        and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
      if c = 1 then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
          and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
          and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
        new.linked_id := l.id;
        new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
      elsif c > 1 then new.link_issue := 'أكثر من عقد للوحدة في تاريخ السند، اختر العقد الصحيح';
      else new.link_issue := 'ما لقيت عقد إيجار للوحدة المختارة في تاريخ السند، راجع الربط';
      end if;
    end if;
    -- الربط الآلي بالوحدة: لو فيه أكثر من عقد للوحدة في تاريخ السند، ما نختار
    if not new.link_manual and new.linked_id is not null and new.unit_id is not null
       and not exists (select 1 from public.documents x where x.id = new.linked_id
                       and public.norm_no(new.contract_no) <> '' and public.norm_no(x.contract_no) = public.norm_no(new.contract_no)) then
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
        and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
        and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
      if c > 1 then new.linked_id := null; new.link_note := null; new.link_issue := 'أكثر من عقد للوحدة في تاريخ السند، اختر العقد الصحيح'; end if;
    end if;
    -- تحقق من العقد المربوط (آلياً أو يدوياً)
    if new.linked_id is not null then
      select * into l from public.documents where id = new.linked_id;
      why := null;
      if l.kind is distinct from 'lease' or l.workspace_id is distinct from new.workspace_id then why := 'السند مربوط بمستند مو عقد إيجار';
      elsif new.unit_id is not null and l.unit_id is not null and l.unit_id <> new.unit_id then why := 'وحدة السند تختلف عن وحدة العقد';
      elsif l.currency is distinct from new.currency then why := 'عملة السند تختلف عن عملة العقد، ما انحسب من الإيجار';
      elsif l.start_date is not null and new.doc_date is not null and new.doc_date < l.start_date - 31 then why := 'تاريخ السند قبل بداية العقد';
      else
        select min(x.cancel_date) into cancel from public.documents x where x.kind = 'lease_cancel' and x.linked_id = l.id and x.workspace_id = l.workspace_id;
        if new.doc_date is not null and new.doc_date > coalesce(least(cancel, l.end_date), cancel, l.end_date) + 31 then
          why := case when cancel is not null and cancel <= coalesce(l.end_date, cancel) then 'تاريخ السند بعد إلغاء العقد' else 'تاريخ السند بعد نهاية العقد' end;
        end if;
      end if;
      if why is not null then new.linked_id := null; new.link_note := null; new.link_issue := why; end if;
    end if;
  end if;

  -- احتمال تكرار بدون رقم مستند: ما نرفض، نطلب مراجعة
  reasons := array_remove(reasons, 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة');
  if new.kind in ('invoice', 'receipt') and public.norm_no(new.doc_no) = '' and new.doc_date is not null
     and coalesce(new.amount, new.paid_amount) is not null and exists (
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.vis_class(x.kind, x.category_id) = public.vis_class(new.kind, new.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, '') = coalesce(new.doc_subtype, '') and x.doc_date = new.doc_date and x.currency = new.currency
         and coalesce(x.amount, x.paid_amount) = coalesce(new.amount, new.paid_amount)
         and public.norm_ar(coalesce(x.party, x.tenant, x.account_no, '')) = public.norm_ar(coalesce(new.party, new.tenant, new.account_no, ''))) then
    reasons := reasons || 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة'::text;
  end if;
  -- نفس الرقم والمبلغ بس المورد أو العملة غير معروفة: ما نرفض، نطلب مراجعة
  reasons := array_remove(reasons, 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)');
  -- بأي ترتيب: المجهول ثم المعروف أو العكس. موردين معروفين مختلفين ما ينعلّمون
  if new.kind in ('invoice', 'warranty', 'other') and public.norm_no(new.doc_no) <> '' and new.amount is not null and exists (
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.vis_class(x.kind, x.category_id) = public.vis_class(new.kind, new.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, 'invoice') = coalesce(new.doc_subtype, 'invoice')
         and public.norm_no(x.doc_no) = public.norm_no(new.doc_no) and x.amount is not null and abs(x.amount) = abs(new.amount)
         and (public.vendor_key(new) = '' or not new.currency_confirmed or public.vendor_key(x) = '' or not x.currency_confirmed)
         and (public.vendor_key(new) = '' or public.vendor_key(x) = '' or public.vendor_key(x) = public.vendor_key(new))) then
    reasons := reasons || 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)'::text;
  end if;
  new.review_reasons := reasons;
  return new;
end $function$;

-- Bills Center 5.3.5 (P0.5): إضافة فقط. ما نحذف أي مستند أو عمود أو ملف.
-- 1) الدفتر (ledger): نفس تاريخ التقرير في كل مكان، والسند اللي يسدد مستند مربوط ما ينحسب مرة ثانية
-- 2) تغيير خدمة/تصنيف مستند: نعيد فحص المستندات المربوطة فيه (نص الربط ما يكشف مستند من خدمة ثانية)
-- 3) بيانات قديمة: نصوص ربط انكتبت قبل الحماية وتكشف مستند من خدمة ثانية تصير عامة (الأصل محفوظ في جدول خاص)
-- 4) دوال ترجع بيانات مساحات ثانية لأي مستخدم مسجّل: نقفلها
-- التراجع: supabase/rollback/20261229000001_v535_down.sql (يرجع الدفتر والمشغل كما في 5.3.4)

-- ============ 1) الدفتر ============
-- تاريخ التقرير الموحد: تاريخ المستند ← شهر الفاتورة ← بداية العقد ← تاريخ الإنشاء الأصلي ← تاريخ الإنشاء (يوم UTC)
-- نفس ترتيب التطبيق (docDay) والمساعد (functions/ask). مواعيد الاستحقاق وفترة الخدمة أعمدتها لحالها وما تتغير
create or replace function public.report_date(d public.documents) returns date
language sql immutable set search_path = '' as $$
  select coalesce(d.doc_date, d.bill_month, d.start_date, (d.orig_created_at at time zone 'utc')::date, (d.created_at at time zone 'utc')::date)
$$;
grant execute on function public.report_date(public.documents) to authenticated;

-- السند المربوط بفاتورة أو فاتورة خدمة أو بمستند ما يشوفه المستخدم = دفعة، ما يدخل المجموع (المستند نفسه انحسب)
-- سند الإيجار المربوط بعقد، والسند غير المربوط: ينحسب
create or replace view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  public.report_date(d) as on_date,
  case when d.kind = 'receipt' then d.paid_amount when d.doc_subtype = 'credit_note' then -abs(d.amount) else d.amount end as amount,
  d.currency
from public.documents d
where d.direction in ('in', 'out') and d.currency_confirmed
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null
  and not (d.kind = 'receipt' and d.linked_id is not null
           and coalesce((select l.kind from public.documents l where l.id = d.linked_id), 'hidden') <> 'lease');

-- ============ 2) تغيير الخدمة أو التصنيف ============
-- قبل: إعادة الفحص بس لما يتغير عقد أو فاتورة، وبس لأعمدة العملة والوحدة والتواريخ والرقم والنوع.
-- الحين: أي مستند (فاتورة كهرباء أو ماء أيضاً) ولما يتغير التصنيف أو الخدمة كمان
create or replace function public.documents_v53_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  update public.documents set updated_at = now()
    where workspace_id = new.workspace_id and id <> new.id and linked_id = new.id;
  return null;
end $$;
-- 5.3.6 (P0.6-10): حالة المشغل (O/D/R/A) قبل الحذف ترجع له بالضبط بعد إعادة إنشائه (مو «شغال» دائماً)
-- بدون «on commit drop»: الملف يشتغل صح سواء انطبق كمعاملة وحدة أو سطر سطر (autocommit)
drop table if exists pg_temp._v535_trg_after;
create temp table _v535_trg_after as
  select tgenabled from pg_trigger where tgrelid = 'public.documents'::regclass and tgname = 'documents_v53_after' and not tgisinternal;
drop trigger if exists documents_v53_after on public.documents;
create trigger documents_v53_after after update of currency, unit_id, start_date, end_date, cancel_date, doc_no, kind, category_id, service
  on public.documents for each row execute function public.documents_v53_after();
do $$ declare st "char"; begin
  select tgenabled into st from _v535_trg_after;
  if st is not null and st <> 'O' then
    execute format('alter table public.documents %s trigger documents_v53_after',
      case st when 'D' then 'disable' when 'A' then 'enable always' when 'R' then 'enable replica' end);
  end if;
end $$;
drop table _v535_trg_after;

-- ============ 3) نصوص الربط القديمة ============
create table if not exists public.v535_link_backup (
  document_id uuid primary key references public.documents (id) on delete cascade,
  link_note text, link_issue text, saved_at timestamptz not null default now()
);
alter table public.v535_link_backup enable row level security;
revoke all on public.v535_link_backup from public, anon, authenticated;

insert into public.v535_link_backup (document_id, link_note, link_issue)
select d.id, d.link_note, d.link_issue
from public.documents d left join public.documents l on l.id = d.linked_id
where (d.link_note is not null and l.id is not null and public.vis_class(l.kind, l.category_id) <> public.vis_class(d.kind, d.category_id)
       and d.link_note is distinct from 'مربوط بـ' || public.kind_ar(l.kind))
   or d.link_issue like 'ربطته بعقد المستأجر %'
on conflict (document_id) do nothing;

-- التنظيف بدون تشغيل مشغلات الحساب (ما تتغير مبالغ ولا أسباب مراجعة ولا «آخر تعديل»)
-- 5.3.6 (P0.6-10): نوقف بس المشغلات اللي تشتغل فعلاً على تعديل link_note/link_issue (مشغلات UPDATE بدون قائمة أعمدة أو قائمتها فيها هالعمودين)،
-- ونحفظ حالة كل واحد (O/D/R/A) ونرجعها حرفياً. الموقف من قبل (D) ما نلمسه. كل الملف معاملة وحدة، وALTER TABLE يقفل الجدول لين النهاية
do $$
declare t record; cols int2[];
begin
  cols := array[(select attnum from pg_attribute where attrelid = 'public.documents'::regclass and attname = 'link_note'),
                (select attnum from pg_attribute where attrelid = 'public.documents'::regclass and attname = 'link_issue')];
  create temp table _v535_trg on commit drop as
    select tgname, tgenabled from pg_trigger
    where tgrelid = 'public.documents'::regclass and not tgisinternal and tgenabled <> 'D'
      and (tgtype & 16) <> 0
      and (coalesce(cardinality(tgattr::int2[]), 0) = 0 or tgattr::int2[] && cols);
  for t in select * from _v535_trg loop
    execute format('alter table public.documents disable trigger %I', t.tgname);
  end loop;
  update public.documents d set link_note = 'مربوط بـ' || public.kind_ar(l.kind)
    from public.documents l
    where l.id = d.linked_id and d.link_note is not null
      and public.vis_class(l.kind, l.category_id) <> public.vis_class(d.kind, d.category_id)
      and d.link_note is distinct from 'مربوط بـ' || public.kind_ar(l.kind);
  update public.documents set link_issue = 'ربطته بعقد حسب اسم المستأجر، تأكد منه' where link_issue like 'ربطته بعقد المستأجر %';
  for t in select * from _v535_trg loop
    execute format('alter table public.documents %s trigger %I',
      case t.tgenabled when 'A' then 'enable always' when 'R' then 'enable replica' else 'enable' end, t.tgname);
  end loop;
  drop table _v535_trg;
end $$;

-- ============ 4) دوال تكشف بيانات مساحات ثانية ============
-- actor_name(مساحة، مستخدم) كانت ترجع اسم أي عضو في أي مساحة لأي مستخدم مسجّل.
-- تستخدمها دوال الخادم بس (تشتغل بصلاحية صاحبها)، فالمستخدم ما يحتاج ينفذها مباشرة
revoke execute on function public.actor_name(uuid, uuid) from public, anon, authenticated;
-- ws_plan تبقى (قبول الدعوة يحتاجها قبل العضوية، والتطبيق يستخدمها). تكشف اسم الخطة بس لمن يعرف معرّف المساحة: موثقة كحد متبقي منخفض
-- هل مسار الملف مستخدم؟ كانت تجاوب عن ملفات مساحات ثانية. الحين تجاوب لعضو المساحة بس (نفس النتيجة داخل سياسات التخزين)
create or replace function public.storage_doc_unused(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_member(public.path_ws(p_name)) and not exists (select 1 from public.storage_docs(p_name))
$$;

-- ===== 5.3.5 (10) دفعة متأخرات إيجار بعد إلغاء العقد أو نهايته =====
-- قبل: السند بعد الإلغاء ما ينربط أبداً، حتى لو المستخدم اختار الوحدة بنفسه، فالمتأخرات ما تنحسب
-- الربط الآلي باقي مثل ما هو (مراجعة). الربط اليدوي يقبله، ويروح للشهور غير الملغاة الأقدم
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
      else
        -- 5.3.5: دفعة متأخرات بعد نهاية العقد أو إلغائه، والمستخدم اختار الوحدة بنفسه:
        -- نربطها بعقد الوحدة اللي بدأ قبل السند، لو هو عقد واحد (أو واحد فقط رقمه يطابق رقم العقد في السند)
        select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id and x.start_date <= rd
          and (public.norm_no(new.contract_no) = '' or public.norm_no(x.contract_no) = public.norm_no(new.contract_no));
        if c = 1 then
          select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id and x.start_date <= rd
            and (public.norm_no(new.contract_no) = '' or public.norm_no(x.contract_no) = public.norm_no(new.contract_no));
          new.linked_id := l.id;
          new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
        else new.link_issue := 'ما لقيت عقد إيجار للوحدة المختارة في تاريخ السند، راجع الربط';
        end if;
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
        -- 5.3.5: الربط اليدوي (المستخدم اختار الوحدة) يقبل دفعة بعد الإلغاء أو النهاية: متأخرات تنحسب على الشهور المستحقة قبل الإلغاء
        if new.doc_date is not null and not new.link_manual and new.doc_date > coalesce(least(cancel, l.end_date), cancel, l.end_date) + 31 then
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

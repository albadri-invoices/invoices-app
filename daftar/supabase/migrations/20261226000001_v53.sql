-- نسخة 5.3: إصلاحات سلامة البيانات. ما ينحذف أي مستند ولا أي عمود.
-- يغيّر: أعمدة جديدة، دوال التكرار، عرض جدول الإيجار، عرض التنبيهات، عرض الدفتر، ويعيد بناء جدول مفاتيح التكرار المساعد.
-- التراجع: supabase/rollback/20261226000001_v53_down.sql (مجرّب في tests/migration-test.sh)

-- ============ 1) أعمدة جديدة ============
alter table public.documents
  add column if not exists net_amount numeric(14, 3),
  add column if not exists balance_due numeric(14, 3),
  add column if not exists due_date date,
  add column if not exists doc_subtype text,
  -- false = العملة مخمّنة (مو مكتوبة أو غير مدعومة): المستند ما يدخل المجاميع لين يأكدها المستخدم
  add column if not exists currency_confirmed boolean not null default true,
  -- السداد: التقريب المكتوب في الفاتورة (المستحق = الإجمالي + التقريب − المدفوع)، ومرجع الدفعة المقدمة
  add column if not exists rounding_amount numeric(14, 3),
  add column if not exists prepaid_ref text,
  -- السند المربوط بفاتورة فيها مدفوع مقدماً: هل هو نفس الدفعة المقدمة (prepaid) أو دفعة مستقلة (extra)؟ يحددها المستخدم
  add column if not exists pay_role text,
  -- وقت الإضافة الأصلي لمستند مسترجع من نسخة احتياطية (سند بدون تاريخ يتأرخ فيه في التقارير). يتكتب عند الإضافة بس
  add column if not exists orig_created_at timestamptz;
do $$ begin
  alter table public.documents add constraint documents_orig_created_check check (orig_created_at is null or orig_created_at <= now() + interval '1 day');
exception when duplicate_object then null; end $$;
grant insert (orig_created_at) on public.documents to authenticated;
do $$ begin
  alter table public.documents add constraint documents_pay_role_check check (pay_role is null or pay_role in ('prepaid', 'extra'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.documents add constraint documents_prepaid_ref_len check (prepaid_ref is null or length(prepaid_ref) <= 60);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.documents add constraint documents_doc_subtype_check
    check (doc_subtype is null or doc_subtype in ('invoice', 'credit_note', 'debit_note', 'receipt'));
exception when duplicate_object then null; end $$;
grant insert (net_amount, balance_due, due_date, doc_subtype, currency_confirmed, rounding_amount, prepaid_ref, pay_role),
  update (net_amount, balance_due, due_date, doc_subtype, currency_confirmed, rounding_amount, prepaid_ref, pay_role) on public.documents to authenticated;

-- ============ 2) هوية المورد ومفاتيح التكرار ============
-- الرقم الضريبي كامل بحروفه (OM1100012345 غير SA1100012345)، وإلا الاسم كامل بعد التوحيد (مو أول 20 حرف)
create or replace function public.vendor_key(d public.documents) returns text
language sql immutable as $$
  select coalesce(nullif(upper(regexp_replace(coalesce(d.vat_no, ''), '[^0-9A-Za-z]', '', 'g')), ''),
                  nullif('n:' || md5(public.norm_ar(coalesce(d.party, ''))), 'n:' || md5('')), '')
$$;

-- نفس المورد؟ الرقم الضريبي إذا موجود في الاثنين، وإلا الاسم. بدون أي معلومة عن المورد في الجديد: نقبل
create or replace function public.same_vendor(a public.documents, b public.documents) returns boolean
language sql immutable as $$
  select case
    when coalesce(b.vat_no, '') = '' and coalesce(b.party, '') = '' then true
    when coalesce(a.vat_no, '') <> '' and coalesce(b.vat_no, '') <> '' then public.vendor_key(a) = public.vendor_key(b)
    else public.norm_ar(coalesce(a.party, '')) = public.norm_ar(coalesce(b.party, '')) end
$$;

-- مفاتيح «رفض أكيد» فقط. الحالات غير الأكيدة (بدون رقم مستند) صارت تنبيه مراجعة بدل رفض.
create or replace function public.doc_keys_for(d public.documents) returns text[]
language plpgsql immutable as $$
declare n text := public.norm_no(d.doc_no); c text := public.norm_no(d.contract_no);
  a text := public.norm_acct(coalesce(nullif(d.account_no, ''), d.consumer_no));
  b text := case when d.amount is null then null else round(abs(d.amount) * 1000)::bigint::text end;
  t text := coalesce(nullif(d.doc_subtype, ''), 'invoice');
  k text[] := '{}';
begin
  if d.img_hash is not null and d.img_hash <> '' then k := k || ('img|' || d.img_hash); end if;
  case d.kind
    when 'invoice', 'warranty', 'other' then
      -- رفض أكيد بس لما هوية المورد والعملة معروفة ومؤكدة. غير كذا: مراجعة بشرية (في documents_v53)
      if n <> '' and b is not null and public.vendor_key(d) <> '' and coalesce(d.currency, '') <> '' and d.currency_confirmed then
        k := k || ('inv2|' || public.vendor_key(d) || '|' || t || '|' || n || '|' || b || '|' || d.currency);
      end if;
    when 'electricity', 'water' then
      if a <> '' and d.bill_month is not null then k := k || ('ut|' || d.kind || '|' || a || '|' || to_char(d.bill_month, 'YYYY-MM')); end if;
      if n <> '' then k := k || ('utb|' || n); end if;
    when 'lease' then
      if c <> '' then k := k || ('ls|' || c); end if;
    when 'lease_cancel' then
      if c <> '' then k := k || ('lc|' || c || '|' || coalesce(d.cancel_date::text, '')); end if;
    when 'receipt' then
      if n <> '' then k := k || ('rc|' || coalesce(d.service, '') || '|' || n); end if;
  end case;
  return k;
end $$;

create or replace function public.dup_reason(d public.documents, key text, e public.documents) returns text
language sql immutable as $$
  select case split_part(key, '|', 1)
    when 'img' then 'نفس الصورة مرفوعة من قبل'
    when 'inv' then 'فاتورة بنفس الرقم ' || coalesce(e.doc_no, '') || ' ونفس المبلغ ' || public.fmt3(e.amount) || ' موجودة من قبل'
    when 'inv2' then 'فاتورة من نفس المورد بنفس الرقم ' || coalesce(e.doc_no, '') || ' ونفس المبلغ ' || public.fmt3(e.amount) || ' موجودة من قبل'
    when 'inv0' then 'فاتورة بنفس التاريخ والمبلغ ' || public.fmt3(e.amount) || ' ونفس الجهة موجودة من قبل'
    when 'ut' then public.kind_ar(d.kind) || ' لنفس الحساب ' || coalesce(e.account_no, d.account_no, '') || ' ونفس الشهر ' || public.month_ar(e.bill_month) || ' موجودة من قبل'
    when 'utb' then 'فاتورة بنفس الرقم ' || coalesce(e.doc_no, '') || ' موجودة من قبل'
    when 'ls' then 'عقد الإيجار رقم ' || coalesce(e.contract_no, '') || ' موجود من قبل'
    when 'lc' then 'إلغاء العقد رقم ' || coalesce(e.contract_no, '') || ' بنفس تاريخ الإلغاء موجود من قبل'
    when 'rc' then 'السند رقم ' || coalesce(e.doc_no, '') || ' موجود من قبل'
    when 'rc0' then 'سند بنفس التاريخ والمبلغ ' || public.fmt3(e.paid_amount) || ' موجود من قبل'
    else 'المستند موجود من قبل' end
$$;

-- إعادة بناء المفاتيح مع تقرير بأي تعارض (الجدول مقفول عن المستخدمين؛ للمراجعة قبل وبعد التحديث)
create table if not exists public.v53_key_report (
  at timestamptz not null default now(), document_id uuid, workspace_id uuid, key text, conflict_with uuid, note text);
alter table public.v53_key_report enable row level security;
revoke all on public.v53_key_report from anon, authenticated;
do $$
declare r record; o uuid;
begin
  insert into public.v53_key_report (note, key) select 'removed_keys', split_part(key, '|', 1) || ':' || count(*) from public.doc_keys
    where key like 'inv|%' or key like 'inv0|%' or key like 'rc0|%' group by split_part(key, '|', 1);
  delete from public.doc_keys where key like 'inv|%' or key like 'inv0|%' or key like 'rc0|%';
  for r in select d.workspace_id, d.id, k from public.documents d cross join lateral unnest(public.doc_keys_for(d)) as k
           where k like 'inv2|%' order by d.created_at, d.id loop
    select document_id into o from public.doc_keys where workspace_id = r.workspace_id and key = r.k;
    if found then
      if o <> r.id then insert into public.v53_key_report (document_id, workspace_id, key, conflict_with, note) values (r.id, r.workspace_id, r.k, o, 'conflict'); end if;
    else
      insert into public.doc_keys (workspace_id, key, document_id) values (r.workspace_id, r.k, r.id);
    end if;
  end loop;
  insert into public.v53_key_report (note, key) select 'inv2_keys', count(*)::text from public.doc_keys where key like 'inv2|%';
end $$;

-- ============ 3) قواعد 5.3 عند كل حفظ ============
-- (تشتغل بعد documents_before وقبل documents_zcategory حسب ترتيب الأسماء)
-- هل المستخدم اللي يحفظ يقدر يشوف هالمستند؟ الربط الآلي وتنبيهات التكرار ورسائل الرفض ما تعتمد على (ولا تكشف) مستندات
-- خارج صلاحيته، حتى داخل نفس المساحة (موظف محصور في خدمات معينة). العمليات الآلية (service_role) تشوف الكل
create or replace function public.v53_actor_sees(ws uuid, k text, cat uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- pg_trigger_depth() > 1: تحديث متسلسل من النظام (مثلاً تعديل عقد يعيد فحص سنداته). يتحسب بنظرة المساحة كاملة،
  -- عشان صلاحية الموظف اللي عدّل العقد ما تشيل تنبيه تكرار من سند هو ما يشوفه. النتيجة ما تنعرض له
  select auth.uid() is null or coalesce(auth.role(), '') = 'service_role' or pg_trigger_depth() > 1
    or (public.is_member(ws) and public.can_see(ws, k, cat))
$$;

-- رفض التكرار: إذا المستند الموجود خارج صلاحية المستخدم، ما نكشف رقمه ولا مبلغه
create or replace function public.documents_keys() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text; e public.documents; owner uuid;
begin
  delete from public.doc_keys where document_id = new.id;
  foreach k in array public.doc_keys_for(new) loop
    select document_id into owner from public.doc_keys where workspace_id = new.workspace_id and key = k;
    if found then
      select * into e from public.documents where id = owner;
      if public.v53_actor_sees(e.workspace_id, e.kind, e.category_id) then
        raise exception '%', public.dup_reason(new, k, e) using errcode = 'PT409', detail = owner::text, hint = 'duplicate';
      else
        raise exception 'المستند موجود من قبل في المساحة (في خدمة ما عندك صلاحية عليها)' using errcode = 'PT409', hint = 'duplicate';
      end if;
    end if;
    begin
      insert into public.doc_keys (workspace_id, key, document_id) values (new.workspace_id, k, new.id);
    exception when unique_violation then
      raise exception 'المستند موجود من قبل (رُفع في نفس اللحظة)' using errcode = 'PT409', hint = 'duplicate';
    end;
  end loop;
  return null;
end $$;

create or replace function public.documents_v53() returns trigger
language plpgsql security definer set search_path = '' as $$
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
        select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'invoice' and x.id <> new.id
          and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
          and public.same_vendor(x, new);
        if c = 1 then
          select * into l from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'invoice' and x.id <> new.id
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
    select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'invoice'
      and coalesce(x.doc_subtype, 'invoice') in ('invoice', 'debit_note') and public.norm_no(x.doc_no) = public.norm_no(new.ref_no);
    if c = 1 then
      select * into l from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'invoice'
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
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'lease' and x.unit_id = new.unit_id
        and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
        and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
      if c = 1 then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'lease' and x.unit_id = new.unit_id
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
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.kind = 'lease' and x.unit_id = new.unit_id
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
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, '') = coalesce(new.doc_subtype, '') and x.doc_date = new.doc_date and x.currency = new.currency
         and coalesce(x.amount, x.paid_amount) = coalesce(new.amount, new.paid_amount)
         and public.norm_ar(coalesce(x.party, x.tenant, x.account_no, '')) = public.norm_ar(coalesce(new.party, new.tenant, new.account_no, ''))) then
    reasons := reasons || 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة'::text;
  end if;
  -- نفس الرقم والمبلغ بس المورد أو العملة غير معروفة: ما نرفض، نطلب مراجعة
  reasons := array_remove(reasons, 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)');
  -- بأي ترتيب: المجهول ثم المعروف أو العكس. موردين معروفين مختلفين ما ينعلّمون
  if new.kind in ('invoice', 'warranty', 'other') and public.norm_no(new.doc_no) <> '' and new.amount is not null and exists (
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.v53_actor_sees(x.workspace_id, x.kind, x.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, 'invoice') = coalesce(new.doc_subtype, 'invoice')
         and public.norm_no(x.doc_no) = public.norm_no(new.doc_no) and x.amount is not null and abs(x.amount) = abs(new.amount)
         and (public.vendor_key(new) = '' or not new.currency_confirmed or public.vendor_key(x) = '' or not x.currency_confirmed)
         and (public.vendor_key(new) = '' or public.vendor_key(x) = '' or public.vendor_key(x) = public.vendor_key(new))) then
    reasons := reasons || 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)'::text;
  end if;
  new.review_reasons := reasons;
  return new;
end $$;
drop trigger if exists documents_v53 on public.documents;
create trigger documents_v53 before insert or update on public.documents
  for each row execute function public.documents_v53();

-- لما يتغير عقد أو فاتورة، نعيد فحص السندات والمرتجعات المربوطة فيه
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

-- العروض تنعاد بأعمدة جديدة (العملة)، فنحذفها ونعيد إنشاءها
drop view if exists public.alerts;
drop view if exists public.alerts_all;
drop view if exists public.rent_schedule;
drop view if exists public.ledger;

-- ============ 4) جدول الإيجار: تخصيص الدفعة لشهرها، وفي أي تاريخ ============
-- السند اللي فيه «الفترة» يروح لقسط ذاك الشهر أولاً؛ الباقي (وبدون فترة) يسدد الأقدم فالأقدم.
-- نحسب سندات الإيجار المربوطة بنفس عملة العقد فقط، وبتاريخها حتى تاريخ التقرير.
create or replace function public.rent_rows(p_ws uuid, p_date date)
returns table (lease_id uuid, workspace_id uuid, unit_id uuid, property_id uuid, tenant text, contract_no text, monthly_rent numeric,
  paid_total numeric, cancel_date date, installment int, due_date date, paid_amount numeric, status text, currency text)
language sql stable security invoker set search_path = '' as $$
  with l as (
    select d.id, d.workspace_id, d.unit_id, d.property_id, d.tenant, d.contract_no, d.currency, d.start_date, d.months, d.monthly_rent,
      (select min(c.cancel_date) from public.documents c where c.kind = 'lease_cancel' and c.linked_id = d.id and c.workspace_id = d.workspace_id and c.cancel_date <= p_date) as cancel_date
    from public.documents d
    where (p_ws is null or d.workspace_id = p_ws) and d.kind = 'lease' and d.lease_role = 'landlord'
      and d.start_date is not null and d.months > 0 and d.monthly_rent > 0
      and d.currency_confirmed  -- عقد عملته غير مؤكدة ما يدخل التسوية لين يتأكد
  ), r as (
    select r.linked_id, r.paid_amount, date_trunc('month', r.bill_month)::date as per
    from public.documents r join l on l.id = r.linked_id and r.workspace_id = l.workspace_id
    where r.kind = 'receipt' and r.service = 'rent' and r.paid_amount > 0 and r.currency = l.currency and r.currency_confirmed
      and coalesce(r.doc_date, r.orig_created_at::date, r.created_at::date) <= p_date
      -- سند «قد يكون مكرر» ما ينحسب دفعة لين يراجعه المستخدم
      and (r.reviewed or not exists (select 1 from unnest(r.review_reasons) x where x like 'قد يكون مكرر%'))
  ), i as (
    select l.*, g.n, (l.start_date + make_interval(months => g.n))::date as due,
      date_trunc('month', l.start_date + make_interval(months => g.n))::date as mon
    from l cross join lateral generate_series(0, l.months - 1) as g(n)
  ), s as (
    select i.*, (i.cancel_date is not null and i.due >= i.cancel_date) as cancelled,
      coalesce((select sum(r.paid_amount) from r where r.linked_id = i.id and r.per = i.mon), 0) as spec
    from i
  ), pool as (
    select l.id,
      coalesce((select sum(r.paid_amount) from r where r.linked_id = l.id and (r.per is null or not exists (
        select 1 from s where s.id = l.id and s.mon = r.per and not s.cancelled))), 0)
      + coalesce((select sum(greatest(0, s.spec - case when s.cancelled then 0 else s.monthly_rent end)) from s where s.id = l.id), 0) as amt,
      coalesce((select sum(r.paid_amount) from r where r.linked_id = l.id), 0) as total
    from l
  ), g as (
    select s.*, p.amt as pool_amt, p.total,
      case when s.cancelled then 0 else s.monthly_rent - least(s.monthly_rent, s.spec) end as gap
    from s join pool p on p.id = s.id
  ), a as (
    select g.*, coalesce(sum(g.gap) over (partition by g.id order by g.n rows between unbounded preceding and 1 preceding), 0) as gap_before
    from g
  )
  select a.id, a.workspace_id, a.unit_id, a.property_id, a.tenant, a.contract_no, a.monthly_rent, a.total, a.cancel_date, (a.n + 1)::int, a.due,
    -- القسط الملغى ما يتخصص له شي: دفعته (إن وجدت) راحت للأقساط الثانية، فما ننحسبها مرتين. مجموع الأقساط ≤ المدفوع الفعلي
    (case when a.cancelled then 0
          else least(a.monthly_rent, a.spec) + least(a.gap, greatest(0, a.pool_amt - a.gap_before)) end)::numeric(14, 3),
    case
      when a.cancelled then 'cancelled'
      when least(a.monthly_rent, a.spec) + least(a.gap, greatest(0, a.pool_amt - a.gap_before)) >= a.monthly_rent - 0.0005 then 'paid'
      when a.due + 5 < p_date then 'late'
      when least(a.monthly_rent, a.spec) + least(a.gap, greatest(0, a.pool_amt - a.gap_before)) > 0 then 'partial'
      else 'upcoming'
    end,
    a.currency
  from a
  order by a.id, a.n
$$;
grant execute on function public.rent_rows(uuid, date) to authenticated;

create view public.rent_schedule with (security_invoker = true) as
select lease_id, workspace_id, unit_id, property_id, tenant, contract_no, monthly_rent, paid_total, cancel_date,
  installment, due_date, paid_amount, status, currency
from public.rent_rows(null, current_date);

create or replace function public.rent_schedule_asof(p_ws uuid, p_date date)
returns table (lease_id uuid, unit_id uuid, property_id uuid, tenant text, contract_no text, currency text, installment int,
  due_date date, monthly_rent numeric, paid_amount numeric, status text)
language sql stable security invoker set search_path = '' as $$
  select lease_id, unit_id, property_id, tenant, contract_no, currency, installment, due_date, monthly_rent, paid_amount, status
  from public.rent_rows(p_ws, p_date) where p_ws is not null
$$;
grant execute on function public.rent_schedule_asof(uuid, date) to authenticated;

-- ============ 5) الدفتر: المرتجع بالسالب، والعملة غير المؤكدة ما تدخل ============
create view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount when d.doc_subtype = 'credit_note' then -abs(d.amount) else d.amount end as amount,
  d.currency
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null and d.currency_confirmed
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null;

-- ============ 6) التنبيهات: كل تنبيه بعملة مستنده، وما نقارن عملات مختلفة ============
create index if not exists documents_dup_amount_idx on public.documents (workspace_id, amount, (public.norm_ar(party))) where kind = 'invoice';
create or replace function public.dup_amount_prev(p_ws uuid, p_id uuid, p_amount numeric, p_currency text, p_date date, p_created timestamptz, p_party text)
returns table (doc_date date, amount numeric)
language sql stable security definer set search_path = '' as $$
  select x.doc_date, x.amount from public.documents x
  where x.workspace_id = p_ws and x.kind = 'invoice' and x.amount = p_amount and x.currency = p_currency and x.currency_confirmed
    and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_ar(x.party) = public.norm_ar(p_party)
    and x.id <> p_id and x.doc_date between p_date - 31 and p_date and (x.doc_date < p_date or x.created_at < p_created)
    -- العضو يشوف بس اللي مسموح له؛ دوال الخادم (service_role) تشوف الكل
    and (coalesce(auth.role(), '') = 'service_role' or (public.is_member(p_ws) and public.can_see(x.workspace_id, x.kind, x.category_id)))
  order by x.doc_date desc limit 1
$$;
revoke execute on function public.dup_amount_prev(uuid, uuid, numeric, text, date, timestamptz, text) from public, anon;
grant execute on function public.dup_amount_prev(uuid, uuid, numeric, text, date, timestamptz, text) to authenticated;

create view public.alerts_all with (security_invoker = true) as
select 'rent_late'::text as alert, s.workspace_id, s.lease_id as doc_id, s.unit_id, s.property_id,
  count(*)::int as n, sum(s.monthly_rent - s.paid_amount)::numeric(14, 3) as amount, min(s.due_date) as ref_date,
  null::numeric as other_amount, max(s.tenant) as label, max(s.currency) as currency
from public.rent_schedule s where s.status = 'late'
group by s.workspace_id, s.lease_id, s.unit_id, s.property_id
union all
select 'lease_ending', d.workspace_id, d.id, d.unit_id, d.property_id, (d.end_date - current_date)::int, case when d.currency_confirmed then d.monthly_rent end, d.end_date, null,
  coalesce(d.tenant, d.landlord), d.currency
from public.documents d
where d.kind = 'lease' and d.end_date between current_date and current_date + 60
  and not exists (select 1 from public.documents c where c.kind = 'lease_cancel' and c.linked_id = d.id)
union all
select 'receipt_unlinked', d.workspace_id, d.id, d.unit_id, d.property_id, 1, case when d.currency_confirmed then d.paid_amount end, d.doc_date, null, coalesce(d.tenant, d.account_no), d.currency
from public.documents d where d.kind = 'receipt' and d.linked_id is null
union all
select 'bill_spike', b.workspace_id, b.id, b.unit_id, b.property_id,
  round((b.amount / nullif(p.amount, 0) - 1) * 100)::int, b.amount, b.bill_month, p.amount, b.account_no, b.currency
from public.documents b
join lateral (
  select x.amount from public.documents x
  where x.workspace_id = b.workspace_id and x.kind = b.kind and x.bill_month = (b.bill_month - interval '1 year')::date and x.currency = b.currency and x.currency_confirmed
    and public.norm_acct(coalesce(x.account_no, x.consumer_no)) = public.norm_acct(coalesce(b.account_no, b.consumer_no))
  order by x.created_at limit 1
) p on true
where b.kind in ('electricity', 'water') and b.bill_month >= (current_date - interval '120 days')::date
  and p.amount > 0 and b.amount > p.amount * 1.4 and b.amount - p.amount >= 3 and b.currency_confirmed
union all
select 'warranty_ending', d.workspace_id, d.id, d.unit_id, d.property_id, (d.warranty_until - current_date)::int, case when d.currency_confirmed then d.amount end, d.warranty_until, null,
  coalesce(d.description, d.party), d.currency
from public.documents d
where d.warranty_until between current_date and current_date + 45
union all
select 'dup_amount', d.workspace_id, d.id, d.unit_id, d.property_id, (d.doc_date - p.doc_date)::int, d.amount, d.doc_date, p.amount, d.party, d.currency
from public.documents d
join lateral public.dup_amount_prev(d.workspace_id, d.id, d.amount, d.currency, d.doc_date, d.created_at, d.party) p on true
where d.kind = 'invoice' and coalesce(d.doc_subtype, 'invoice') = 'invoice' and d.currency_confirmed
  and d.amount >= 1 and d.party is not null and d.doc_date >= current_date - 120;

create view public.alerts with (security_invoker = true) as
select a.* from public.alerts_all a
where not exists (select 1 from public.alert_dismissals x where x.workspace_id = a.workspace_id and x.alert = a.alert and x.doc_id = a.doc_id);


-- ============ 8) فحص العملات القديمة (قبل 5.3) ============
-- المستندات القديمة اعتبرناها «مؤكدة» عشان ما تختفي المجاميع فجأة. لكن اللي انقرت آلياً قبل 5.3 ممكن عملتها كانت مخمّنة.
-- هذي القائمة تعرضها للمالك بدون أي تعديل جماعي: هو يأكد كل وحدة أو يعلّمها «غير مؤكدة».
do $$ begin
  if to_regprocedure('public.v53_installed_at()') is null then
    execute format('create function public.v53_installed_at() returns timestamptz language sql immutable as %L',
      'select ' || quote_literal(now()::text) || '::timestamptz');
  end if;
end $$;
create table if not exists public.currency_checks (
  document_id uuid primary key references public.documents on delete cascade,
  workspace_id uuid not null references public.workspaces on delete cascade,
  checked_by uuid default auth.uid(),
  checked_at timestamptz not null default now()
);
alter table public.currency_checks enable row level security;
drop policy if exists cc_select on public.currency_checks;
create policy cc_select on public.currency_checks for select to authenticated
  using (public.is_member(workspace_id) and exists (select 1 from public.documents d where d.id = document_id));
drop policy if exists cc_insert on public.currency_checks;
create policy cc_insert on public.currency_checks for insert to authenticated
  with check (checked_by = auth.uid() and public.has_perm(workspace_id, 'edit')
    and exists (select 1 from public.documents d where d.id = document_id and d.workspace_id = currency_checks.workspace_id));
revoke update, delete on public.currency_checks from anon, authenticated;

create or replace function public.legacy_currency_candidates(p_ws uuid)
returns table (id uuid, kind text, doc_no text, party text, doc_date date, amount numeric, currency text, source text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.kind, d.doc_no, coalesce(d.party, d.tenant, d.landlord, d.account_no), coalesce(d.doc_date, d.bill_month, d.start_date),
    coalesce(d.amount, d.paid_amount, d.monthly_rent), d.currency, d.source, d.created_at
  from public.documents d
  where d.workspace_id = p_ws and d.created_at < public.v53_installed_at()
    and d.source in ('ai', 'qr', 'xml', 'import') and d.currency_confirmed
    and coalesce(d.amount, d.paid_amount, d.monthly_rent) is not null
    and not exists (select 1 from public.currency_checks c where c.document_id = d.id)
  order by d.created_at desc
$$;
grant execute on function public.legacy_currency_candidates(uuid) to authenticated;

-- 5.3.3: إعادة الترقية بعد تراجع: نشيل علامة «تقارير 5.2 ما تحسبه صح» ونرجّع حالة المراجعة الأصلية
-- (إلا إذا المستخدم راجعه بنفسه وهو على 5.2: نخلي مراجعته)
do $$
begin
  if to_regclass('public.v53_rollback_report') is not null then
    alter table public.documents disable trigger user;
    update public.documents d
      set review_reasons = array_remove(d.review_reasons, 'من نسخة 5.3: تقارير 5.2 ما تحسب هذا المستند صح، لا تعتمدها فيه'),
          reviewed = d.reviewed or coalesce((select r.key = 'reviewed=true' from public.v53_rollback_report r
                     where r.document_id = d.id and r.note like 'limited_52:%' order by r.at desc limit 1), false)
      where 'من نسخة 5.3: تقارير 5.2 ما تحسب هذا المستند صح، لا تعتمدها فيه' = any (d.review_reasons);
    alter table public.documents enable trigger user;
  end if;
end $$;

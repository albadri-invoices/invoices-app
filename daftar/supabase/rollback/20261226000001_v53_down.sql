-- التراجع عن نسخة 5.3 (يرجّع سلوك 5.2 بالضبط). مجرّب في tests/migration-test.sh
-- ما يحذف أي مستند. الأعمدة الجديدة تبقى (فاضية/افتراضية) عشان ما تضيع أي قيمة انكتبت فيها؛ ما تأثر على 5.2.
begin;
drop trigger if exists documents_v53 on public.documents;
drop trigger if exists documents_v53_after on public.documents;
drop trigger if exists documents_relink on public.documents;
drop trigger if exists documents_subtype on public.documents;
drop view if exists public.alerts;
drop view if exists public.alerts_all;
drop view if exists public.rent_schedule;
drop view if exists public.ledger;
drop function if exists public.rent_schedule_asof(uuid, date);
drop function if exists public.rent_rows(uuid, date);
drop function if exists public.dup_amount_prev(uuid, uuid, numeric, text, date, timestamptz, text);
drop function if exists public.dup_amount_prev(uuid, uuid, numeric, date, timestamptz, text);
drop function if exists public.documents_v53();
drop function if exists public.documents_v53_after();
drop function if exists public.documents_relink();
drop function if exists public.documents_subtype();
drop index if exists public.documents_dup_amount_idx;

-- دوال التكرار كما في 5.2
create or replace function public.doc_keys_for(d public.documents) returns text[]
language plpgsql immutable as $$
declare n text := public.norm_no(d.doc_no); c text := public.norm_no(d.contract_no);
  a text := public.norm_acct(coalesce(nullif(d.account_no, ''), d.consumer_no));
  b text := case when d.amount is null then null else round(d.amount * 1000)::bigint::text end;
  k text[] := '{}';
begin
  if d.img_hash is not null and d.img_hash <> '' then k := k || ('img|' || d.img_hash); end if;
  case d.kind
    when 'invoice', 'warranty', 'other' then
      if n <> '' and b is not null then k := k || ('inv|' || n || '|' || b);
      elsif n = '' and d.doc_date is not null and b is not null and d.amount > 0 then
        k := k || ('inv0|' || d.doc_date || '|' || b || '|' || left(public.norm_ar(coalesce(d.party, d.description)), 12));
      end if;
    when 'electricity', 'water' then
      if a <> '' and d.bill_month is not null then k := k || ('ut|' || d.kind || '|' || a || '|' || to_char(d.bill_month, 'YYYY-MM')); end if;
      if n <> '' then k := k || ('utb|' || n); end if;
    when 'lease' then
      if c <> '' then k := k || ('ls|' || c); end if;
    when 'lease_cancel' then
      if c <> '' then k := k || ('lc|' || c || '|' || coalesce(d.cancel_date::text, '')); end if;
    when 'receipt' then
      if n <> '' then k := k || ('rc|' || coalesce(d.service, '') || '|' || n);
      elsif d.doc_date is not null and d.paid_amount is not null then
        k := k || ('rc0|' || d.doc_date || '|' || round(d.paid_amount * 1000)::bigint || '|' || left(public.norm_ar(coalesce(d.tenant, d.account_no, '')), 12));
      end if;
  end case;
  return k;
end $$;

create or replace function public.dup_reason(d public.documents, key text, e public.documents) returns text
language sql immutable as $$
  select case split_part(key, '|', 1)
    when 'img' then 'نفس الصورة مرفوعة من قبل'
    when 'inv' then 'فاتورة بنفس الرقم ' || coalesce(e.doc_no, '') || ' ونفس المبلغ ' || public.fmt3(e.amount) || ' موجودة من قبل'
    when 'inv0' then 'فاتورة بنفس التاريخ والمبلغ ' || public.fmt3(e.amount) || ' ونفس الجهة موجودة من قبل'
    when 'ut' then public.kind_ar(d.kind) || ' لنفس الحساب ' || coalesce(e.account_no, d.account_no, '') || ' ونفس الشهر ' || public.month_ar(e.bill_month) || ' موجودة من قبل'
    when 'utb' then 'فاتورة بنفس الرقم ' || coalesce(e.doc_no, '') || ' موجودة من قبل'
    when 'ls' then 'عقد الإيجار رقم ' || coalesce(e.contract_no, '') || ' موجود من قبل'
    when 'lc' then 'إلغاء العقد رقم ' || coalesce(e.contract_no, '') || ' بنفس تاريخ الإلغاء موجود من قبل'
    when 'rc' then 'السند رقم ' || coalesce(e.doc_no, '') || ' موجود من قبل'
    when 'rc0' then 'سند بنفس التاريخ والمبلغ ' || public.fmt3(e.paid_amount) || ' موجود من قبل'
    else 'المستند موجود من قبل' end
$$;

drop function if exists public.same_vendor(public.documents, public.documents);
drop function if exists public.vendor_key(public.documents);

-- العروض كما في 5.2
create view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount else d.amount end as amount
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null;

create view public.rent_schedule with (security_invoker = true) as
with l as (
  select d.id as lease_id, d.workspace_id, d.unit_id, d.property_id, d.tenant, d.contract_no, d.start_date, d.end_date,
    d.months, d.monthly_rent,
    (select min(c.cancel_date) from public.documents c where c.kind = 'lease_cancel' and c.linked_id = d.id) as cancel_date,
    coalesce((select sum(r.paid_amount) from public.documents r where r.kind = 'receipt' and r.service = 'rent' and r.linked_id = d.id), 0) as paid_total
  from public.documents d
  where d.kind = 'lease' and d.lease_role = 'landlord' and d.start_date is not null and d.months > 0 and d.monthly_rent > 0
)
select l.lease_id, l.workspace_id, l.unit_id, l.property_id, l.tenant, l.contract_no, l.monthly_rent, l.paid_total, l.cancel_date,
  i.n + 1 as installment,
  (l.start_date + make_interval(months => i.n))::date as due_date,
  greatest(0, least(l.monthly_rent, l.paid_total - i.n * l.monthly_rent))::numeric(14, 3) as paid_amount,
  case
    when l.cancel_date is not null and (l.start_date + make_interval(months => i.n))::date >= l.cancel_date then 'cancelled'
    when l.paid_total >= (i.n + 1) * l.monthly_rent - 0.0005 then 'paid'
    when (l.start_date + make_interval(months => i.n))::date + 5 < current_date then 'late'
    when l.paid_total > i.n * l.monthly_rent then 'partial'
    else 'upcoming'
  end as status
from l cross join lateral generate_series(0, l.months - 1) as i(n);

create or replace view public.alerts_all with (security_invoker = true) as
select 'rent_late'::text as alert, s.workspace_id, s.lease_id as doc_id, s.unit_id, s.property_id,
  count(*)::int as n, sum(s.monthly_rent - s.paid_amount)::numeric(14, 3) as amount, min(s.due_date) as ref_date,
  null::numeric as other_amount, max(s.tenant) as label
from public.rent_schedule s where s.status = 'late'
group by s.workspace_id, s.lease_id, s.unit_id, s.property_id
union all
select 'lease_ending', d.workspace_id, d.id, d.unit_id, d.property_id, (d.end_date - current_date)::int, d.monthly_rent, d.end_date, null,
  coalesce(d.tenant, d.landlord)
from public.documents d
where d.kind = 'lease' and d.end_date between current_date and current_date + 60
  and not exists (select 1 from public.documents c where c.kind = 'lease_cancel' and c.linked_id = d.id)
union all
select 'receipt_unlinked', d.workspace_id, d.id, d.unit_id, d.property_id, 1, d.paid_amount, d.doc_date, null, coalesce(d.tenant, d.account_no)
from public.documents d where d.kind = 'receipt' and d.linked_id is null
union all
select 'bill_spike', b.workspace_id, b.id, b.unit_id, b.property_id,
  round((b.amount / nullif(p.amount, 0) - 1) * 100)::int, b.amount, b.bill_month, p.amount, b.account_no
from public.documents b
join lateral (
  select x.amount from public.documents x
  where x.workspace_id = b.workspace_id and x.kind = b.kind and x.bill_month = (b.bill_month - interval '1 year')::date
    and public.norm_acct(coalesce(x.account_no, x.consumer_no)) = public.norm_acct(coalesce(b.account_no, b.consumer_no))
  order by x.created_at limit 1
) p on true
where b.kind in ('electricity', 'water') and b.bill_month >= (current_date - interval '120 days')::date
  and p.amount > 0 and b.amount > p.amount * 1.4 and b.amount - p.amount >= 3
union all
select 'warranty_ending', d.workspace_id, d.id, d.unit_id, d.property_id, (d.warranty_until - current_date)::int, d.amount, d.warranty_until, null,
  coalesce(d.description, d.party)
from public.documents d
where d.warranty_until between current_date and current_date + 45
union all
select 'dup_amount', d.workspace_id, d.id, d.unit_id, d.property_id, (d.doc_date - p.doc_date)::int, d.amount, d.doc_date, p.amount, d.party
from public.documents d
join lateral (
  select x.doc_date, x.amount from public.documents x
  where x.workspace_id = d.workspace_id and x.kind = 'invoice' and x.id <> d.id and x.amount = d.amount
    and x.doc_date between d.doc_date - 31 and d.doc_date
    and (x.doc_date < d.doc_date or x.created_at < d.created_at)
    and public.norm_ar(x.party) = public.norm_ar(d.party)
  order by x.doc_date desc limit 1
) p on true
where d.kind = 'invoice' and d.amount >= 1 and d.party is not null and d.doc_date >= current_date - 120;

create or replace view public.alerts with (security_invoker = true) as
select a.* from public.alerts_all a
where not exists (select 1 from public.alert_dismissals x where x.workspace_id = a.workspace_id and x.alert = a.alert and x.doc_id = a.doc_id);

-- مفاتيح التكرار بصيغة 5.2. ما نحذف أي مستند. المستند اللي انحفظ في 5.3 ويتعارض مع قاعدة 5.2
-- (مثلاً نفس الرقم والمبلغ من موردين مختلفين) يبقى محفوظ بدون مفتاح 5.2، وينكتب في v53_rollback_report.
-- تنبيه موثق: تعديل هذا المستند تحت 5.2 بيطلع «مكرر»، لين يرجع 5.3 أو يصلحه المالك.
create table if not exists public.v53_rollback_report (
  at timestamptz not null default now(), document_id uuid, workspace_id uuid, key text, conflict_with uuid, note text);
-- 5.3.4: كل تراجع له رقم دورة، عشان تقرير كل دورة ينفصل (تراجع ← ترقية ← تراجع ثاني)
alter table public.v53_rollback_report add column if not exists cycle int;
alter table public.v53_rollback_report enable row level security;
-- تقرير إداري: مو للمستخدمين أبداً (ولا عن طريق public)
revoke all on public.v53_rollback_report from public, anon, authenticated;
do $$ begin perform set_config('v53.cycle', (select (coalesce(max(cycle), 0) + 1)::text from public.v53_rollback_report), true); end $$;
alter table public.v53_rollback_report alter column cycle set default nullif(current_setting('v53.cycle', true), '')::int;
delete from public.doc_keys where key like 'inv2|%';
do $$
declare r record; o uuid; n int := 0; c int := 0;
begin
  for r in select d.workspace_id, d.id, k from public.documents d cross join lateral unnest(public.doc_keys_for(d)) as k
           where k like 'inv|%' or k like 'inv0|%' or k like 'rc0|%' order by d.created_at, d.id loop
    o := null;
    select document_id into o from public.doc_keys where workspace_id = r.workspace_id and key = r.k;
    if o is not null and o <> r.id then
      c := c + 1;
      insert into public.v53_rollback_report (document_id, workspace_id, key, conflict_with, note)
        values (r.id, r.workspace_id, r.k, o, 'conflict: المستند محفوظ، بدون مفتاح 5.2');
    elsif o is null then
      insert into public.doc_keys (workspace_id, key, document_id) values (r.workspace_id, r.k, r.id); n := n + 1;
    end if;
  end loop;
  insert into public.v53_rollback_report (note, key) values ('keys_52_rebuilt', n::text), ('conflicts', c::text),
    ('documents_total', (select count(*) from public.documents)::text);
end $$;
drop function if exists public.legacy_currency_candidates(uuid);
-- رسالة رفض التكرار بصيغة 5.2
-- 5.3.5: إذا المستند الموجود في خدمة ما يشوفها اللي يرفع: رسالة عامة بدون رقمه ولا مبلغه ولا معرّفه (DETAIL)
-- (نفس حماية 5.3.4، مكتوبة هنا مباشرة لأن دالة v53_actor_sees تنحذف تحت)
create or replace function public.documents_keys() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text; e public.documents; owner uuid; sees boolean;
begin
  delete from public.doc_keys where document_id = new.id;
  foreach k in array public.doc_keys_for(new) loop
    select document_id into owner from public.doc_keys where workspace_id = new.workspace_id and key = k;
    if found then
      select * into e from public.documents where id = owner;
      sees := case
        when coalesce(auth.role(), '') = 'service_role' then true
        when auth.uid() is not null then public.is_member(e.workspace_id) and public.can_see(e.workspace_id, e.kind, e.category_id)
        when coalesce(nullif(current_setting('request.jwt.claims', true), ''), nullif(current_setting('request.jwt.claim.sub', true), '')) is null then true
        else false end;
      if not sees then
        raise exception 'المستند موجود من قبل في المساحة (في خدمة ما عندك صلاحية عليها)' using errcode = 'PT409', hint = 'duplicate';
      end if;
      raise exception '%', public.dup_reason(new, k, e)
        using errcode = 'PT409', detail = owner::text, hint = 'duplicate';
    end if;
    begin
      insert into public.doc_keys (workspace_id, key, document_id) values (new.workspace_id, k, new.id);
    exception when unique_violation then
      raise exception 'المستند موجود من قبل (رُفع في نفس اللحظة)' using errcode = 'PT409', hint = 'duplicate';
    end;
  end loop;
  return null;
end $$;
drop function if exists public.v53_actor_sees(uuid, text, uuid);

-- 5.3.3: مستندات 5.2 ما تفهمها (مرتجع/إشعار مدين، عملة غير مؤكدة، سند هو نفس الدفعة المقدمة، سند قد يكون مكرر):
-- ما نحذف شي ولا نغيّر المبالغ. نعلّمها «تحتاج مراجعة» بسبب واضح عشان 5.2 يبينها، ونوثقها مع حالة المراجعة الأصلية،
-- ونطلعها من دفتر 5.2 (ledger) عشان تقاريره ما تعرض رقم غلط كأنه معتمد. إعادة الترقية لـ 5.3 ترجعها مثل ما كانت.
-- 5.3.4: الدفتر كان يقرا التقرير الإداري مباشرة (security_invoker) فينرفض للمستخدمين. صار له جدول خاص بالدورة الحالية
-- (v53_limited_52) يقراه العضو لمستندات مساحته بس، ويتبنى من جديد مع كل تراجع (فاللي انصلح بين دورتين ما يبقى خارج الدفتر)
insert into public.v53_rollback_report (document_id, workspace_id, key, note)
select d.id, d.workspace_id, 'reviewed=' || d.reviewed::text,
  'limited_52: ' || concat_ws(' + ',
    case when d.doc_subtype in ('credit_note', 'debit_note') then d.doc_subtype end,
    case when d.currency_confirmed is false then 'unconfirmed_currency' end,
    case when d.pay_role = 'prepaid' then 'prepaid_receipt' end,
    case when d.kind = 'receipt' and not d.reviewed and exists (select 1 from unnest(d.review_reasons) r where r like 'قد يكون مكرر%') then 'possible_duplicate' end)
from public.documents d
where d.doc_subtype in ('credit_note', 'debit_note') or d.currency_confirmed is false or d.pay_role = 'prepaid'
  or (d.kind = 'receipt' and not d.reviewed and exists (select 1 from unnest(d.review_reasons) r where r like 'قد يكون مكرر%'));
create table if not exists public.v53_limited_52 (document_id uuid primary key, workspace_id uuid not null, why text);
alter table public.v53_limited_52 enable row level security;
revoke all on public.v53_limited_52 from public, anon, authenticated;
grant select on public.v53_limited_52 to authenticated;
drop policy if exists v53_limited_52_read on public.v53_limited_52;
-- 5.3.5: العضو يشوف بس سطور المستندات اللي يشوفها (سياسة المستندات نفسها تنطبق داخل الشرط)
create policy v53_limited_52_read on public.v53_limited_52 for select to authenticated
  using (public.is_member(workspace_id) and exists (select 1 from public.documents d where d.id = v53_limited_52.document_id));
delete from public.v53_limited_52;
insert into public.v53_limited_52 (document_id, workspace_id, why)
select document_id, workspace_id, substr(note, 13) from public.v53_rollback_report
where note like 'limited_52:%' and cycle = current_setting('v53.cycle')::int and document_id is not null
on conflict (document_id) do nothing;
-- حالة كل مشغل قبل الإيقاف المؤقت، وترجع مثل ما كانت بالضبط (المشغل اللي كان موقف يبقى موقف)
create temp table _v53_trg on commit drop as
  select tgname, tgenabled from pg_trigger where tgrelid = 'public.documents'::regclass and not tgisinternal;
alter table public.documents disable trigger user;
update public.documents d set reviewed = false,
  review_reasons = array_append(coalesce(d.review_reasons, '{}'), 'من نسخة 5.3: تقارير 5.2 ما تحسب هذا المستند صح، لا تعتمدها فيه')
where d.id in (select document_id from public.v53_limited_52)
  and not ('من نسخة 5.3: تقارير 5.2 ما تحسب هذا المستند صح، لا تعتمدها فيه' = any (coalesce(d.review_reasons, '{}')));
do $$
declare r record;
begin
  for r in select * from _v53_trg loop
    execute format('alter table public.documents %s trigger %I',
      case r.tgenabled when 'D' then 'disable' when 'A' then 'enable always' when 'R' then 'enable replica' else 'enable' end, r.tgname);
  end loop;
end $$;
insert into public.v53_rollback_report (note, key) values ('limited_52_total', (select count(*) from public.v53_limited_52)::text);
create or replace view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount else d.amount end as amount
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null
  and not exists (select 1 from public.v53_limited_52 l where l.document_id = d.id);

commit;

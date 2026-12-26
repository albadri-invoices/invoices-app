-- نسخة 5.3: إصلاحات سلامة البيانات (إضافات فقط، ما ينحذف أي مستند)
-- 1) حقول الفاتورة: المبلغ قبل الضريبة، المتبقي، تاريخ الاستحقاق، نوع المستند (فاتورة / إشعار دائن / مدين)
-- 2) كشف التكرار: رقم الفاتورة + المبلغ صار مربوط بالمورد والعملة (موردين مختلفين بنفس الرقم ما يترفضون)
-- 3) لما تتغيّر وحدة سند الإيجار يدوياً، ينربط بعقد الوحدة الجديدة بدل ما يبقى على العقد القديم
-- 4) جدول الإيجار في تاريخ محدد (تقرير تاريخي)

alter table public.documents
  add column if not exists net_amount numeric(14, 3),
  add column if not exists balance_due numeric(14, 3),
  add column if not exists due_date date,
  add column if not exists doc_subtype text;
do $$ begin
  alter table public.documents add constraint documents_doc_subtype_check
    check (doc_subtype is null or doc_subtype in ('invoice', 'credit_note', 'debit_note', 'receipt'));
exception when duplicate_object then null; end $$;
grant insert (net_amount, balance_due, due_date, doc_subtype), update (net_amount, balance_due, due_date, doc_subtype)
  on public.documents to authenticated;

-- هوية المورد: الرقم الضريبي إذا موجود، وإلا اسمه
create or replace function public.vendor_key(d public.documents) returns text
language sql immutable as $$
  select coalesce(nullif(regexp_replace(coalesce(d.vat_no, ''), '\D', '', 'g'), ''),
                  left(public.norm_ar(coalesce(d.party, '')), 20))
$$;

create or replace function public.doc_keys_for(d public.documents) returns text[]
language plpgsql immutable as $$
declare n text := public.norm_no(d.doc_no); c text := public.norm_no(d.contract_no);
  a text := public.norm_acct(coalesce(nullif(d.account_no, ''), d.consumer_no));
  b text := case when d.amount is null then null else round(d.amount * 1000)::bigint::text end;
  v text := public.vendor_key(d);
  t text := coalesce(nullif(d.doc_subtype, ''), 'invoice');
  k text[] := '{}';
begin
  if d.img_hash is not null and d.img_hash <> '' then k := k || ('img|' || d.img_hash); end if;
  case d.kind
    when 'invoice', 'warranty', 'other' then
      if n <> '' and b is not null then k := k || ('inv2|' || v || '|' || t || '|' || n || '|' || b || '|' || coalesce(d.currency, ''));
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

-- نحدّث مفاتيح الفواتير القديمة للصيغة الجديدة (المفاتيح جدول مساعد، المستندات ما تتغير)
delete from public.doc_keys where key like 'inv|%';
insert into public.doc_keys (workspace_id, key, document_id)
select d.workspace_id, k, d.id
from public.documents d cross join lateral unnest(public.doc_keys_for(d)) as k
where k like 'inv2|%'
on conflict do nothing;

-- سند إيجار تغيّرت وحدته يدوياً: نربطه بعقد الوحدة الجديدة (أو نطلب مراجعة) بدل ما يخصم من عقد وحدة ثانية
create or replace function public.documents_relink() returns trigger
language plpgsql security definer set search_path = '' as $$
declare l public.documents; cur public.documents;
begin
  if new.kind <> 'receipt' or coalesce(new.service, '') <> 'rent' or not new.link_manual or new.unit_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.unit_id is not distinct from old.unit_id and new.linked_id is not distinct from old.linked_id then return new; end if;
  if new.linked_id is not null then
    select * into cur from public.documents where id = new.linked_id;
    if cur.kind = 'lease' and cur.unit_id is not distinct from new.unit_id then return new; end if;
  end if;
  select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
    and (new.doc_date is null or new.doc_date between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31)
    order by x.start_date desc limit 1;
  if l.id is not null then
    new.linked_id := l.id; new.link_issue := null;
    new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
  else
    new.linked_id := null; new.link_note := null;
    new.link_issue := 'ما لقيت عقد إيجار للوحدة المختارة في تاريخ السند، راجع الربط';
  end if;
  return new;
end $$;
drop trigger if exists documents_relink on public.documents;
create trigger documents_relink before insert or update on public.documents
  for each row execute function public.documents_relink();

-- جدول الإيجار كما كان في تاريخ محدد: السندات حتى هذا التاريخ فقط، والتأخير محسوب عليه
create or replace function public.rent_schedule_asof(p_ws uuid, p_date date)
returns table (lease_id uuid, unit_id uuid, property_id uuid, tenant text, contract_no text, currency text, installment int,
  due_date date, monthly_rent numeric, paid_amount numeric, status text)
language sql stable security invoker set search_path = '' as $$
  with l as (
    select d.id, d.unit_id, d.property_id, d.tenant, d.contract_no, d.currency, d.start_date, d.months, d.monthly_rent,
      (select min(c.cancel_date) from public.documents c where c.kind = 'lease_cancel' and c.linked_id = d.id and c.cancel_date <= p_date) as cancel_date,
      coalesce((select sum(r.paid_amount) from public.documents r where r.kind = 'receipt' and r.service = 'rent' and r.linked_id = d.id
        and coalesce(r.doc_date, r.created_at::date) <= p_date), 0) as paid_total
    from public.documents d
    where d.workspace_id = p_ws and d.kind = 'lease' and d.lease_role = 'landlord' and d.start_date is not null and d.months > 0 and d.monthly_rent > 0
  )
  select l.id, l.unit_id, l.property_id, l.tenant, l.contract_no, l.currency, (i.n + 1)::int,
    (l.start_date + make_interval(months => i.n))::date,
    l.monthly_rent,
    greatest(0, least(l.monthly_rent, l.paid_total - i.n * l.monthly_rent))::numeric(14, 3),
    case
      when l.cancel_date is not null and (l.start_date + make_interval(months => i.n))::date >= l.cancel_date then 'cancelled'
      when l.paid_total >= (i.n + 1) * l.monthly_rent - 0.0005 then 'paid'
      when (l.start_date + make_interval(months => i.n))::date + 5 < p_date then 'late'
      when l.paid_total > i.n * l.monthly_rent then 'partial'
      else 'upcoming'
    end
  from l cross join lateral generate_series(0, l.months - 1) as i(n)
  order by l.id, i.n
$$;
grant execute on function public.rent_schedule_asof(uuid, date) to authenticated;

-- الإشعار الدائن (مرتجع من المورد) ينقص المصاريف: نحسبه دخل ما لم يحدده المستخدم
create or replace function public.documents_subtype() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind = 'invoice' and new.doc_subtype = 'credit_note' and not new.direction_manual then new.direction := 'in'; end if;
  return new;
end $$;
drop trigger if exists documents_subtype on public.documents;
create trigger documents_subtype before insert or update on public.documents
  for each row execute function public.documents_subtype();


-- ============ سرعة التنبيهات مع آلاف المستندات ============
-- تنبيه «نفس المبلغ لنفس المورد مرتين» كان يفحص كل فاتورة مقابل كل فاتورة (60 ثانية مع 10,000 مستند).
-- الحين يدور الفاتورة السابقة بفهرس، داخل نفس المساحة، ويحترم صلاحية رؤية الخدمة.
create index if not exists documents_dup_amount_idx on public.documents (workspace_id, amount, (public.norm_ar(party))) where kind = 'invoice';
create or replace function public.dup_amount_prev(p_ws uuid, p_id uuid, p_amount numeric, p_date date, p_created timestamptz, p_party text)
returns table (doc_date date, amount numeric)
language sql stable security definer set search_path = '' as $$
  select x.doc_date, x.amount from public.documents x
  where x.workspace_id = p_ws and x.kind = 'invoice' and x.amount = p_amount and public.norm_ar(x.party) = public.norm_ar(p_party)
    and x.id <> p_id and x.doc_date between p_date - 31 and p_date and (x.doc_date < p_date or x.created_at < p_created)
    and public.is_member(p_ws) and public.can_see(x.workspace_id, x.kind, x.category_id)
  order by x.doc_date desc limit 1
$$;
revoke execute on function public.dup_amount_prev(uuid, uuid, numeric, date, timestamptz, text) from public, anon;
grant execute on function public.dup_amount_prev(uuid, uuid, numeric, date, timestamptz, text) to authenticated;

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
join lateral public.dup_amount_prev(d.workspace_id, d.id, d.amount, d.doc_date, d.created_at, d.party) p on true
where d.kind = 'invoice' and d.amount >= 1 and d.party is not null and d.doc_date >= current_date - 120;

-- دفتر: قاعدة البيانات الأساسية
-- كل جدول فيه workspace_id، وقواعد RLS تضمن أن كل مستخدم يشوف مساحته فقط.

create extension if not exists pgcrypto with schema extensions;

-- ============ أدوات نصية ============

create or replace function public.latin_digits(t text) returns text
language sql immutable parallel safe as $$
  select translate(coalesce(t, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
$$;

-- رقم مستند موحّد: أحرف لاتينية كبيرة وأرقام فقط، بدون أصفار في البداية
create or replace function public.norm_no(t text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(regexp_replace(upper(public.latin_digits(t)), '[^A-Z0-9]', '', 'g'), '^0+', '')
$$;

-- رقم الحساب: مثل رقم المستند مع حذف حرف في النهاية (بعض الفواتير تضيف حرفاً)
create or replace function public.norm_acct(t text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(public.norm_no(t), '[A-Z]$', '')
$$;

-- اسم عربي موحّد للمقارنة
create or replace function public.norm_ar(t text) returns text
language sql immutable parallel safe as $$
  select lower(translate(regexp_replace(coalesce(t, ''), '[\s\-–_.,()ـ]+', '', 'g'), 'أإآةى', 'اااهي'))
$$;

create or replace function public.similar_name(a text, b text) returns boolean
language sql immutable parallel safe as $$
  select public.norm_ar(a) <> '' and public.norm_ar(b) <> ''
     and (public.norm_ar(a) = public.norm_ar(b)
          or strpos(public.norm_ar(a), public.norm_ar(b)) > 0
          or strpos(public.norm_ar(b), public.norm_ar(a)) > 0)
$$;

create or replace function public.same_acct(a text, b text) returns boolean
language sql immutable parallel safe as $$
  select public.norm_acct(a) <> '' and public.norm_acct(b) <> ''
     and (public.norm_acct(a) = public.norm_acct(b)
          or (abs(length(public.norm_acct(a)) - length(public.norm_acct(b))) = 1
              and (strpos(public.norm_acct(a), public.norm_acct(b)) = 1 or strpos(public.norm_acct(b), public.norm_acct(a)) = 1)))
$$;

-- عدد شهور العقد (من البداية إلى النهاية شاملة)
create or replace function public.lease_months(s date, e date) returns int
language sql immutable parallel safe as $$
  select case when s is null or e is null or e < s then null
    else greatest(1, (extract(year from age(e + 1, s)) * 12 + extract(month from age(e + 1, s)))::int) end
$$;

-- الشهور الكاملة المنقضية
create or replace function public.months_elapsed(s date, c date) returns int
language sql immutable parallel safe as $$
  select (extract(year from age(c, s)) * 12 + extract(month from age(c, s)))::int
$$;

create or replace function public.fmt3(n numeric) returns text
language sql immutable parallel safe as $$
  select to_char(coalesce(n, 0), 'FM999,999,999,990.000')
$$;

create or replace function public.month_ar(d date) returns text
language sql immutable parallel safe as $$
  select (array['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month from d)::int]
         || ' ' || extract(year from d)::int
$$;

-- ============ الجداول ============

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  plan text not null default 'free' check (plan in ('free', 'basic', 'pro', 'office')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.members (
  workspace_id uuid not null references public.workspaces on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer', 'accountant')),
  email text,
  display_name text check (length(display_name) <= 60),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.members (user_id);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null check (role in ('editor', 'viewer', 'accountant')),
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid
);

create table public.properties (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  name text not null check (length(name) between 1 and 80),
  city text check (length(city) <= 60),
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index on public.properties (workspace_id);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  property_id uuid not null references public.properties on delete cascade,
  name text not null check (length(name) between 1 and 60),
  elec_account text check (length(elec_account) <= 40),
  water_account text check (length(water_account) <= 40),
  utilities_paid_by text not null default 'owner' check (utilities_paid_by in ('owner', 'tenant')),
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index on public.units (workspace_id);
create index on public.units (property_id);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  kind text not null check (kind in ('invoice', 'electricity', 'water', 'receipt', 'lease', 'lease_cancel', 'warranty', 'other')),
  -- اتجاه المال: out = مصروف، in = دخل، none = للعلم فقط
  direction text not null default 'out' check (direction in ('in', 'out', 'none')),
  direction_manual boolean not null default false,
  doc_no text check (length(doc_no) <= 60),
  doc_date date,
  bill_month date,                       -- أول يوم في شهر الفاتورة (كهرباء/ماء)
  description text check (length(description) <= 200),
  party text check (length(party) <= 120), -- البائع أو الجهة
  amount numeric(14, 3),
  currency text not null default 'OMR' check (length(currency) <= 6),
  vat_amount numeric(14, 3),
  vat_no text check (length(vat_no) <= 30),
  account_no text check (length(account_no) <= 40),
  consumer_no text check (length(consumer_no) <= 40),
  total_payable numeric(14, 3),
  ref_no text check (length(ref_no) <= 60), -- للسند: رقم الفاتورة المدفوعة
  service text check (service in ('electricity', 'water', 'rent', 'other')),
  paid_amount numeric(14, 3),
  contract_no text check (length(contract_no) <= 40),
  landlord text check (length(landlord) <= 120),
  tenant text check (length(tenant) <= 120),
  property_text text check (length(property_text) <= 160),
  start_date date,
  end_date date,
  monthly_rent numeric(14, 3),
  months int,
  cancel_date date,
  lease_role text check (lease_role in ('landlord', 'tenant')),
  lease_role_manual boolean not null default false,
  warranty_until date,
  property_id uuid references public.properties on delete set null,
  unit_id uuid references public.units on delete set null,
  linked_id uuid references public.documents on delete set null,
  link_manual boolean not null default false,
  link_note text,
  link_issue text,
  review_reasons text[] not null default '{}',
  reviewed boolean not null default false,
  needs_review boolean generated always as (not reviewed and (cardinality(review_reasons) > 0 or link_issue is not null)) stored,
  note text check (length(note) <= 500),
  img_hash text check (length(img_hash) <= 64),
  image_path text,
  source text not null default 'manual' check (source in ('ai', 'qr', 'manual', 'import')),
  extracted jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
create index on public.documents (workspace_id, kind);
create index on public.documents (workspace_id, doc_date);
create index on public.documents (unit_id);
create index on public.documents (linked_id);
create index on public.documents (workspace_id, (public.norm_no(contract_no))) where contract_no is not null;
create index on public.documents (workspace_id, (public.norm_no(doc_no))) where doc_no is not null;
create index on public.documents (workspace_id, (public.norm_acct(account_no))) where account_no is not null;

-- مفاتيح رفض التكرار: مفتاح واحد لا يتكرر داخل المساحة
create table public.doc_keys (
  workspace_id uuid not null references public.workspaces on delete cascade,
  key text not null,
  document_id uuid not null references public.documents on delete cascade,
  primary key (workspace_id, key)
);
create index on public.doc_keys (document_id);

create table public.usage_monthly (
  workspace_id uuid not null references public.workspaces on delete cascade,
  month date not null,
  scans int not null default 0,
  primary key (workspace_id, month)
);

-- ============ الصلاحيات ============

create or replace function public.my_role(ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.members where workspace_id = ws and user_id = auth.uid()
$$;

create or replace function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where workspace_id = ws and user_id = auth.uid())
$$;

create or replace function public.can_edit(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where workspace_id = ws and user_id = auth.uid() and role in ('owner', 'editor'))
$$;

create or replace function public.is_owner(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where workspace_id = ws and user_id = auth.uid() and role = 'owner')
$$;

create or replace function public.plan_scan_limit(p text) returns int
language sql immutable as $$
  select case p when 'basic' then 300 when 'pro' then 2000 when 'office' then 10000 else 30 end
$$;

create or replace function public.plan_member_limit(p text) returns int
language sql immutable as $$
  select case p when 'basic' then 3 when 'pro' then 10 when 'office' then 25 else 1 end
$$;

alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.properties enable row level security;
alter table public.units enable row level security;
alter table public.documents enable row level security;
alter table public.doc_keys enable row level security;
alter table public.usage_monthly enable row level security;

create policy ws_select on public.workspaces for select to authenticated using (public.is_member(id));
create policy ws_update on public.workspaces for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));
revoke insert, update, delete on public.workspaces from anon, authenticated;
grant update (name) on public.workspaces to authenticated;

create policy mem_select on public.members for select to authenticated using (public.is_member(workspace_id));
create policy mem_update on public.members for update to authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));
create policy mem_self_update on public.members for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy mem_delete on public.members for delete to authenticated using (public.is_owner(workspace_id) or user_id = auth.uid());
revoke insert, update on public.members from anon, authenticated;
grant update (role, display_name) on public.members to authenticated;

create policy inv_select on public.invites for select to authenticated using (public.is_owner(workspace_id));
create policy inv_insert on public.invites for insert to authenticated with check (public.is_owner(workspace_id) and created_by = auth.uid());
create policy inv_delete on public.invites for delete to authenticated using (public.is_owner(workspace_id));
revoke update on public.invites from anon, authenticated;

create policy prop_select on public.properties for select to authenticated using (public.is_member(workspace_id));
create policy prop_insert on public.properties for insert to authenticated with check (public.can_edit(workspace_id));
create policy prop_update on public.properties for update to authenticated using (public.can_edit(workspace_id)) with check (public.can_edit(workspace_id));
create policy prop_delete on public.properties for delete to authenticated using (public.is_owner(workspace_id));

create policy unit_select on public.units for select to authenticated using (public.is_member(workspace_id));
create policy unit_insert on public.units for insert to authenticated with check (public.can_edit(workspace_id));
create policy unit_update on public.units for update to authenticated using (public.can_edit(workspace_id)) with check (public.can_edit(workspace_id));
create policy unit_delete on public.units for delete to authenticated using (public.is_owner(workspace_id));

create policy doc_select on public.documents for select to authenticated using (public.is_member(workspace_id));
create policy doc_insert on public.documents for insert to authenticated with check (public.can_edit(workspace_id));
create policy doc_update on public.documents for update to authenticated using (public.can_edit(workspace_id)) with check (public.can_edit(workspace_id));
create policy doc_delete on public.documents for delete to authenticated using (public.is_owner(workspace_id));
-- هذي الحقول يحددها النظام فقط
revoke insert, update on public.documents from anon, authenticated;
grant insert (id, workspace_id, kind, direction, direction_manual, doc_no, doc_date, bill_month, description, party, amount, currency,
  vat_amount, vat_no, account_no, consumer_no, total_payable, ref_no, service, paid_amount, contract_no, landlord, tenant,
  property_text, start_date, end_date, monthly_rent, cancel_date, lease_role, lease_role_manual, warranty_until, property_id,
  unit_id, linked_id, link_manual, review_reasons, reviewed, note, img_hash, image_path, source, extracted)
  on public.documents to authenticated;
grant update (kind, direction, direction_manual, doc_no, doc_date, bill_month, description, party, amount, currency,
  vat_amount, vat_no, account_no, consumer_no, total_payable, ref_no, service, paid_amount, contract_no, landlord, tenant,
  property_text, start_date, end_date, monthly_rent, cancel_date, lease_role, lease_role_manual, warranty_until, property_id,
  unit_id, linked_id, link_manual, review_reasons, reviewed, note, image_path)
  on public.documents to authenticated;

create policy keys_select on public.doc_keys for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.doc_keys from anon, authenticated;

create policy usage_select on public.usage_monthly for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.usage_monthly from anon, authenticated;

-- ============ دوال المساحة والدعوات ============

create or replace function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws uuid; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  if (select count(*) from public.workspaces where created_by = uid) >= 3 then
    raise exception 'وصلت للحد الأعلى (3 مساحات)' using errcode = 'PT403';
  end if;
  insert into public.workspaces (name, created_by) values (left(trim(coalesce(nullif(trim(p_name), ''), 'دفتري')), 80), uid) returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

create or replace function public.accept_invite(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.invites; uid uuid := auth.uid(); n int; lim int;
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  select * into inv from public.invites where token = p_token for update;
  if not found or inv.accepted_at is not null then
    raise exception 'الدعوة غير صالحة أو مستخدمة من قبل' using errcode = 'PT404';
  end if;
  if lower(inv.email) <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'هذي الدعوة مرسلة لبريد ثاني: %', inv.email using errcode = 'PT403';
  end if;
  if exists (select 1 from public.members where workspace_id = inv.workspace_id and user_id = uid) then
    update public.invites set accepted_at = now(), accepted_by = uid where id = inv.id;
    return inv.workspace_id;
  end if;
  select count(*) into n from public.members where workspace_id = inv.workspace_id;
  select public.plan_member_limit(plan) into lim from public.workspaces where id = inv.workspace_id;
  if n >= lim then raise exception 'خطة هذي المساحة تسمح بـ % مستخدم فقط', lim using errcode = 'PT402'; end if;
  insert into public.members (workspace_id, user_id, role, email) values (inv.workspace_id, uid, inv.role, lower(inv.email));
  update public.invites set accepted_at = now(), accepted_by = uid where id = inv.id;
  return inv.workspace_id;
end $$;

-- لا يمكن حذف أو تنزيل آخر مالك
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and not exists (select 1 from public.members where workspace_id = old.workspace_id and role = 'owner' and user_id <> old.user_id)
     and exists (select 1 from public.workspaces where id = old.workspace_id) then
    raise exception 'لازم يبقى مالك واحد على الأقل' using errcode = 'PT403';
  end if;
  if tg_op = 'UPDATE' and new.role <> old.role and not public.is_owner(old.workspace_id) then
    raise exception 'تغيير الصلاحيات للمالك فقط' using errcode = 'PT403';
  end if;
  return coalesce(new, old);
end $$;
create trigger members_guard before update or delete on public.members for each row execute function public.members_guard();

-- يُستدعى من دالة القراءة قبل كل استخدام للذكاء الاصطناعي
create or replace function public.consume_scan(p_ws uuid, p_n int default 1) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.can_edit(p_ws) then raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403'; end if;
  if p_n < 1 or p_n > 5 then raise exception 'عدد غير صحيح' using errcode = '22023'; end if;
  select public.plan_scan_limit(plan) into lim from public.workspaces where id = p_ws;
  insert into public.usage_monthly (workspace_id, month, scans) values (p_ws, m, 0) on conflict do nothing;
  update public.usage_monthly set scans = scans + p_n where workspace_id = p_ws and month = m and scans + p_n <= lim returning scans into used;
  if used is null then
    raise exception 'خلصت قراءات هذا الشهر (% قراءة). تقدر ترقّي الخطة أو تدخل البيانات يدوياً.', lim using errcode = 'PT402';
  end if;
  return json_build_object('used', used, 'limit', lim);
end $$;

-- ============ مفاتيح التكرار ============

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

create or replace function public.kind_ar(k text) returns text
language sql immutable as $$
  select case k when 'invoice' then 'فاتورة' when 'electricity' then 'فاتورة كهرباء' when 'water' then 'فاتورة ماء'
    when 'receipt' then 'سند قبض' when 'lease' then 'عقد إيجار' when 'lease_cancel' then 'إلغاء عقد' when 'warranty' then 'ضمان' else 'مستند' end
$$;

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

create or replace function public.documents_keys() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text; e public.documents; owner uuid;
begin
  delete from public.doc_keys where document_id = new.id;
  foreach k in array public.doc_keys_for(new) loop
    select document_id into owner from public.doc_keys where workspace_id = new.workspace_id and key = k;
    if found then
      select * into e from public.documents where id = owner;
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

-- ============ التطبيع والربط قبل الحفظ ============

create or replace function public.documents_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u public.units; l public.documents; b public.documents; used int; total numeric;
  parts text[]; prev_link uuid := case when tg_op = 'UPDATE' then old.linked_id end;
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.updated_by := auth.uid();
    new.created_by := old.created_by; new.created_at := old.created_at; new.workspace_id := old.workspace_id;
    new.img_hash := old.img_hash; new.source := old.source; new.extracted := old.extracted;
  end if;

  -- المراجع لازم تكون من نفس المساحة
  if new.unit_id is not null then
    select * into u from public.units where id = new.unit_id;
    if u.workspace_id is distinct from new.workspace_id then raise exception 'وحدة غير صحيحة' using errcode = 'PT403'; end if;
    new.property_id := u.property_id;
  elsif new.property_id is not null and not exists (select 1 from public.properties where id = new.property_id and workspace_id = new.workspace_id) then
    raise exception 'عقار غير صحيح' using errcode = 'PT403';
  end if;
  if new.linked_id is not null and not exists (select 1 from public.documents where id = new.linked_id and workspace_id = new.workspace_id) then
    raise exception 'مستند مرتبط غير صحيح' using errcode = 'PT403';
  end if;

  if new.bill_month is not null then new.bill_month := date_trunc('month', new.bill_month)::date; end if;
  if new.kind in ('electricity', 'water') then
    new.doc_date := coalesce(new.doc_date, new.bill_month);
    -- الوحدة من رقم الحساب
    if new.unit_id is null and coalesce(new.account_no, new.consumer_no) is not null then
      select * into u from public.units x where x.workspace_id = new.workspace_id
        and (case when new.kind = 'electricity' then public.same_acct(x.elec_account, coalesce(new.account_no, new.consumer_no))
                  else public.same_acct(x.water_account, coalesce(new.account_no, new.consumer_no)) end)
        order by x.created_at limit 1;
      if found then new.unit_id := u.id; new.property_id := u.property_id; end if;
    end if;
  end if;

  if new.kind = 'lease' then
    new.months := public.lease_months(new.start_date, new.end_date);
    new.amount := case when new.monthly_rent is not null and new.months is not null then round(new.monthly_rent * new.months, 3) end;
    new.doc_date := coalesce(new.start_date, new.doc_date);
    new.doc_no := coalesce(new.doc_no, new.contract_no);
    if new.unit_id is null and new.account_no is not null then
      select * into u from public.units x where x.workspace_id = new.workspace_id and public.same_acct(x.elec_account, new.account_no) limit 1;
      if found then new.unit_id := u.id; new.property_id := u.property_id; end if;
    end if;
    if not new.lease_role_manual then
      new.lease_role := case when new.unit_id is not null then 'landlord' else 'tenant' end;
    end if;
  end if;

  if new.kind = 'lease_cancel' then
    new.doc_date := coalesce(new.cancel_date, new.doc_date);
    new.doc_no := coalesce(new.doc_no, new.contract_no);
    new.amount := null;
  end if;

  -- الاتجاه التلقائي
  if not new.direction_manual then
    if new.kind = 'lease' then
      new.direction := case when new.lease_role = 'landlord' then 'none' else 'out' end;
    elsif new.kind = 'lease_cancel' then new.direction := 'none';
    elsif new.kind = 'receipt' then
      new.direction := case when new.service = 'rent' then 'in' else 'none' end;
    elsif new.kind in ('electricity', 'water') and new.unit_id is not null
      and exists (select 1 from public.units x where x.id = new.unit_id and x.utilities_paid_by = 'tenant') then
      new.direction := 'none';
    else new.direction := 'out';
    end if;
  end if;

  -- الربط التلقائي
  if not new.link_manual then
    new.linked_id := null; new.link_note := null; new.link_issue := null;

    if new.kind = 'lease_cancel' then
      select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
        and public.norm_no(new.contract_no) <> '' and public.norm_no(x.contract_no) = public.norm_no(new.contract_no) limit 1;
      if not found then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
          and public.similar_name(x.landlord, new.landlord) and public.similar_name(x.tenant, new.tenant)
          and new.start_date is not null and x.start_date = new.start_date limit 1;
      end if;
      if l.id is not null then
        new.linked_id := l.id;
        new.unit_id := coalesce(new.unit_id, l.unit_id); new.property_id := coalesce(new.property_id, l.property_id);
      else
        new.link_issue := 'ما لقيت العقد الأصلي' || coalesce(' رقم ' || new.contract_no, '') || ' في النظام';
      end if;
      parts := array['إلغاء عقد إيجار' || coalesce(' رقم ' || new.contract_no, ''), 'تاريخ الإلغاء: ' || coalesce(new.cancel_date::text, 'غير مقروء')];
      if coalesce(l.monthly_rent, new.monthly_rent) is not null and coalesce(l.months, public.lease_months(new.start_date, new.end_date)) is not null then
        total := coalesce(l.monthly_rent, new.monthly_rent) * coalesce(l.months, public.lease_months(new.start_date, new.end_date));
        parts := parts || ('مبلغ العقد الأصلي: ' || public.fmt3(total) || ' (' || public.fmt3(coalesce(l.monthly_rent, new.monthly_rent)) || ' × '
                 || coalesce(l.months, public.lease_months(new.start_date, new.end_date)) || ' شهر)');
        if new.cancel_date is not null and coalesce(l.start_date, new.start_date) is not null then
          used := greatest(0, least(coalesce(l.months, public.lease_months(new.start_date, new.end_date)),
                   public.months_elapsed(coalesce(l.start_date, new.start_date), new.cancel_date)));
          parts := parts || ('انقضى: ' || used || ' شهر = ' || public.fmt3(coalesce(l.monthly_rent, new.monthly_rent) * used));
          parts := parts || ('المتبقي: ' || (coalesce(l.months, public.lease_months(new.start_date, new.end_date)) - used) || ' شهر = '
                   || public.fmt3(total - coalesce(l.monthly_rent, new.monthly_rent) * used));
        end if;
      end if;
      new.link_note := array_to_string(parts, ' · ');

    elsif new.kind = 'receipt' and coalesce(new.service, '') = 'rent' then
      select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
        and public.norm_no(new.contract_no) <> '' and public.norm_no(x.contract_no) = public.norm_no(new.contract_no) limit 1;
      if l.id is null and new.unit_id is not null then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
          and (new.doc_date is null or new.doc_date between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31)
          order by x.start_date desc limit 1;
      end if;
      if l.id is null and coalesce(new.tenant, '') <> '' then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
          and public.similar_name(x.tenant, new.tenant)
          and (new.doc_date is null or new.doc_date between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31)
          order by x.start_date desc limit 1;
        if l.id is not null then new.link_issue := 'ربطته بعقد المستأجر ' || l.tenant || ' حسب الاسم، تأكد منه'; end if;
      end if;
      if l.id is not null then
        new.linked_id := l.id;
        new.unit_id := coalesce(new.unit_id, l.unit_id); new.property_id := coalesce(new.property_id, l.property_id);
        new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
      else
        new.link_issue := 'ما لقيت عقد الإيجار لهذا السند';
      end if;

    elsif new.kind = 'receipt' then
      select * into b from public.documents x where x.workspace_id = new.workspace_id and x.kind in ('electricity', 'water')
        and public.norm_no(new.ref_no) <> '' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
        order by (public.same_acct(x.account_no, new.account_no) or public.same_acct(x.consumer_no, new.account_no)) desc limit 1;
      if b.id is not null then
        if not (public.same_acct(b.account_no, new.account_no) or public.same_acct(b.consumer_no, new.account_no)) then
          new.link_issue := 'رقم الفاتورة مطابق لكن رقم الحساب مختلف';
        end if;
      elsif public.norm_acct(new.account_no) <> '' then
        select * into b from public.documents x where x.workspace_id = new.workspace_id and x.kind in ('electricity', 'water')
          and (public.same_acct(x.account_no, new.account_no) or public.same_acct(x.consumer_no, new.account_no))
          order by (new.doc_date is null or x.doc_date <= new.doc_date) desc, x.bill_month desc nulls last limit 1;
        if b.id is not null then
          new.link_issue := 'رقم الحساب مطابق لكن رقم الفاتورة ' || case when coalesce(new.ref_no, '') = '' then 'غير مقروء' else 'مختلف' end;
        end if;
      end if;
      if b.id is not null then
        new.linked_id := b.id;
        new.service := coalesce(new.service, b.kind);
        new.unit_id := coalesce(new.unit_id, b.unit_id); new.property_id := coalesce(new.property_id, b.property_id);
        new.link_note := 'للفاتورة: ' || public.kind_ar(b.kind) || coalesce(' شهر ' || public.month_ar(b.bill_month), '')
          || ' · مستحقات الشهر ' || public.fmt3(b.amount) || ' · المدفوع ' || coalesce(public.fmt3(new.paid_amount), 'غير مقروء');
      else
        new.link_issue := coalesce(new.link_issue, 'ما لقيت الفاتورة الأصلية في النظام');
      end if;
    end if;
  elsif new.linked_id is null then
    new.link_note := null; new.link_issue := null;
  end if;

  return new;
end $$;

create trigger documents_before before insert or update on public.documents
  for each row execute function public.documents_before();
create trigger documents_keys after insert or update on public.documents
  for each row execute function public.documents_keys();

-- بعد حفظ عقد أو فاتورة: نعيد ربط المستندات اللي تعتمد عليها
create or replace function public.documents_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  if new.kind = 'lease' then
    update public.documents set updated_at = now()
      where workspace_id = new.workspace_id and not link_manual
        and ((kind = 'lease_cancel' and (linked_id = new.id or (linked_id is null and public.norm_no(contract_no) <> ''
              and public.norm_no(contract_no) = public.norm_no(new.contract_no))))
          or (kind = 'receipt' and service = 'rent' and (linked_id = new.id or ((linked_id is null or link_issue is not null)
              and ((public.norm_no(contract_no) <> '' and public.norm_no(contract_no) = public.norm_no(new.contract_no))
                   or public.similar_name(tenant, new.tenant))))));
    -- لما ينربط العقد بوحدة، نحفظ رقم حساب الكهرباء في الوحدة لو كان فاضي
    if new.unit_id is not null and public.norm_acct(new.account_no) <> '' then
      update public.units set elec_account = new.account_no where id = new.unit_id and coalesce(elec_account, '') = '';
    end if;
  elsif new.kind in ('electricity', 'water') then
    update public.documents set updated_at = now()
      where workspace_id = new.workspace_id and kind = 'receipt' and coalesce(service, '') <> 'rent' and not link_manual
        and (linked_id = new.id or ((linked_id is null or link_issue is not null) and (
          (public.norm_no(ref_no) <> '' and public.norm_no(ref_no) = public.norm_no(new.doc_no))
          or public.same_acct(account_no, new.account_no) or public.same_acct(account_no, new.consumer_no))));
  end if;
  return null;
end $$;
create trigger documents_after after insert or update of kind, contract_no, doc_no, account_no, consumer_no, tenant, unit_id, start_date, end_date, monthly_rent
  on public.documents for each row execute function public.documents_after();

-- لما يتغير رقم حساب الوحدة: نربط الفواتير اللي ما لها وحدة
create or replace function public.units_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  update public.documents d set unit_id = new.id
    where d.workspace_id = new.workspace_id and d.unit_id is null
      and ((d.kind = 'electricity' and public.same_acct(new.elec_account, coalesce(d.account_no, d.consumer_no)))
        or (d.kind = 'water' and public.same_acct(new.water_account, coalesce(d.account_no, d.consumer_no)))
        or (d.kind = 'lease' and public.same_acct(new.elec_account, d.account_no)));
  if tg_op = 'UPDATE' and (new.utilities_paid_by is distinct from old.utilities_paid_by or new.property_id is distinct from old.property_id) then
    update public.documents set updated_at = now() where unit_id = new.id;
  end if;
  return null;
end $$;
create trigger units_after after insert or update of elec_account, water_account, utilities_paid_by, property_id
  on public.units for each row execute function public.units_after();

-- ============ عروض للتقارير والتنبيهات ============

-- الدفتر: كل حركة مالية بتاريخها واتجاهها
create view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount else d.amount end as amount
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null;

-- جدول أقساط الإيجار لكل عقد (المالك هو المؤجر)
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

-- التنبيهات
create view public.alerts with (security_invoker = true) as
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
  and p.amount > 0 and b.amount > p.amount * 1.4 and b.amount - p.amount >= 3;

-- ============ التخزين والتحديث المباشر ============

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('docs', 'docs', false, 6291456, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create or replace function public.path_ws(p text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(p, '/', 1)::uuid;
exception when others then return null;
end $$;

create policy docs_read on storage.objects for select to authenticated
  using (bucket_id = 'docs' and public.is_member(public.path_ws(name)));
create policy docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'docs' and public.can_edit(public.path_ws(name)));
create policy docs_update on storage.objects for update to authenticated
  using (bucket_id = 'docs' and public.can_edit(public.path_ws(name)));
create policy docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'docs' and public.is_owner(public.path_ws(name)));

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.documents, public.properties, public.units;
  end if;
end $$;

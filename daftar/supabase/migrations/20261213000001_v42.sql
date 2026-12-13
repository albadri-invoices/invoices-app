-- دفتر 4.2: الخدمات (يختارها المستخدم ويضيف خدماته الخاصة)، صلاحيات الموظفين،
-- سجل الحركات المباشر، وربط رقم الواتساب من التطبيق.
-- إضافات فقط: ما ينحذف أي بيانات موجودة.

-- ============ 1) الخدمات ============
-- null = كل الخدمات مفعّلة (المساحات القديمة تبقى مثل ما هي)
alter table public.workspaces add column if not exists services text[];
do $$ begin
  alter table public.workspaces add constraint workspaces_services_chk
    check (services is null or services <@ array['invoices', 'utilities', 'rentals', 'receipts', 'warranties']::text[]);
exception when duplicate_object then null; end $$;

create or replace function public.kind_service(k text) returns text
language sql immutable as $$
  select case k when 'electricity' then 'utilities' when 'water' then 'utilities'
    when 'lease' then 'rentals' when 'lease_cancel' then 'rentals'
    when 'receipt' then 'receipts' when 'warranty' then 'warranties' else 'invoices' end
$$;

-- خدمات خاصة يكتبها المستخدم (مثل: صيانة، مدارس، سيارات)
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  icon text check (length(icon) <= 8),
  keywords text[] not null default '{}' check (cardinality(keywords) <= 20),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (workspace_id, name)
);
alter table public.categories enable row level security;

alter table public.documents add column if not exists category_id uuid references public.categories on delete set null;
create index if not exists documents_ws_category on public.documents (workspace_id, category_id) where category_id is not null;
grant insert (category_id), update (category_id) on public.documents to authenticated;

-- ============ 2) صلاحيات الموظفين ============
-- perms: {"upload":bool,"edit":bool,"delete":bool,"props":bool,"export":bool,"services":[...]}
-- null = الصلاحيات الافتراضية حسب الدور (مثل قبل)
alter table public.members add column if not exists perms jsonb;
alter table public.invites add column if not exists perms jsonb;
alter table public.invites add column if not exists display_name text;
do $$ begin
  alter table public.members add constraint members_perms_chk check (perms is null or jsonb_typeof(perms) = 'object');
  alter table public.invites add constraint invites_perms_chk check (perms is null or jsonb_typeof(perms) = 'object');
  alter table public.invites add constraint invites_name_chk check (display_name is null or length(display_name) <= 60);
exception when duplicate_object then null; end $$;
grant update (perms) on public.members to authenticated;

create or replace function public.role_perm(r text, p text) returns boolean
language sql immutable as $$
  select case r when 'owner' then true
    when 'editor' then p in ('upload', 'edit', 'props', 'export')
    when 'accountant' then p = 'export'
    else false end
$$;

create or replace function public.member_perm(m public.members, p text) returns boolean
language sql immutable as $$
  select case when m.role = 'owner' then true
    when m.perms is not null and jsonb_typeof(m.perms -> p) = 'boolean' then (m.perms ->> p)::boolean
    else public.role_perm(m.role, p) end
$$;

create or replace function public.has_perm_for(p_user uuid, ws uuid, p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select public.member_perm(m, p) from public.members m where m.workspace_id = ws and m.user_id = p_user), false)
$$;
create or replace function public.has_perm(ws uuid, p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_perm_for(auth.uid(), ws, p)
$$;
revoke execute on function public.has_perm_for(uuid, uuid, text) from public, anon, authenticated;

-- هل يشوف هذا العضو هالخدمة؟ (الموظف ممكن يكون محصور في خدمات معينة)
create or replace function public.can_see(ws uuid, k text, cat uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.role = 'owner' or m.perms is null or jsonb_typeof(m.perms -> 'services') is distinct from 'array'
      or (m.perms -> 'services') ? (case when cat is not null then 'c:' || cat::text else public.kind_service(k) end)
    from public.members m where m.workspace_id = ws and m.user_id = auth.uid()), false)
$$;

-- can_edit صارت تعتمد على الصلاحيات (نفس النتيجة للأدوار القديمة)
create or replace function public.can_edit(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_perm(ws, 'upload') or public.has_perm(ws, 'edit')
$$;

drop policy if exists doc_select on public.documents;
create policy doc_select on public.documents for select to authenticated
  using (public.is_member(workspace_id) and public.can_see(workspace_id, kind, category_id));
drop policy if exists doc_insert on public.documents;
create policy doc_insert on public.documents for insert to authenticated
  with check (public.has_perm(workspace_id, 'upload') and public.can_see(workspace_id, kind, category_id));
drop policy if exists doc_update on public.documents;
create policy doc_update on public.documents for update to authenticated
  using ((public.has_perm(workspace_id, 'edit') or (public.has_perm(workspace_id, 'upload') and created_by = auth.uid()))
         and public.can_see(workspace_id, kind, category_id))
  with check ((public.has_perm(workspace_id, 'edit') or (public.has_perm(workspace_id, 'upload') and created_by = auth.uid()))
         and public.can_see(workspace_id, kind, category_id));
drop policy if exists doc_delete on public.documents;
create policy doc_delete on public.documents for delete to authenticated
  using (public.has_perm(workspace_id, 'delete') and public.can_see(workspace_id, kind, category_id));

drop policy if exists prop_insert on public.properties;
create policy prop_insert on public.properties for insert to authenticated with check (public.has_perm(workspace_id, 'props'));
drop policy if exists prop_update on public.properties;
create policy prop_update on public.properties for update to authenticated using (public.has_perm(workspace_id, 'props')) with check (public.has_perm(workspace_id, 'props'));
drop policy if exists unit_insert on public.units;
create policy unit_insert on public.units for insert to authenticated with check (public.has_perm(workspace_id, 'props'));
drop policy if exists unit_update on public.units;
create policy unit_update on public.units for update to authenticated using (public.has_perm(workspace_id, 'props')) with check (public.has_perm(workspace_id, 'props'));

drop policy if exists docs_delete on storage.objects;
create policy docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'docs' and public.has_perm(public.path_ws(name), 'delete'));

drop policy if exists cat_select on public.categories;
create policy cat_select on public.categories for select to authenticated using (public.is_member(workspace_id));
drop policy if exists cat_insert on public.categories;
create policy cat_insert on public.categories for insert to authenticated with check (public.has_perm(workspace_id, 'edit'));
drop policy if exists cat_update on public.categories;
create policy cat_update on public.categories for update to authenticated using (public.has_perm(workspace_id, 'edit')) with check (public.has_perm(workspace_id, 'edit'));
drop policy if exists cat_delete on public.categories;
create policy cat_delete on public.categories for delete to authenticated using (public.is_owner(workspace_id));
revoke update on public.categories from anon, authenticated;
grant update (name, icon, keywords) on public.categories to authenticated;

-- الصلاحيات يغيرها المالك فقط
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and not exists (select 1 from public.members where workspace_id = old.workspace_id and role = 'owner' and user_id <> old.user_id)
     and exists (select 1 from public.workspaces where id = old.workspace_id) then
    raise exception 'لازم يبقى مالك واحد على الأقل' using errcode = 'PT403';
  end if;
  if tg_op = 'UPDATE' and (new.role <> old.role or new.perms is distinct from old.perms) and not public.is_owner(old.workspace_id) then
    raise exception 'تغيير الصلاحيات للمالك فقط' using errcode = 'PT403';
  end if;
  return coalesce(new, old);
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
  insert into public.members (workspace_id, user_id, role, email, perms, display_name)
    values (inv.workspace_id, uid, inv.role, lower(inv.email), inv.perms, inv.display_name);
  update public.invites set accepted_at = now(), accepted_by = uid where id = inv.id;
  insert into public.activity (workspace_id, actor, actor_name, action, entity, title)
    values (inv.workspace_id, uid, coalesce(inv.display_name, lower(inv.email)), 'join', 'member', 'انضم للمساحة');
  return inv.workspace_id;
end $$;

-- اختيار الخدمات (للمالك)
create or replace function public.set_services(p_ws uuid, p_services text[]) returns text[]
language plpgsql security definer set search_path = '' as $$
declare s text[];
begin
  if not public.is_owner(p_ws) then raise exception 'تغيير الخدمات للمالك فقط' using errcode = 'PT403'; end if;
  select array_agg(distinct x order by x) into s from unnest(coalesce(p_services, '{}')) x
    where x in ('invoices', 'utilities', 'rentals', 'receipts', 'warranties');
  update public.workspaces set services = coalesce(s, '{}') where id = p_ws;
  return coalesce(s, '{}');
end $$;

-- ============ 3) تصنيف تلقائي للخدمة الخاصة ============
-- إذا اسم الخدمة أو إحدى كلماتها موجودة في الجهة/الوصف/الملاحظة، ينضاف المستند لها تلقائياً
-- (يشمل اللي يوصل من الواتساب: اكتب اسم الخدمة مع الصورة)
create or replace function public.documents_zcategory() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if new.category_id is not null then return new; end if;
  t := public.norm_ar(concat_ws(' ', new.party, new.description, new.note));
  if coalesce(t, '') = '' then return new; end if;
  select c.id into new.category_id from public.categories c
   where c.workspace_id = new.workspace_id
     and exists (select 1 from unnest(array_append(c.keywords, c.name)) k
                 where length(public.norm_ar(k)) >= 2 and position(public.norm_ar(k) in t) > 0)
   order by c.created_at limit 1;
  return new;
end $$;
drop trigger if exists documents_zcategory on public.documents;
create trigger documents_zcategory before insert on public.documents for each row execute function public.documents_zcategory();

-- ============ 4) سجل الحركات (لوحة مباشرة) ============
create table if not exists public.activity (
  id bigserial primary key,
  workspace_id uuid not null references public.workspaces on delete cascade,
  actor uuid,
  actor_name text,
  action text not null check (action in ('add', 'edit', 'review', 'delete', 'join')),
  entity text not null check (entity in ('document', 'property', 'unit', 'member')),
  ref uuid,
  title text,
  kind text,
  category_id uuid,
  amount numeric(14, 3),
  currency text,
  via text,
  at timestamptz not null default now()
);
create index if not exists activity_ws_at on public.activity (workspace_id, at desc);
alter table public.activity enable row level security;
drop policy if exists act_select on public.activity;
create policy act_select on public.activity for select to authenticated
  using (public.is_member(workspace_id) and (kind is null or public.can_see(workspace_id, kind, category_id)));
revoke insert, update, delete on public.activity from anon, authenticated;

create or replace function public.actor_name(ws uuid, uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(m.display_name, ''), split_part(m.email, '@', 1)) from public.members m where m.workspace_id = ws and m.user_id = uid
$$;

create or replace function public.documents_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid; d public.documents := coalesce(new, old); act text;
begin
  uid := coalesce(auth.uid(), d.updated_by, d.created_by);
  if tg_op = 'INSERT' then act := 'add';
  elsif tg_op = 'DELETE' then act := 'delete';
  else
    -- التحديثات الداخلية (ربط تلقائي، تكرار) ما نسجلها
    if auth.uid() is null then return null; end if;
    if new.reviewed and not old.reviewed then act := 'review';
    elsif (new.kind, new.amount, new.paid_amount, new.party, new.description, new.doc_date, new.unit_id, new.category_id)
          is distinct from (old.kind, old.amount, old.paid_amount, old.party, old.description, old.doc_date, old.unit_id, old.category_id) then act := 'edit';
    else return null; end if;
    if exists (select 1 from public.activity a where a.ref = new.id and a.action = act and a.actor = uid and a.at > now() - interval '2 minutes') then return null; end if;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.workspaces where id = d.workspace_id) then return null; end if;
  insert into public.activity (workspace_id, actor, actor_name, action, entity, ref, title, kind, category_id, amount, currency, via)
  values (d.workspace_id, uid, public.actor_name(d.workspace_id, uid), act, 'document', d.id,
          left(coalesce(nullif(d.description, ''), d.party, public.kind_ar(d.kind)), 120), d.kind, d.category_id,
          case when d.kind = 'receipt' then d.paid_amount else d.amount end, d.currency,
          case when d.extracted ->> 'via' = 'whatsapp' then 'whatsapp' when d.source in ('ai', 'qr') then 'scan' else 'app' end);
  return null;
end $$;
drop trigger if exists documents_activity on public.documents;
create trigger documents_activity after insert or update or delete on public.documents for each row execute function public.documents_activity();

create or replace function public.places_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.activity (workspace_id, actor, actor_name, action, entity, ref, title)
  values (new.workspace_id, auth.uid(), public.actor_name(new.workspace_id, auth.uid()), 'add',
          case when tg_table_name = 'units' then 'unit' else 'property' end, new.id, left(new.name, 120));
  return null;
end $$;
drop trigger if exists properties_activity on public.properties;
create trigger properties_activity after insert on public.properties for each row execute function public.places_activity();
drop trigger if exists units_activity on public.units;
create trigger units_activity after insert on public.units for each row execute function public.places_activity();

-- ============ 5) واتساب: المستخدم يكتب رقمه في التطبيق ============
alter table public.wa_codes add column if not exists phone text;
drop function if exists public.wa_link_code(uuid);
create or replace function public.wa_link_code(p_ws uuid, p_phone text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare c text; ph text := nullif(regexp_replace(public.latin_digits(coalesce(p_phone, '')), '\D', '', 'g'), '');
begin
  if not public.has_perm(p_ws, 'upload') then raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403'; end if;
  if ph is not null and (length(ph) < 8 or length(ph) > 15) then raise exception 'رقم الواتساب غير صحيح' using errcode = '22023'; end if;
  if ph is not null and length(ph) = 8 then ph := '968' || ph; end if; -- رقم عماني بدون مفتاح الدولة
  perform public.hit_rate('wa', 6, 600);
  delete from public.wa_codes where user_id = auth.uid() or expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.wa_codes where code = c);
  end loop;
  insert into public.wa_codes (code, user_id, workspace_id, expires_at, phone) values (c, auth.uid(), p_ws, now() + interval '15 minutes', ph);
  return c;
end $$;

create or replace function public.wa_claim(p_phone text, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.wa_codes;
begin
  -- إذا المستخدم كتب رقمه، لازم الرمز يوصل من نفس الرقم
  delete from public.wa_codes where code = p_code and expires_at > now() and (phone is null or phone = p_phone) returning * into r;
  if r.code is null then return null; end if;
  insert into public.wa_links (phone, user_id, workspace_id) values (p_phone, r.user_id, r.workspace_id)
    on conflict (phone) do update set user_id = excluded.user_id, workspace_id = excluded.workspace_id, created_at = now();
  return r.workspace_id;
end $$;
revoke execute on function public.wa_claim(text, text) from public, anon, authenticated;

-- المالك يشوف أرقام موظفينه المربوطة بمساحته ويقدر يفكها
drop policy if exists wa_select_owner on public.wa_links;
create policy wa_select_owner on public.wa_links for select to authenticated using (public.is_owner(workspace_id));
drop policy if exists wa_delete_owner on public.wa_links;
create policy wa_delete_owner on public.wa_links for delete to authenticated using (public.is_owner(workspace_id));

create or replace function public.consume_scan_for(p_user uuid, p_ws uuid, p_key text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.has_perm_for(p_user, p_ws, 'upload') then
    raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403';
  end if;
  if p_key is not null and exists (select 1 from public.scan_keys where workspace_id = p_ws and key = left(p_key, 80) and created_at > now() - interval '7 days') then
    return json_build_object('repeat', true);
  end if;
  select public.plan_scan_limit(plan) into lim from public.workspaces where id = p_ws;
  insert into public.usage_monthly (workspace_id, month, scans) values (p_ws, m, 0) on conflict do nothing;
  update public.usage_monthly set scans = scans + 1 where workspace_id = p_ws and month = m and scans + 1 <= lim returning scans into used;
  if used is null then
    raise exception 'خلصت قراءات هذا الشهر (% قراءة).', lim using errcode = 'PT402';
  end if;
  if p_key is not null then
    insert into public.scan_keys (workspace_id, key) values (p_ws, left(p_key, 80)) on conflict (workspace_id, key) do update set created_at = now();
  end if;
  return json_build_object('used', used, 'limit', lim);
end $$;
revoke execute on function public.consume_scan_for(uuid, uuid, text) from public, anon, authenticated;

-- ============ 6) التحديث المباشر ============
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.activity; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.categories; exception when duplicate_object then null; end;
  end if;
end $$;

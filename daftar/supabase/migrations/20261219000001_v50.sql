-- Kaydly 5.0: تجربة 3 أيام، ترجمات الواجهة، ولوحة مدير النظام (المؤشرات والمساحة)
-- إضافات فقط، ما يتحذف أي شي من البيانات.

-- 1) التجربة المجانية صارت 3 أيام (للحسابات الجديدة فقط؛ اللي بدأوا تجربة يكملونها)
create or replace function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws uuid; uid uuid := auth.uid(); cap int; first boolean;
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  perform public.hit_rate('ws', 10, 3600);
  cap := case when exists (select 1 from public.workspaces w join public.members m on m.workspace_id = w.id
                           where m.user_id = uid and m.role = 'owner' and w.plan = 'office') then 60 else 3 end;
  if (select count(*) from public.workspaces where created_by = uid) >= cap then
    raise exception 'وصلت للحد الأعلى (% مساحات)', cap using errcode = 'PT403';
  end if;
  first := not exists (select 1 from public.workspaces where created_by = uid);
  insert into public.workspaces (name, created_by, trial_until)
    values (left(trim(coalesce(nullif(trim(p_name), ''), 'Kaydly')), 80), uid, case when first then now() + interval '3 days' end)
    returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

-- 2) ترجمات الواجهة: تكتبها دالة i18n فقط (بمفتاح الخادم)، وما أحد يقرأها مباشرة
create table if not exists public.i18n_packs (
  lang text not null check (lang ~ '^[a-z]{2,3}$'),
  v text not null check (length(v) <= 20),
  data jsonb,
  started timestamptz,
  created_at timestamptz not null default now(),
  primary key (lang, v)
);
alter table public.i18n_packs enable row level security;
revoke all on public.i18n_packs from anon, authenticated;

-- 3) مدير النظام: يشوف أرقام عامة فقط (أعداد ومساحة)، وما يقدر يشوف محتوى أي مستند
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;

-- حدود الخطة الحالية للخادم (تتعدل لما نرقّي Supabase)
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  db_limit_mb int not null default 500,
  storage_limit_mb int not null default 1024,
  users_limit int not null default 50000,
  plan_name text not null default 'Supabase Free',
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.admin_stats() returns json
language plpgsql stable security definer set search_path = '' as $$
declare r json; st public.platform_settings; db bigint; sto bigint; users bigint;
begin
  if not public.is_platform_admin() then raise exception 'للمدير فقط' using errcode = '42501'; end if;
  select * into st from public.platform_settings where id;
  db := pg_database_size(current_database());
  select coalesce(sum((metadata ->> 'size')::bigint), 0) into sto from storage.objects;
  select count(*) into users from auth.users;
  select json_build_object(
    'at', now(),
    'users', users,
    'users_24h', (select count(*) from auth.users where created_at > now() - interval '24 hours'),
    'users_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'users_30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'active_7d', (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
    'workspaces', (select count(*) from public.workspaces),
    'trials', (select count(*) from public.workspaces where plan = 'free' and trial_until > now()),
    'plans', (select coalesce(json_object_agg(plan, n), '{}'::json) from (select plan, count(*) n from public.workspaces group by plan) x),
    'docs', (select count(*) from public.documents),
    'docs_24h', (select count(*) from public.documents where created_at > now() - interval '24 hours'),
    'scans_month', (select coalesce(sum(scans), 0) from public.usage_monthly where month = date_trunc('month', now())::date),
    'db_bytes', db, 'storage_bytes', sto,
    'db_limit_bytes', st.db_limit_mb::bigint * 1048576, 'storage_limit_bytes', st.storage_limit_mb::bigint * 1048576,
    'users_limit', st.users_limit, 'plan_name', st.plan_name,
    'signups', (select coalesce(json_agg(json_build_object('d', d, 'n', n) order by d), '[]'::json) from (
       select g::date d, (select count(*) from auth.users u where u.created_at::date = g::date) n
       from generate_series(current_date - 13, current_date, interval '1 day') g) s),
    'langs', (select coalesce(json_agg(lang order by lang), '[]'::json) from public.i18n_packs where data is not null)
  ) into r;
  return r;
end $$;
revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;

create or replace function public.admin_set_limits(p_db_mb int, p_storage_mb int, p_users int, p_plan text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'للمدير فقط' using errcode = '42501'; end if;
  update public.platform_settings set db_limit_mb = greatest(p_db_mb, 100), storage_limit_mb = greatest(p_storage_mb, 100),
    users_limit = greatest(p_users, 1), plan_name = left(coalesce(nullif(trim(p_plan), ''), plan_name), 60), updated_at = now() where id;
end $$;
revoke all on function public.admin_set_limits(int, int, int, text) from public, anon;
grant execute on function public.admin_set_limits(int, int, int, text) to authenticated;

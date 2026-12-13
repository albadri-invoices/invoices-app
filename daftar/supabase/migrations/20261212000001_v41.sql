-- دفتر 4.1: تحديث إضافي فقط. ما يحذف ولا يعدّل أي بيانات موجودة.
-- يضيف: تحديد عدد الطلبات، عدم الخصم مرتين لنفس الملف، سجل أخطاء، تنبيهات الضمان والمبلغ المكرر،
-- إخفاء التنبيه، ملخص المساحات لمكاتب المحاسبة، ربط واتساب، وحذف الحساب.

-- ============ تحديد عدد الطلبات (Rate limiting) ============
create table if not exists public.rate_hits (
  user_id uuid not null,
  bucket text not null,
  win timestamptz not null,
  n int not null default 0,
  primary key (user_id, bucket, win)
);
alter table public.rate_hits enable row level security;
revoke all on public.rate_hits from anon, authenticated;

create or replace function public.hit_rate(p_bucket text, p_max int, p_window int) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'); w timestamptz; c int;
begin
  w := to_timestamp(floor(extract(epoch from now()) / p_window) * p_window);
  insert into public.rate_hits as r (user_id, bucket, win, n) values (uid, p_bucket, w, 1)
    on conflict (user_id, bucket, win) do update set n = r.n + 1
    returning n into c;
  if random() < 0.02 then delete from public.rate_hits where win < now() - interval '1 day'; end if;
  if c > p_max then
    raise exception 'طلبات كثيرة ورا بعض، انتظر دقيقة وجرّب' using errcode = 'PT429';
  end if;
end $$;
revoke execute on function public.hit_rate(text, int, int) from public, anon, authenticated;

-- ============ عدم الخصم مرتين لنفس الملف (Idempotency) ============
create table if not exists public.scan_keys (
  workspace_id uuid not null references public.workspaces on delete cascade,
  key text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.scan_keys enable row level security;
revoke all on public.scan_keys from anon, authenticated;

drop function if exists public.consume_scan(uuid, int);
create or replace function public.consume_scan(p_ws uuid, p_n int default 1, p_key text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.can_edit(p_ws) then raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403'; end if;
  if p_n < 1 or p_n > 5 then raise exception 'عدد غير صحيح' using errcode = '22023'; end if;
  perform public.hit_rate('scan', 40, 60);
  -- نفس الملف انقرأ خلال آخر 7 أيام؟ ما نخصم مرة ثانية
  if p_key is not null then
    if exists (select 1 from public.scan_keys where workspace_id = p_ws and key = left(p_key, 80) and created_at > now() - interval '7 days') then
      select scans into used from public.usage_monthly where workspace_id = p_ws and month = m;
      return json_build_object('used', coalesce(used, 0), 'repeat', true);
    end if;
  end if;
  select public.plan_scan_limit(plan) into lim from public.workspaces where id = p_ws;
  insert into public.usage_monthly (workspace_id, month, scans) values (p_ws, m, 0) on conflict do nothing;
  update public.usage_monthly set scans = scans + p_n where workspace_id = p_ws and month = m and scans + p_n <= lim returning scans into used;
  if used is null then
    raise exception 'خلصت قراءات هذا الشهر (% قراءة). تقدر ترقّي الخطة أو تدخل البيانات يدوياً.', lim using errcode = 'PT402';
  end if;
  if p_key is not null then
    insert into public.scan_keys (workspace_id, key) values (p_ws, left(p_key, 80))
      on conflict (workspace_id, key) do update set created_at = now();
  end if;
  return json_build_object('used', used, 'limit', lim);
end $$;

-- سؤال «اسأل دفترك»: لأي عضو، وينحسب من رصيد القراءات
create or replace function public.consume_ask(p_ws uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.is_member(p_ws) then raise exception 'ما عندك صلاحية في هذي المساحة' using errcode = 'PT403'; end if;
  perform public.hit_rate('ask', 8, 60);
  select public.plan_scan_limit(plan) into lim from public.workspaces where id = p_ws;
  insert into public.usage_monthly (workspace_id, month, scans) values (p_ws, m, 0) on conflict do nothing;
  update public.usage_monthly set scans = scans + 1 where workspace_id = p_ws and month = m and scans + 1 <= lim returning scans into used;
  if used is null then
    raise exception 'خلص رصيد هذا الشهر (% قراءة وسؤال). تقدر ترقّي الخطة.', lim using errcode = 'PT402';
  end if;
  return json_build_object('used', used, 'limit', lim);
end $$;

-- ============ سجل الأحداث والأخطاء (Observability) ============
create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  workspace_id uuid,
  level text not null check (level in ('info', 'warn', 'error')),
  source text not null check (length(source) <= 40),
  code text check (length(code) <= 60),
  message text check (length(message) <= 500),
  ctx jsonb
);
create index if not exists app_events_at on public.app_events (at desc);
create index if not exists app_events_lvl on public.app_events (level, at desc);
alter table public.app_events enable row level security;
revoke all on public.app_events from anon, authenticated;

create or replace function public.log_event(p_level text, p_source text, p_code text, p_message text, p_ctx jsonb default null, p_ws uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  perform public.hit_rate('log', 30, 60);
  insert into public.app_events (level, source, code, message, ctx, workspace_id)
  values (case when p_level in ('info', 'warn', 'error') then p_level else 'error' end, left(coalesce(p_source, 'app'), 40), left(p_code, 60), left(p_message, 500),
    case when p_ctx is null or length(p_ctx::text) > 2000 then null else p_ctx end,
    case when p_ws is not null and public.is_member(p_ws) then p_ws end);
exception when sqlstate 'PT429' then return;
end $$;

-- ملخص صحة النظام لآخر 24 ساعة (يُقرأ من لوحة Supabase)
create or replace view public.system_health with (security_invoker = true) as
select date_trunc('hour', at) as hour, source, level, code, count(*) as n
from public.app_events where at > now() - interval '24 hours'
group by 1, 2, 3, 4 order by 1 desc, n desc;
revoke all on public.system_health from anon, authenticated;

-- ============ فهارس إضافية (Indexing) ============
create index if not exists documents_ws_created on public.documents (workspace_id, created_at desc);
create index if not exists documents_ws_warranty on public.documents (workspace_id, warranty_until) where warranty_until is not null;
create index if not exists documents_ws_party_amount on public.documents (workspace_id, amount, doc_date) where kind = 'invoice';
create index if not exists documents_linked_kind on public.documents (linked_id, kind) where linked_id is not null;

-- ============ إخفاء تنبيه معيّن ============
create table if not exists public.alert_dismissals (
  workspace_id uuid not null references public.workspaces on delete cascade,
  alert text not null check (length(alert) <= 30),
  doc_id uuid not null references public.documents on delete cascade,
  by_user uuid default auth.uid(),
  at timestamptz not null default now(),
  primary key (workspace_id, alert, doc_id)
);
alter table public.alert_dismissals enable row level security;
create policy dis_select on public.alert_dismissals for select to authenticated using (public.is_member(workspace_id));
create policy dis_insert on public.alert_dismissals for insert to authenticated
  with check (public.can_edit(workspace_id) and exists (select 1 from public.documents d where d.id = doc_id and d.workspace_id = alert_dismissals.workspace_id));
create policy dis_delete on public.alert_dismissals for delete to authenticated using (public.can_edit(workspace_id));
revoke update on public.alert_dismissals from anon, authenticated;

-- ============ التنبيهات: + الضمان + المبلغ المكرر ============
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

-- ============ ملخص كل المساحات (لمكاتب المحاسبة) ============
create or replace function public.my_workspaces_summary() returns table (
  id uuid, name text, plan text, role text, docs int, review int, alerts int, last_at timestamptz, scans int)
language sql stable security invoker set search_path = '' as $$
  select w.id, w.name, w.plan, m.role,
    (select count(*)::int from public.documents d where d.workspace_id = w.id),
    (select count(*)::int from public.documents d where d.workspace_id = w.id and d.needs_review),
    (select count(*)::int from public.alerts a where a.workspace_id = w.id),
    (select max(d.created_at) from public.documents d where d.workspace_id = w.id),
    coalesce((select u.scans from public.usage_monthly u where u.workspace_id = w.id and u.month = date_trunc('month', now() at time zone 'Asia/Muscat')::date), 0)
  from public.workspaces w join public.members m on m.workspace_id = w.id and m.user_id = auth.uid()
  order by w.created_at
$$;

-- مكتب المحاسبة يقدر يفتح مساحات أكثر لعملائه
create or replace function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws uuid; uid uuid := auth.uid(); cap int;
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  perform public.hit_rate('ws', 10, 3600);
  cap := case when exists (select 1 from public.workspaces w join public.members m on m.workspace_id = w.id
                           where m.user_id = uid and m.role = 'owner' and w.plan = 'office') then 60 else 3 end;
  if (select count(*) from public.workspaces where created_by = uid) >= cap then
    raise exception 'وصلت للحد الأعلى (% مساحات)', cap using errcode = 'PT403';
  end if;
  insert into public.workspaces (name, created_by) values (left(trim(coalesce(nullif(trim(p_name), ''), 'دفتري')), 80), uid) returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

-- ============ ربط واتساب ============
create table if not exists public.wa_links (
  phone text primary key check (phone ~ '^[0-9]{8,15}$'),
  user_id uuid not null references auth.users on delete cascade,
  workspace_id uuid not null references public.workspaces on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists wa_links_user on public.wa_links (user_id);
create table if not exists public.wa_codes (
  code text primary key,
  user_id uuid not null references auth.users on delete cascade,
  workspace_id uuid not null references public.workspaces on delete cascade,
  expires_at timestamptz not null
);
alter table public.wa_links enable row level security;
alter table public.wa_codes enable row level security;
create policy wa_select on public.wa_links for select to authenticated using (user_id = auth.uid());
create policy wa_delete on public.wa_links for delete to authenticated using (user_id = auth.uid());
revoke insert, update on public.wa_links from anon, authenticated;
revoke all on public.wa_codes from anon, authenticated;

create or replace function public.wa_link_code(p_ws uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.can_edit(p_ws) then raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403'; end if;
  perform public.hit_rate('wa', 6, 600);
  delete from public.wa_codes where user_id = auth.uid() or expires_at < now();
  loop
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.wa_codes where code = c);
  end loop;
  insert into public.wa_codes (code, user_id, workspace_id, expires_at) values (c, auth.uid(), p_ws, now() + interval '15 minutes');
  return c;
end $$;

-- تُستدعى من دالة واتساب فقط (بمفتاح الخادم)
create or replace function public.wa_claim(p_phone text, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.wa_codes;
begin
  delete from public.wa_codes where code = p_code and expires_at > now() returning * into r;
  if r.code is null then return null; end if;
  insert into public.wa_links (phone, user_id, workspace_id) values (p_phone, r.user_id, r.workspace_id)
    on conflict (phone) do update set user_id = excluded.user_id, workspace_id = excluded.workspace_id, created_at = now();
  return r.workspace_id;
end $$;
revoke execute on function public.wa_claim(text, text) from public, anon, authenticated;

-- ============ حذف الحساب نهائياً ============
-- يحذف المساحات اللي المستخدم مالكها الوحيد (مع مستنداتها)، ويخرجه من باقي المساحات، ويحذف حسابه.
create or replace function public.delete_my_account() returns int
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  with solo as (
    select m.workspace_id from public.members m
    where m.user_id = uid and m.role = 'owner'
      and not exists (select 1 from public.members o where o.workspace_id = m.workspace_id and o.role = 'owner' and o.user_id <> uid)
  ), del as (delete from public.workspaces w using solo where w.id = solo.workspace_id returning 1)
  select count(*) into n from del;
  delete from public.members where user_id = uid;
  delete from auth.users where id = uid;
  return n;
end $$;

-- رسائل واتساب اللي انعالجت (Meta تعيد إرسال نفس الرسالة أحياناً)
create table if not exists public.wa_seen (
  msg_id text primary key,
  at timestamptz not null default now()
);
alter table public.wa_seen enable row level security;
revoke all on public.wa_seen from anon, authenticated;

-- خصم قراءة لمستخدم معيّن (لدالة واتساب فقط، بمفتاح الخادم)
create or replace function public.consume_scan_for(p_user uuid, p_ws uuid, p_key text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not exists (select 1 from public.members where workspace_id = p_ws and user_id = p_user and role in ('owner', 'editor')) then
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
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

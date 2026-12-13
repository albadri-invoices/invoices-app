-- دفتر 4.3: تجربة مجانية 14 يوم بالخطة الاحترافية لأول مساحة يسويها المستخدم.
-- إضافات فقط: ما ينحذف أي بيانات.

alter table public.workspaces add column if not exists trial_until timestamptz;

-- الخطة الفعلية: المجانية أثناء التجربة تشتغل كأنها احترافية
create or replace function public.ws_plan(p_ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when w.plan = 'free' and w.trial_until > now() then 'pro' else w.plan end
  from public.workspaces w where w.id = p_ws
$$;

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
    values (left(trim(coalesce(nullif(trim(p_name), ''), 'دفتري')), 80), uid, case when first then now() + interval '14 days' end)
    returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

create or replace function public.consume_scan(p_ws uuid, p_n int default 1, p_key text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.can_edit(p_ws) then raise exception 'ما عندك صلاحية الرفع في هذي المساحة' using errcode = 'PT403'; end if;
  if p_n < 1 or p_n > 5 then raise exception 'عدد غير صحيح' using errcode = '22023'; end if;
  perform public.hit_rate('scan', 40, 60);
  if p_key is not null then
    if exists (select 1 from public.scan_keys where workspace_id = p_ws and key = left(p_key, 80) and created_at > now() - interval '7 days') then
      select scans into used from public.usage_monthly where workspace_id = p_ws and month = m;
      return json_build_object('used', coalesce(used, 0), 'repeat', true);
    end if;
  end if;
  lim := public.plan_scan_limit(public.ws_plan(p_ws));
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

create or replace function public.consume_ask(p_ws uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare lim int; used int; m date := date_trunc('month', now() at time zone 'Asia/Muscat')::date;
begin
  if not public.is_member(p_ws) then raise exception 'ما عندك صلاحية في هذي المساحة' using errcode = 'PT403'; end if;
  perform public.hit_rate('ask', 8, 60);
  lim := public.plan_scan_limit(public.ws_plan(p_ws));
  insert into public.usage_monthly (workspace_id, month, scans) values (p_ws, m, 0) on conflict do nothing;
  update public.usage_monthly set scans = scans + 1 where workspace_id = p_ws and month = m and scans + 1 <= lim returning scans into used;
  if used is null then
    raise exception 'خلص رصيد هذا الشهر (% قراءة وسؤال). تقدر ترقّي الخطة.', lim using errcode = 'PT402';
  end if;
  return json_build_object('used', used, 'limit', lim);
end $$;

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
  lim := public.plan_scan_limit(public.ws_plan(p_ws));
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
  lim := public.plan_member_limit(public.ws_plan(inv.workspace_id));
  if n >= lim then raise exception 'خطة هذي المساحة تسمح بـ % مستخدم فقط', lim using errcode = 'PT402'; end if;
  insert into public.members (workspace_id, user_id, role, email, perms, display_name)
    values (inv.workspace_id, uid, inv.role, lower(inv.email), inv.perms, inv.display_name);
  update public.invites set accepted_at = now(), accepted_by = uid where id = inv.id;
  insert into public.activity (workspace_id, actor, actor_name, action, entity, title)
    values (inv.workspace_id, uid, coalesce(inv.display_name, lower(inv.email)), 'join', 'member', 'انضم للمساحة');
  return inv.workspace_id;
end $$;

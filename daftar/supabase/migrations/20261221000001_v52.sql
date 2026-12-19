-- 5.2: الاسم الجديد Bills Center. إضافات فقط، ما يتحذف أي شي، وأسماء المساحات الموجودة ما تتغير.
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
    values (left(trim(coalesce(nullif(trim(p_name), ''), 'Bills Center')), 80), uid, case when first then now() + interval '14 days' end)
    returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

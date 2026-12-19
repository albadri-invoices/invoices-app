-- Kaydly 5.1 (الخليج): تجربة 14 يوم، وحفظ ملف الفاتورة الإلكترونية (XML) جنب المستند.
-- إضافات فقط، ما يتحذف أي شي من البيانات.

-- 1) التجربة المجانية 14 يوم لأول مساحة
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
    values (left(trim(coalesce(nullif(trim(p_name), ''), 'Kaydly')), 80), uid, case when first then now() + interval '14 days' end)
    returning id into ws;
  insert into public.members (workspace_id, user_id, role, email)
    values (ws, uid, 'owner', lower(auth.jwt() ->> 'email'));
  return ws;
end $$;

-- اللي تجربتهم شغالة الحين ياخذون نفس المدة الجديدة (14 يوم من بداية مساحتهم)
update public.workspaces
   set trial_until = created_at + interval '14 days'
 where plan = 'free' and trial_until > now() and trial_until < created_at + interval '14 days';

-- 2) ملفات الفاتورة الإلكترونية الرسمية (XML) تنحفظ في نفس مكان الصور
update storage.buckets
   set allowed_mime_types = array(select distinct unnest(coalesce(allowed_mime_types, '{}') || array['application/xml', 'text/xml']))
 where id = 'docs';

-- 3) مصدر جديد للمستند: xml (قراءة من ملف الفاتورة الإلكترونية نفسه)
alter table public.documents drop constraint if exists documents_source_check;
alter table public.documents add constraint documents_source_check check (source in ('ai', 'qr', 'xml', 'manual', 'import'));

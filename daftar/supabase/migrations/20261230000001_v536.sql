-- Bills Center 5.3.6 (P0.6): إضافة فقط. ما نحذف أي مستند أو عمود أو ملف من بيانات المستخدمين.
-- 1) سجل الاسترجاع في الخادم (P06-01/02/03): ملكية عناصر كل عملية استرجاع تنحفظ في الخادم لحظة الإدخال،
--    والتنظيف يصير داخل معاملة وحدة: يقفل المساحة، يفحص كل الاعتماديات، وبعدين يحذف. أي فشل = ما ينحذف شي.
-- التراجع: supabase/rollback/20261230000001_v536_down.sql

-- ============ 1) سجل عمليات الاسترجاع ============
create table if not exists public.restore_ops (
  restore_id uuid primary key,
  user_id uuid not null,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  temp_name text not null,
  status text not null default 'running' check (status in ('running', 'verified', 'finished', 'discarding')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- العناصر المخطط لها (معرّفات جديدة يحددها العميل مرة وحدة عند البداية، ولازم ما تكون موجودة)، و«created» لما ينحفظ السطر فعلاً بنفس العملية
create table if not exists public.restore_items (
  restore_id uuid not null references public.restore_ops (restore_id) on delete cascade,
  kind text not null check (kind in ('documents', 'units', 'properties', 'categories', 'file_pending')),
  item_id text not null,
  created boolean not null default false,
  primary key (restore_id, kind, item_id)
);
create index if not exists restore_items_item on public.restore_items (item_id);
alter table public.restore_ops enable row level security;
alter table public.restore_items enable row level security;
revoke all on public.restore_ops, public.restore_items from public, anon, authenticated;
grant select on public.restore_ops to authenticated;
drop policy if exists restore_ops_own on public.restore_ops;
create policy restore_ops_own on public.restore_ops for select to authenticated using (user_id = auth.uid());

-- بداية العملية: تنشئ المساحة وتسجل الخطة. تكرارها بنفس الرقم (رد ضاع) يرجع نفس المساحة وما ينشئ ثانية.
-- ما تقبل خطة جديدة لعملية موجودة (ما ينوسع سجل الملكية بعد البداية)
create or replace function public.restore_begin(p_restore_id uuid, p_name text, p_plan jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); op public.restore_ops; ws uuid; k text; n int := 0;
begin
  if uid is null then raise exception 'سجّل دخولك أولاً' using errcode = '28000'; end if;
  select * into op from public.restore_ops where restore_id = p_restore_id;
  if found then
    if op.user_id <> uid then raise exception 'عملية الاسترجاع لمستخدم ثاني' using errcode = '42501'; end if;
    return op.workspace_id;
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' then raise exception 'خطة الاسترجاع ناقصة' using errcode = '22023'; end if;
  ws := public.create_workspace(p_name);
  insert into public.restore_ops (restore_id, user_id, workspace_id, temp_name) values (p_restore_id, uid, ws, p_name);
  foreach k in array array['documents', 'units', 'properties', 'categories'] loop
    if jsonb_typeof(coalesce(p_plan -> k, '[]')) <> 'array' then raise exception 'خطة الاسترجاع غير صالحة (%)', k using errcode = '22023'; end if;
    insert into public.restore_items (restore_id, kind, item_id)
      select p_restore_id, k, x from jsonb_array_elements_text(coalesce(p_plan -> k, '[]')) x;
    get diagnostics n = row_count;
  end loop;
  -- معرّفات الخطة لازم تكون جديدة: ما نسجل ملكية سطر موجود
  if exists (select 1 from public.restore_items i where i.restore_id = p_restore_id and (
       (i.kind = 'documents' and exists (select 1 from public.documents d where d.id::text = i.item_id))
    or (i.kind = 'units' and exists (select 1 from public.units u where u.id::text = i.item_id))
    or (i.kind = 'properties' and exists (select 1 from public.properties p where p.id::text = i.item_id))
    or (i.kind = 'categories' and exists (select 1 from public.categories c where c.id::text = i.item_id)))) then
    raise exception 'الخطة فيها معرّف موجود من قبل' using errcode = '23505';
  end if;
  return ws;
end $$;
revoke all on function public.restore_begin(uuid, text, jsonb) from public, anon;
grant execute on function public.restore_begin(uuid, text, jsonb) to authenticated;

-- كل سطر ينضاف مع ترويسة x-restore-id: لازم يكون من خطة عملية جارية لنفس المستخدم ونفس المساحة، وينعلّم «انشأته العملية»
create or replace function public.restore_track() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hdr text; rid uuid; ok boolean;
begin
  begin hdr := nullif(current_setting('request.headers', true), '')::json ->> 'x-restore-id'; exception when others then hdr := null; end;
  if hdr is null then return new; end if;
  begin rid := hdr::uuid; exception when others then raise exception 'رقم عملية الاسترجاع غير صالح' using errcode = '22023'; end;
  update public.restore_items i set created = true
    from public.restore_ops o
   where i.restore_id = rid and i.kind = tg_table_name and i.item_id = new.id::text
     and o.restore_id = rid and o.user_id = auth.uid() and o.workspace_id = new.workspace_id and o.status = 'running';
  get diagnostics ok = row_count;
  if not ok then raise exception 'السطر مو من خطة عملية استرجاع جارية لهالمستخدم والمساحة' using errcode = '42501'; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['documents', 'units', 'properties', 'categories'] loop
    execute format('drop trigger if exists zz_restore_track on public.%I', t);
    execute format('create trigger zz_restore_track before insert on public.%I for each row execute function public.restore_track()', t);
  end loop;
end $$;

-- التحقق نجح: من هنا ما فيه تنظيف أبداً. والإنهاء يغيّر الاسم ويعلّم «خلصت» بنفس المعاملة
create or replace function public.restore_mark_verified(p_restore_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare op public.restore_ops;
begin
  select * into op from public.restore_ops where restore_id = p_restore_id and user_id = auth.uid() for update;
  if not found then raise exception 'عملية الاسترجاع مو موجودة أو مو لك' using errcode = '42501'; end if;
  if op.status in ('verified', 'finished') then return op.status; end if;
  if op.status <> 'running' then raise exception 'العملية انلغت (%): ما تتأكد', op.status using errcode = '55000'; end if;
  update public.restore_ops set status = 'verified', updated_at = now() where restore_id = p_restore_id;
  return 'verified';
end $$;
create or replace function public.restore_finish(p_restore_id uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare op public.restore_ops;
begin
  select * into op from public.restore_ops where restore_id = p_restore_id and user_id = auth.uid() for update;
  if not found then raise exception 'عملية الاسترجاع مو موجودة أو مو لك' using errcode = '42501'; end if;
  if op.status = 'finished' then return 'finished'; end if;
  if op.status <> 'verified' then raise exception 'العملية ما تأكدت (%): ما تخلص', op.status using errcode = '55000'; end if;
  update public.workspaces set name = left(trim(p_name), 80) where id = op.workspace_id;
  update public.restore_ops set status = 'finished', updated_at = now() where restore_id = p_restore_id;
  return 'finished';
end $$;

-- العدّ من الخادم (قراءة بس): اللي باقي من العملية، واللي مو منها، والملفات المعلقة. التطبيق ما يقول «فاضية» إلا من هنا
create or replace function public.restore_counts(p_restore_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare op public.restore_ops; ws uuid; pend text[];
begin
  select * into op from public.restore_ops where restore_id = p_restore_id and user_id = auth.uid();
  if not found then raise exception 'عملية الاسترجاع مو موجودة في سجل الخادم أو مو لك' using errcode = '42501'; end if;
  ws := op.workspace_id;
  select coalesce(array_agg(item_id order by item_id), '{}') into pend from public.restore_items where restore_id = p_restore_id and kind = 'file_pending'
    and exists (select 1 from storage.objects o where o.bucket_id = 'docs' and o.name = item_id);
  return jsonb_build_object('status', op.status, 'workspace_id', ws, 'files_to_delete', to_jsonb(pend),
    'left', jsonb_build_object(
      'documents', (select count(*) from public.documents d join public.restore_items i on i.restore_id = p_restore_id and i.kind = 'documents' and i.item_id = d.id::text),
      'units', (select count(*) from public.units d join public.restore_items i on i.restore_id = p_restore_id and i.kind = 'units' and i.item_id = d.id::text),
      'properties', (select count(*) from public.properties d join public.restore_items i on i.restore_id = p_restore_id and i.kind = 'properties' and i.item_id = d.id::text),
      'categories', (select count(*) from public.categories d join public.restore_items i on i.restore_id = p_restore_id and i.kind = 'categories' and i.item_id = d.id::text),
      'files', coalesce(array_length(pend, 1), 0)),
    'foreign', jsonb_build_object(
      'documents', (select count(*) from public.documents d where d.workspace_id = ws and not exists (select 1 from public.restore_items i where i.restore_id = p_restore_id and i.kind = 'documents' and i.item_id = d.id::text)),
      'units', (select count(*) from public.units d where d.workspace_id = ws and not exists (select 1 from public.restore_items i where i.restore_id = p_restore_id and i.kind = 'units' and i.item_id = d.id::text)),
      'properties', (select count(*) from public.properties d where d.workspace_id = ws and not exists (select 1 from public.restore_items i where i.restore_id = p_restore_id and i.kind = 'properties' and i.item_id = d.id::text)),
      'categories', (select count(*) from public.categories d where d.workspace_id = ws and not exists (select 1 from public.restore_items i where i.restore_id = p_restore_id and i.kind = 'categories' and i.item_id = d.id::text)),
      'files', (select count(*) from storage.objects o where o.bucket_id = 'docs' and o.name like ws::text || '/%' and not (o.name = any (pend)))));
end $$;

-- التنظيف: معاملة وحدة. يقفل المساحة (أي إدخال جديد فيها ينتظر لين نخلص)، ويقفل عناصر العملية، ويفحص كل اللي يعتمد عليها،
-- وبعدين يحذف بس اللي أنشأته العملية وما يعتمد عليه شي من برّا. الملفات: يرجّع قائمة الملفات اللي ينفع تنحذف (يحفظها «معلقة»)،
-- والعميل يحذفها، والاستدعاء الجاي يتأكد إنها راحت فعلاً من storage.objects. أي خطأ = المعاملة كلها ترجع وما ينحذف شي.
create or replace function public.restore_cleanup(p_restore_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare op public.restore_ops; ws uuid; d_del uuid[]; u_del uuid[]; p_del uuid[]; c_del uuid[]; changed boolean := true;
  kept uuid[]; left_ jsonb; pend text[]; nd int; nu int; np int; nc int;
begin
  select * into op from public.restore_ops where restore_id = p_restore_id and user_id = auth.uid() for update;
  if not found then raise exception 'عملية الاسترجاع مو موجودة في سجل الخادم أو مو لك: ما نحذف شي' using errcode = '42501'; end if;
  if op.status in ('verified', 'finished') then raise exception 'الاسترجاع تأكد (%): التنظيف ممنوع', op.status using errcode = '55000'; end if;
  ws := op.workspace_id;
  if ws is null then return jsonb_build_object('status', 'no_workspace'); end if;
  perform 1 from public.workspaces where id = ws for update;
  update public.restore_ops set status = 'discarding', updated_at = now() where restore_id = p_restore_id;

  -- العناصر اللي أنشأتها العملية فعلاً (من الخادم، مو من سجل العميل)، مقفولة
  select coalesce(array_agg(d.id), '{}') into d_del from public.documents d join public.restore_items i
    on i.restore_id = p_restore_id and i.kind = 'documents' and i.created and i.item_id = d.id::text where d.workspace_id = ws;
  perform 1 from public.documents where id = any (d_del) for update;
  select coalesce(array_agg(x.id), '{}') into u_del from public.units x join public.restore_items i
    on i.restore_id = p_restore_id and i.kind = 'units' and i.created and i.item_id = x.id::text where x.workspace_id = ws;
  perform 1 from public.units where id = any (u_del) for update;
  select coalesce(array_agg(x.id), '{}') into p_del from public.properties x join public.restore_items i
    on i.restore_id = p_restore_id and i.kind = 'properties' and i.created and i.item_id = x.id::text where x.workspace_id = ws;
  perform 1 from public.properties where id = any (p_del) for update;
  select coalesce(array_agg(x.id), '{}') into c_del from public.categories x join public.restore_items i
    on i.restore_id = p_restore_id and i.kind = 'categories' and i.created and i.item_id = x.id::text where x.workspace_id = ws;
  perform 1 from public.categories where id = any (c_del) for update;

  -- مستند يعتمد عليه شي من برّا العملية = يبقى: مستند ثاني مربوط فيه، تأكيد عملة، إخفاء تنبيه، نسخة روابط قديمة
  while changed loop
    changed := false;
    select coalesce(array_agg(x), '{}') into kept from unnest(d_del) x where
         exists (select 1 from public.documents o where o.linked_id = x and not (o.id = any (d_del)))
      or exists (select 1 from public.currency_checks c where c.document_id = x)
      or exists (select 1 from public.alert_dismissals a where a.doc_id = x)
      or exists (select 1 from public.v535_link_backup b where b.document_id = x);
    if cardinality(kept) > 0 then
      d_del := array(select x from unnest(d_del) x where not (x = any (kept))); changed := true;
    end if;
  end loop;
  -- وحدة/عقار/خدمة يعتمد عليها مستند باقي أو وحدة باقية = تبقى (الحذف كان بيسوي SET NULL أو CASCADE على بيانات مو من العملية)
  select coalesce(array_agg(x), '{}') into u_del from unnest(u_del) x
    where not exists (select 1 from public.documents o where o.unit_id = x and not (o.id = any (d_del)));
  select coalesce(array_agg(x), '{}') into p_del from unnest(p_del) x
    where not exists (select 1 from public.documents o where o.property_id = x and not (o.id = any (d_del)))
      and not exists (select 1 from public.units o where o.property_id = x and not (o.id = any (u_del)));
  select coalesce(array_agg(x), '{}') into c_del from unnest(c_del) x
    where not exists (select 1 from public.documents o where o.category_id = x and not (o.id = any (d_del)));

  -- الملفات: أصل مستند انحذف، داخل مجلد المساحة، وما يستخدمه أي مستند باقي في أي مساحة
  insert into public.restore_items (restore_id, kind, item_id)
    select p_restore_id, 'file_pending', d.image_path from public.documents d
     where d.id = any (d_del) and d.image_path like ws::text || '/%'
       and not exists (select 1 from public.documents o where o.image_path = d.image_path and not (o.id = any (d_del)))
  on conflict do nothing;
  -- ملف رفعته العملية ومستنده ما انحفظ (مسار = معرّف مستند من الخطة)، انرفع بعد بداية العملية
  insert into public.restore_items (restore_id, kind, item_id)
    select p_restore_id, 'file_pending', o.name from storage.objects o join public.restore_items i
      on i.restore_id = p_restore_id and i.kind = 'documents' and o.name like ws::text || '/' || i.item_id || '.%'
     where o.bucket_id = 'docs' and o.created_at >= op.created_at
       and not exists (select 1 from public.documents x where x.image_path = o.name and not (x.id = any (d_del)))
  on conflict do nothing;

  delete from public.documents where id = any (d_del);
  get diagnostics nd = row_count;
  delete from public.units where id = any (u_del);
  get diagnostics nu = row_count;
  delete from public.properties where id = any (p_del);
  get diagnostics np = row_count;
  delete from public.categories where id = any (c_del);
  get diagnostics nc = row_count;

  -- الملفات المعلقة اللي راحت فعلاً من التخزين تنشال من القائمة
  delete from public.restore_items i where i.restore_id = p_restore_id and i.kind = 'file_pending'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'docs' and o.name = i.item_id);
  select coalesce(array_agg(item_id order by item_id), '{}') into pend from public.restore_items where restore_id = p_restore_id and kind = 'file_pending';

  select public.restore_counts(p_restore_id) into left_;
  return left_ || jsonb_build_object('deleted', jsonb_build_object('documents', nd, 'units', nu, 'properties', np, 'categories', nc));
end $$;
-- تسمية مساحة عملية انلغت (بس لعملية في حالة discarding لنفس المستخدم)
create or replace function public.restore_name_discarded(p_restore_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare op public.restore_ops;
begin
  select * into op from public.restore_ops where restore_id = p_restore_id and user_id = auth.uid() and status = 'discarding';
  if not found then raise exception 'ما ينفع تسمية هالمساحة' using errcode = '42501'; end if;
  update public.workspaces set name = left(trim(p_name), 80) where id = op.workspace_id;
end $$;
do $$ declare f text; begin
  foreach f in array array['restore_counts(uuid)', 'restore_mark_verified(uuid)', 'restore_finish(uuid, text)', 'restore_cleanup(uuid)', 'restore_name_discarded(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.restore_track() from public, anon, authenticated;
end $$;

-- ============ 2) ملفات الحجر من نسخ قديمة (P06-06) ============
-- ملف معلق بدون صاحب معروف: هويته القديمة (docId) ما تنتقل إلا إذا الخادم يثبت إن هالمستخدم هو اللي رفع أصله فعلاً
-- (ملف بنفس المعرّف داخل مجلد المساحة، صاحبه في التخزين = المستخدم، وما فيه مستند بنفس المعرّف في مساحة ثانية). غير كذا = رفع جديد
create or replace function public.quarantine_owner_ok(p_ws uuid, p_doc uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.is_member(p_ws)
    and exists (select 1 from storage.objects o where o.bucket_id = 'docs' and o.owner = auth.uid()
                  and o.name like p_ws::text || '/' || p_doc::text || '.%')
    and not exists (select 1 from public.documents d where d.id = p_doc and (d.workspace_id <> p_ws or d.created_by is distinct from auth.uid()))
$$;
revoke all on function public.quarantine_owner_ok(uuid, uuid) from public, anon;
grant execute on function public.quarantine_owner_ok(uuid, uuid) to authenticated;

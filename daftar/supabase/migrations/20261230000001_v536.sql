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
  -- 5.3.6 (مراجعة مستقلة): كل معرّف في الخطة لازم يكون UUID صحيح (ما نقبل «%» أو «_» تطابق ملفات غيرها في مسارات التخزين)
  if exists (select 1 from public.restore_items i where i.restore_id = p_restore_id
              and i.item_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'الخطة فيها معرّف غير صالح' using errcode = '22023';
  end if;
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
  -- 5.3.6 (مراجعة مستقلة): نقفل سطر العملية (مشترك) قبل التحقق: لو التنظيف شغال ينتظر لين يخلص، وبعده الحالة ما تكون «جارية» فينرفض
  perform 1 from public.restore_ops o where o.restore_id = rid and o.status = 'running' for share;
  if not found then raise exception 'السطر مو من خطة عملية استرجاع جارية لهالمستخدم والمساحة' using errcode = '42501'; end if;
  update public.restore_items i set created = true
    from public.restore_ops o
   where i.restore_id = rid and i.kind = tg_table_name and i.item_id = new.id::text
     and o.restore_id = rid and o.user_id = auth.uid() and o.workspace_id = new.workspace_id and o.status = 'running';
  get diagnostics ok = row_count;
  if not ok then raise exception 'السطر مو من خطة عملية استرجاع جارية لهالمستخدم والمساحة' using errcode = '42501'; end if;
  return new;
end $$;
-- P0.6-10: لو المشغل موجود (ترقية ثانية) أو حالته محفوظة من تراجع سابق، نرجّعها (O/D/R/A) بعد إعادة إنشائه؛ الجديد يبدأ شغال (O)
do $$ declare t text; st "char"; begin
  foreach t in array array['documents', 'units', 'properties', 'categories'] loop
    select g.tgenabled into st from pg_trigger g where g.tgrelid = format('public.%I', t)::regclass and g.tgname = 'zz_restore_track' and not g.tgisinternal;
    -- بعد تراجع: الحالة اللي حفظها ملف التراجع
    if st is null and to_regclass('public.v536_trigger_state') is not null then
      execute 'select state from public.v536_trigger_state where tbl = $1 and tgname = $2' into st using t, 'zz_restore_track';
    end if;
    execute format('drop trigger if exists zz_restore_track on public.%I', t);
    execute format('create trigger zz_restore_track before insert on public.%I for each row execute function public.restore_track()', t);
    if st is not null and st <> 'O' then
      execute format('alter table public.%I %s trigger zz_restore_track', t,
        case st when 'D' then 'disable' when 'A' then 'enable always' when 'R' then 'enable replica' end);
    end if;
    st := null;
  end loop;
  -- الحالات المحفوظة انطبقت؛ الجدول (حالات مشغلات بس، ما فيه بيانات مستخدم) ما له داعي بعد
  drop table if exists public.v536_trigger_state;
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

-- ============ 3) الإيجار: رقم العقد في السند أولاً (P0.6-09) ============
-- نسخة 5.3.5 من الدالة محفوظة في ملف التراجع
CREATE OR REPLACE FUNCTION public.documents_v53()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.documents; c int; why text; numbered boolean := false; reasons text[] := coalesce(new.review_reasons, '{}');
  rd date := coalesce(new.doc_date, (now() at time zone 'utc')::date); cancel date;
begin
  -- العملة: تتأكد لما المستخدم يغيّرها أو يعلّم المستند «تمت المراجعة»
  if tg_op = 'UPDATE' and not new.currency_confirmed
     and (new.currency is distinct from old.currency or (new.reviewed and not old.reviewed)) then
    new.currency_confirmed := true;
  end if;
  if not new.currency_confirmed and not ('العملة غير مؤكدة' = any(reasons)) then reasons := reasons || 'العملة غير مؤكدة'::text; end if;
  if new.currency_confirmed then reasons := array_remove(reasons, 'العملة غير مؤكدة'); end if;

  -- الإشعار الدائن: المبالغ تنحفظ موجبة دائماً، والإشارة تنحسب في التقارير (ما تنقلب مرتين)
  if new.kind = 'invoice' and new.doc_subtype = 'credit_note' then
    new.amount := abs(new.amount); new.vat_amount := abs(new.vat_amount); new.net_amount := abs(new.net_amount);
    -- ينقص المصاريف والضريبة، مو دخل نقدي
    if not new.direction_manual then new.direction := 'out'; end if;
  end if;
  -- المرتجع (إشعار دائن) والإشعار المدين: ينربطون بالفاتورة الأصلية من رقمها، بس إذا المورد نفسه ولقينا فاتورة وحدة
  if new.kind = 'invoice' and new.doc_subtype in ('credit_note', 'debit_note') then
    if not new.link_manual then
      new.linked_id := null; new.link_issue := null;
      if public.norm_no(new.ref_no) <> '' then
        select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice' and x.id <> new.id
          and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
          and public.same_vendor(x, new);
        if c = 1 then
          select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice' and x.id <> new.id
            and coalesce(x.doc_subtype, 'invoice') = 'invoice' and public.norm_no(x.doc_no) = public.norm_no(new.ref_no)
            and public.same_vendor(x, new);
          new.linked_id := l.id; new.link_note := case when new.doc_subtype = 'debit_note' then 'إشعار مدين للفاتورة ' else 'مرتجع للفاتورة ' end || coalesce(l.doc_no, '');
          if l.currency is distinct from new.currency then new.link_issue := 'عملة الإشعار تختلف عن عملة الفاتورة الأصلية'; end if;
        elsif c > 1 then new.link_issue := 'أكثر من فاتورة بنفس الرقم ' || new.ref_no || '، اختر الأصلية';
        else new.link_issue := 'ما لقيت الفاتورة الأصلية رقم ' || new.ref_no;
        end if;
      end if;
    end if;
  end if;

  -- سند دفع لفاتورة مشتريات (مو كهرباء/ماء/إيجار): ينربط بالفاتورة إذا رقمها مكتوب
  if new.kind = 'receipt' and coalesce(new.service, 'other') = 'other' and not new.link_manual and new.linked_id is null
     and public.norm_no(new.ref_no) <> '' then
    select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice'
      and coalesce(x.doc_subtype, 'invoice') in ('invoice', 'debit_note') and public.norm_no(x.doc_no) = public.norm_no(new.ref_no);
    if c = 1 then
      select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'invoice'
        and coalesce(x.doc_subtype, 'invoice') in ('invoice', 'debit_note') and public.norm_no(x.doc_no) = public.norm_no(new.ref_no);
      if l.currency is distinct from new.currency then new.link_issue := 'عملة السند تختلف عن عملة الفاتورة، ما انحسب دفعة';
      else new.linked_id := l.id; new.link_issue := null; new.link_note := 'دفعة للفاتورة ' || coalesce(l.doc_no, '') || coalesce(' · ' || l.party, '');
      end if;
    elsif c > 1 then new.link_issue := 'أكثر من فاتورة بنفس الرقم ' || new.ref_no || '، اختر الصحيحة';
    end if;
  end if;

  -- سند الإيجار: ما يخصم من عقد إلا إذا الوحدة والتاريخ والعملة مطابقة. عند الشك: مراجعة
  if new.kind = 'receipt' and coalesce(new.service, '') = 'rent' then
    -- 5.3.6 (P0.6-09): رقم العقد المكتوب في السند له الأولوية: نربط بعقده هو بس (متأخرات عقد قديم ما تروح للعقد الجديد)،
    --   ولو المستخدم اختار الوحدة نبحث في عقودها. رقم ما يطابق أي عقد، أو يطابق أكثر من عقد = مراجعة، بدون ربط بالتاريخ.
    --   المستخدم لو غيّر العقد المربوط بنفسه، نحترم اختياره (والتحقق تحت يشيك الوحدة والعملة). بدون رقم: نفس القواعد القديمة
    --   واستثناء ثاني: المستخدم صحّح الوحدة بنفسه لوحدة ما فيها هالرقم (الرقم انقرا غلط): اختياره يغلب وتمشي قواعد الوحدة تحت
    if public.norm_no(new.contract_no) <> ''
       -- اختيار يدوي للعقد: لحظة الاختيار، أو اختيار سابق باقي (نفس العقد ونفس رقم العقد في السند) — ما ينمسح بأي تعديل لاحق
       and not (tg_op = 'UPDATE' and new.link_manual and new.linked_id is not null
                and (new.linked_id is distinct from old.linked_id
                     or (old.link_manual and new.linked_id is not distinct from old.linked_id
                         and public.norm_no(new.contract_no) = public.norm_no(old.contract_no))))
       -- تصحيح يدوي للوحدة: نعتمد على الحالة المحفوظة (الوحدة اليدوية ما فيها عقد بهالرقم)، مو على «الوحدة تغيّرت في هالأمر»
       and not (new.link_manual and new.unit_id is not null
                and not exists (select 1 from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
                                  and public.norm_no(x.contract_no) = public.norm_no(new.contract_no) and x.unit_id = new.unit_id)) then
      numbered := true;
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
        and public.norm_no(x.contract_no) = public.norm_no(new.contract_no) and (new.unit_id is null or x.unit_id is null or x.unit_id = new.unit_id);
      if c = 1 then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease'
          and public.norm_no(x.contract_no) = public.norm_no(new.contract_no) and (new.unit_id is null or x.unit_id is null or x.unit_id = new.unit_id);
        new.linked_id := l.id; new.unit_id := coalesce(new.unit_id, l.unit_id); new.property_id := coalesce(new.property_id, l.property_id);
        new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, ''); new.link_issue := null;
      elsif c = 0 then
        new.linked_id := null; new.link_note := null;
        new.link_issue := 'رقم العقد في السند (' || new.contract_no || ') ما يطابق أي عقد' || case when new.unit_id is not null then ' لهالوحدة' else '' end || '، راجع الربط';
      else
        new.linked_id := null; new.link_note := null;
        new.link_issue := 'أكثر من عقد بنفس الرقم ' || new.contract_no || '، اختر العقد الصحيح';
      end if;
    end if;
    -- غيّر المستخدم الوحدة يدوياً: نختار عقد الوحدة الجديدة
    if not numbered and new.link_manual and new.unit_id is not null and (tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id
       or new.linked_id is null or not exists (select 1 from public.documents x where x.id = new.linked_id and x.kind = 'lease' and x.unit_id = new.unit_id)) then
      new.linked_id := null; new.link_note := null; new.link_issue := null;
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
        and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
        and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
      if c = 1 then
        select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
          and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
          and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
        new.linked_id := l.id;
        new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
      elsif c > 1 then new.link_issue := 'أكثر من عقد للوحدة في تاريخ السند، اختر العقد الصحيح';
      else
        -- 5.3.5: دفعة متأخرات بعد نهاية العقد أو إلغائه، والمستخدم اختار الوحدة بنفسه:
        -- نربطها بعقد الوحدة اللي بدأ قبل السند، لو هو عقد واحد (أو واحد فقط رقمه يطابق رقم العقد في السند)
        select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id and x.start_date <= rd
          and (public.norm_no(new.contract_no) = '' or public.norm_no(x.contract_no) = public.norm_no(new.contract_no));
        if c = 1 then
          select * into l from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id and x.start_date <= rd
            and (public.norm_no(new.contract_no) = '' or public.norm_no(x.contract_no) = public.norm_no(new.contract_no));
          new.linked_id := l.id;
          new.link_note := 'إيجار' || coalesce(' من ' || l.tenant, '') || coalesce(' · عقد ' || l.contract_no, '');
        else new.link_issue := 'ما لقيت عقد إيجار للوحدة المختارة في تاريخ السند، راجع الربط';
        end if;
      end if;
    end if;
    -- الربط الآلي بالوحدة: لو فيه أكثر من عقد للوحدة في تاريخ السند، ما نختار
    if not numbered and not new.link_manual and new.linked_id is not null and new.unit_id is not null
       and not exists (select 1 from public.documents x where x.id = new.linked_id
                       and public.norm_no(new.contract_no) <> '' and public.norm_no(x.contract_no) = public.norm_no(new.contract_no)) then
      select count(*) into c from public.documents x where x.workspace_id = new.workspace_id and x.kind = 'lease' and x.unit_id = new.unit_id
        and rd between x.start_date - 31 and coalesce(x.end_date, x.start_date) + 31
        and not exists (select 1 from public.documents k where k.kind = 'lease_cancel' and k.linked_id = x.id and k.workspace_id = x.workspace_id and k.cancel_date < rd - 31);
      if c > 1 then new.linked_id := null; new.link_note := null; new.link_issue := 'أكثر من عقد للوحدة في تاريخ السند، اختر العقد الصحيح'; end if;
    end if;
    -- تحقق من العقد المربوط (آلياً أو يدوياً)
    if new.linked_id is not null then
      select * into l from public.documents where id = new.linked_id;
      why := null;
      if l.kind is distinct from 'lease' or l.workspace_id is distinct from new.workspace_id then why := 'السند مربوط بمستند مو عقد إيجار';
      elsif new.unit_id is not null and l.unit_id is not null and l.unit_id <> new.unit_id then why := 'وحدة السند تختلف عن وحدة العقد';
      elsif l.currency is distinct from new.currency then why := 'عملة السند تختلف عن عملة العقد، ما انحسب من الإيجار';
      elsif l.start_date is not null and new.doc_date is not null and new.doc_date < l.start_date - 31 then why := 'تاريخ السند قبل بداية العقد';
      else
        select min(x.cancel_date) into cancel from public.documents x where x.kind = 'lease_cancel' and x.linked_id = l.id and x.workspace_id = l.workspace_id;
        -- 5.3.5: الربط اليدوي (المستخدم اختار الوحدة) يقبل دفعة بعد الإلغاء أو النهاية: متأخرات تنحسب على الشهور المستحقة قبل الإلغاء
        if new.doc_date is not null and not new.link_manual and new.doc_date > coalesce(least(cancel, l.end_date), cancel, l.end_date) + 31 then
          why := case when cancel is not null and cancel <= coalesce(l.end_date, cancel) then 'تاريخ السند بعد إلغاء العقد' else 'تاريخ السند بعد نهاية العقد' end;
        end if;
      end if;
      if why is not null then new.linked_id := null; new.link_note := null; new.link_issue := why; end if;
    end if;
  end if;

  -- احتمال تكرار بدون رقم مستند: ما نرفض، نطلب مراجعة
  reasons := array_remove(reasons, 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة');
  if new.kind in ('invoice', 'receipt') and public.norm_no(new.doc_no) = '' and new.doc_date is not null
     and coalesce(new.amount, new.paid_amount) is not null and exists (
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.vis_class(x.kind, x.category_id) = public.vis_class(new.kind, new.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, '') = coalesce(new.doc_subtype, '') and x.doc_date = new.doc_date and x.currency = new.currency
         and coalesce(x.amount, x.paid_amount) = coalesce(new.amount, new.paid_amount)
         and public.norm_ar(coalesce(x.party, x.tenant, x.account_no, '')) = public.norm_ar(coalesce(new.party, new.tenant, new.account_no, ''))) then
    reasons := reasons || 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة'::text;
  end if;
  -- نفس الرقم والمبلغ بس المورد أو العملة غير معروفة: ما نرفض، نطلب مراجعة
  reasons := array_remove(reasons, 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)');
  -- بأي ترتيب: المجهول ثم المعروف أو العكس. موردين معروفين مختلفين ما ينعلّمون
  if new.kind in ('invoice', 'warranty', 'other') and public.norm_no(new.doc_no) <> '' and new.amount is not null and exists (
       select 1 from public.documents x where x.workspace_id = new.workspace_id and public.vis_class(x.kind, x.category_id) = public.vis_class(new.kind, new.category_id) and x.id <> new.id and x.kind = new.kind
         and coalesce(x.doc_subtype, 'invoice') = coalesce(new.doc_subtype, 'invoice')
         and public.norm_no(x.doc_no) = public.norm_no(new.doc_no) and x.amount is not null and abs(x.amount) = abs(new.amount)
         and (public.vendor_key(new) = '' or not new.currency_confirmed or public.vendor_key(x) = '' or not x.currency_confirmed)
         and (public.vendor_key(new) = '' or public.vendor_key(x) = '' or public.vendor_key(x) = public.vendor_key(new))) then
    reasons := reasons || 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)'::text;
  end if;
  new.review_reasons := reasons;
  return new;
end $function$;

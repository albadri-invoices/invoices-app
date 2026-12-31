-- اختبارات P0.5 (نسخة 5.3.5) لقاعدة البيانات. كل حالة تنسجل (ما يوقف عند أول فشل)، والنتيجة النهائية P05_PASSED أو P05_FAILED
-- 1) الدفتر: تاريخ التقرير الموحد، والسند المربوط ما ينحسب مرتين
-- 2) تغيير التصنيف/الخدمة: نص الربط عند الموظف ما يكشف مستند خدمة ثانية
-- 3) نصوص الربط القديمة (قبل الحماية) تنظف عند الترقية، والأصل محفوظ في جدول خاص
-- 4) الأدوار: مالك، كهرباء وماء، سندات، إيجارات، تصنيف خاص، مستخدم مساحة ثانية، عضو محذوف، صلاحية متغيرة
-- 5) التخزين: قراءة، قائمة، تنزيل، رفع، تعديل، رفع فوق موجود (upsert)، حذف — كل عملية لحالها
-- 6) الدوال الخاصة: search_path وصلاحيات التنفيذ وRLS
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
create temp table p05_fail (msg text);
create temp table p05_n (n int);
insert into p05_n values (0);
grant all on p05_fail, p05_n to authenticated;
create or replace function pg_temp.chk(cond boolean, msg text) returns void language plpgsql as $$
begin
  update p05_n set n = n + 1;
  if cond is distinct from true then insert into p05_fail values (msg); raise notice 'FAIL - %', msg;
  else raise notice 'ok - %', msg; end if;
end $$;
create or replace function pg_temp.errd(q text) returns text language plpgsql as $$
declare s text; m text;
begin
  execute q; return null;
exception when others then get stacked diagnostics s = returned_sqlstate, m = message_text; return s || ' | ' || m;
end $$;
create or replace function pg_temp.login(uid uuid, email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, false);
  perform set_config('request.jwt.claim.sub', uid::text, false);
end $$;
grant execute on all functions in schema pg_temp to authenticated;

\set ali '11111111-1111-1111-1111-111111111111'
\set sara '22222222-2222-2222-2222-222222222222'
\set ut '77777777-7777-7777-7777-777777777771'
\set rc '77777777-7777-7777-7777-777777777772'
\set rn '77777777-7777-7777-7777-777777777773'
\set cs '77777777-7777-7777-7777-777777777774'
\set gone '77777777-7777-7777-7777-777777777775'
\set chg '77777777-7777-7777-7777-777777777776'

-- ===== تجهيز =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select public.create_workspace('مساحة P0.5') as w \gset
insert into public.categories (workspace_id, name) values (:'w', 'صيانة خاصة') returning id as cat \gset
insert into public.properties (workspace_id, name) values (:'w', 'عمارة P05') returning id as pr \gset
insert into public.units (workspace_id, property_id, name) values (:'w', :'pr', 'P05-U1') returning id as u1 \gset
-- فاتورة 105 + سند 40 ينربط من رقمها (المستخدم علّمه «مصروف» بيده) + إشعار دائن 10 + إشعار مدين 10
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency)
  values (:'w', 'invoice', 'INV-SECRET-1', 'مورد سري P05', '2025-12-31', 105, 'OMR') returning id as inv \gset
insert into public.documents (workspace_id, kind, direction, direction_manual, doc_no, ref_no, party, doc_date, paid_amount, currency)
  values (:'w', 'receipt', 'out', true, 'RC-1', 'INV-SECRET-1', 'مورد سري P05', '2026-01-05', 40, 'OMR') returning id as rec \gset
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, doc_date, amount, currency)
  values (:'w', 'invoice', 'credit_note', 'CN-1', 'INV-SECRET-1', 'مورد سري P05', '2025-12-31', 10, 'OMR') returning id as cn \gset
-- تواريخ: شهر الخدمة يناير والإصدار 31 ديسمبر / شهر بس / عقد ببداية بس
insert into public.documents (workspace_id, kind, account_no, doc_date, bill_month, amount, party, image_path)
  values (:'w', 'electricity', 'EL-P05', '2025-12-31', '2026-01-01', 20, 'كهرباء سرية P05', :'w' || '/p05-elec.jpg') returning id as el \gset
insert into public.documents (workspace_id, kind, account_no, bill_month, amount, party)
  values (:'w', 'water', 'WA-P05', '2026-02-01', 7, 'ماء P05') returning id as wa \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w', 'lease', 'LS-P05', 'مستأجر سري P05', '2026-03-01', null, 100, :'u1') returning id as ls \gset
-- مستند في التصنيف الخاص
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, category_id)
  values (:'w', 'invoice', 'CAT-1', 'ورشة خاصة', '2026-04-01', 30, :'cat') returning id as catdoc \gset
reset role;
insert into public.members (workspace_id, user_id, role, email, perms) values
  (:'w', :'ut', 'editor', 'ut@test.om', '{"services":["utilities"],"upload":true,"edit":true,"delete":true}'),
  (:'w', :'rc', 'editor', 'rc@test.om', '{"services":["receipts","invoices"],"upload":true,"edit":true,"delete":true}'),
  (:'w', :'rn', 'editor', 'rn@test.om', '{"services":["rentals"],"upload":true,"edit":true,"delete":false}'),
  (:'w', :'cs', 'editor', 'cs@test.om', json_build_object('services', json_build_array('c:' || :'cat'), 'upload', true, 'edit', true, 'delete', false)::jsonb),
  (:'w', :'gone', 'editor', 'gone@test.om', null),
  (:'w', :'chg', 'editor', 'chg@test.om', null);
insert into storage.objects (bucket_id, name, owner) values ('docs', :'w' || '/p05-elec.jpg', :'ali');
-- مساحة سارة (مستخدم مساحة ثانية)
set role authenticated;
select pg_temp.login(:'sara', 'sara@test.om');
select public.create_workspace('مساحة سارة P05') as w2 \gset
reset role;

-- ===== 1) الدفتر والتاريخ =====
select pg_temp.chk((select linked_id from public.documents where id = :'rec') = :'inv'::uuid, 'السند انربط بالفاتورة من رقمها');
select pg_temp.chk((select linked_id from public.documents where id = :'cn') = :'inv'::uuid, 'الإشعار الدائن انربط بالفاتورة');
set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.chk((select sum(amount) from public.ledger where workspace_id = :'w' and id in (:'inv', :'rec', :'cn')) = 95,
  'الدفتر: فاتورة 105 + سند مربوط 40 + إشعار دائن 10 = مصروف 95 (السند ما ينحسب مرة ثانية)');
select pg_temp.chk(not exists (select 1 from public.ledger where id = :'rec'), 'السند المربوط ما يطلع في الدفتر كمصروف');
select pg_temp.chk((select on_date from public.ledger where id = :'el') = '2025-12-31', 'تاريخ الإصدار 31 ديسمبر يسبق شهر الخدمة يناير (نفس التطبيق والمساعد)');
select pg_temp.chk((select on_date from public.ledger where id = :'wa') = '2026-02-01', 'شهر بس: تاريخ التقرير = شهر الفاتورة');
select pg_temp.chk((select public.report_date(d) from public.documents d where id = :'ls') = '2026-03-01', 'عقد ببداية بس: تاريخ التقرير = البداية');
select pg_temp.chk((select bill_month from public.documents where id = :'el') = '2026-01-01', 'فترة الخدمة تبقى محفوظة لحالها');
reset role;
-- بدون تاريخ: تاريخ الإنشاء الأصلي (استرجاع في سنة ثانية)، ثم تاريخ الإنشاء. يوم UTC مهما كانت منطقة الجلسة
insert into public.documents (workspace_id, kind, party, amount, orig_created_at, created_at)
  values (:'w', 'invoice', 'بدون تاريخ مسترجع', 5, '2024-06-30 23:30+00', '2027-01-02 10:00+00') returning id as nod1 \gset
insert into public.documents (workspace_id, kind, party, amount, created_at)
  values (:'w', 'invoice', 'بدون تاريخ', 6, '2026-12-31 22:30+00') returning id as nod2 \gset
set timezone = 'Asia/Muscat';
set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.chk((select on_date from public.ledger where id = :'nod1') = '2024-06-30', 'مسترجع في سنة ثانية: تاريخ الإنشاء الأصلي (2024)، مو تاريخ الاسترجاع');
select pg_temp.chk((select on_date from public.ledger where id = :'nod2') = '2026-12-31', 'بدون تاريخ: يوم الإنشاء بتوقيت UTC (31 ديسمبر) حتى لو الجلسة بتوقيت مسقط');
reset role; reset timezone;

-- ===== 2) تغيير التصنيف: الموظف ما يشوف تفاصيل المستند الأب =====
set role authenticated; select pg_temp.login(:'rc', 'rc@test.om');
select pg_temp.chk((select link_note from public.documents where id = :'cn') like '%INV-SECRET-1%', 'قبل: الإشعار والفاتورة في نفس الخدمة، فنص الربط فيه رقمها (مسموح)');
reset role; set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
update public.documents set category_id = :'cat' where id = :'inv';
reset role; set role authenticated; select pg_temp.login(:'rc', 'rc@test.om');
select pg_temp.chk(not exists (select 1 from public.documents where id = :'inv'), 'الموظف ما يشوف الفاتورة بعد نقلها لتصنيف خاص');
select pg_temp.chk(coalesce((select link_note from public.documents where id = :'cn'), '') not like '%INV-SECRET-1%'
  and coalesce((select link_note from public.documents where id = :'cn'), '') not like '%مورد سري%',
  'بعد تغيير تصنيف الفاتورة: نص الربط في الإشعار المربوط صار عام (' || coalesce((select link_note from public.documents where id = :'cn'), 'null') || ')');
select pg_temp.chk(coalesce((select link_note from public.documents where id = :'rec'), '') not like '%INV-SECRET-1%', 'والسند المربوط كمان');
reset role;
-- تغيير الخدمة (service) على فاتورة كهرباء مربوط فيها سند
set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w', 'invoice', 'INV-SAME-2', 'مورد ظاهر', '2026-05-01', 50) returning id as inv2 \gset
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, doc_date, amount) values (:'w', 'invoice', 'debit_note', 'DN-2', 'INV-SAME-2', 'مورد ظاهر', '2026-05-02', 5) returning id as dn2 \gset
update public.documents set kind = 'electricity', account_no = 'EL-MOVED' where id = :'inv2';
reset role; set role authenticated; select pg_temp.login(:'rc', 'rc@test.om');
select pg_temp.chk(coalesce((select link_note from public.documents where id = :'dn2'), '') not like '%INV-SAME-2%', 'تغيير نوع المستند الأب لخدمة ثانية: نص الربط عند الموظف صار عام');
reset role;

-- ===== 3) نصوص قديمة قبل الحماية: تنظف عند الترقية والأصل محفوظ =====
-- (نكتبها بدون المشغلات مثل ما كانت في نسخة قديمة، ثم نطبق ترقية 5.3.5 مرة ثانية على البيانات الموجودة)
alter table public.documents disable trigger user;
update public.documents set link_note = 'مرتجع للفاتورة INV-SECRET-1 · مورد سري P05' where id = :'cn';
update public.documents set link_issue = 'ربطته بعقد المستأجر مستأجر سري P05، تأكد' where id = :'wa';
alter table public.documents enable trigger user;
select count(*) as trig_before from pg_trigger where tgrelid = 'public.documents'::regclass and not tgisinternal and tgenabled <> 'D' \gset
\i supabase/migrations/20261229000001_v535.sql
-- 5.3.6: إعادة 5.3.5 تكتب نسخ دوالها فوق اللي بعدها؛ نرجّع القاعدة لآخر نسخة عشان الاختبارات اللي بعد هالملف تفحص الكود الحالي
\i supabase/migrations/20261230000001_v536.sql
select pg_temp.chk((select count(*) from pg_trigger where tgrelid = 'public.documents'::regclass and not tgisinternal and tgenabled <> 'D') = :trig_before, 'الترقية رجعت كل المشغلات شغالة مثل قبل');
select pg_temp.chk((select link_note from public.documents where id = :'cn') not like '%INV-SECRET-1%', 'النص القديم اللي يكشف رقم الفاتورة انمسح: ' || (select link_note from public.documents where id = :'cn'));
select pg_temp.chk((select link_issue from public.documents where id = :'wa') not like '%مستأجر سري%', 'سبب الربط القديم باسم المستأجر صار عام');
select pg_temp.chk((select link_note from public.v535_link_backup where document_id = :'cn') like '%INV-SECRET-1%', 'النص الأصلي محفوظ في جدول خاص (ما انحذف)');
select pg_temp.chk((select amount from public.documents where id = :'cn') = 10 and (select linked_id from public.documents where id = :'cn') = :'inv'::uuid, 'التنظيف ما غيّر المبلغ ولا الربط');
set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.chk(pg_temp.errd('select count(*) from public.v535_link_backup') like '42501%', 'جدول النصوص الأصلية مقفول حتى عن المالك');
reset role;

-- ===== 4) الأدوار =====
create temp table vis (who text, n int, docs text);
grant all on vis to authenticated;
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om'); insert into vis select 'owner', count(*), string_agg(kind, ',' order by kind) from public.documents where workspace_id = :'w';
select pg_temp.login(:'ut', 'ut@test.om'); insert into vis select 'utilities', count(*), string_agg(distinct kind, ',') from public.documents where workspace_id = :'w';
select pg_temp.login(:'rc', 'rc@test.om'); insert into vis select 'receipts+invoices', count(*), string_agg(distinct kind, ',') from public.documents where workspace_id = :'w';
select pg_temp.login(:'rn', 'rn@test.om'); insert into vis select 'rentals', count(*), string_agg(distinct kind, ',') from public.documents where workspace_id = :'w';
select pg_temp.login(:'cs', 'cs@test.om'); insert into vis select 'custom', count(*), string_agg(distinct coalesce(category_id::text, 'none'), ',') from public.documents where workspace_id = :'w';
select pg_temp.login(:'sara', 'sara@test.om'); insert into vis select 'other_ws', count(*), '' from public.documents where workspace_id = :'w';
reset role;
select pg_temp.chk((select docs from vis where who = 'utilities') = 'electricity,water', 'موظف الكهرباء والماء يشوف فواتير الخدمات بس');
select pg_temp.chk((select docs from vis where who = 'receipts+invoices') not like '%electricity%' and (select docs from vis where who = 'receipts+invoices') not like '%lease%', 'موظف السندات والفواتير ما يشوف الكهرباء ولا العقود');
select pg_temp.chk((select docs from vis where who = 'rentals') = 'lease', 'موظف الإيجارات يشوف العقود بس');
select pg_temp.chk((select docs from vis where who = 'custom') = :'cat', 'موظف التصنيف الخاص يشوف مستندات تصنيفه بس');
select pg_temp.chk((select n from vis where who = 'other_ws') = 0, 'مستخدم مساحة ثانية ما يشوف شي');
-- عضو محذوف وصلاحية متغيرة: الأثر فوري
set role authenticated; select pg_temp.login(:'gone', 'gone@test.om');
select pg_temp.chk((select count(*) from public.documents where workspace_id = :'w') > 0, 'قبل الحذف: العضو يشوف');
reset role; select pg_temp.login(:'ali', 'ali@test.om'); delete from public.members where workspace_id = :'w' and user_id = :'gone';
set role authenticated; select pg_temp.login(:'gone', 'gone@test.om');
select pg_temp.chk((select count(*) from public.documents where workspace_id = :'w') = 0, 'بعد حذفه من المساحة: ولا مستند');
select pg_temp.chk(pg_temp.errd(format($q$insert into public.documents (workspace_id, kind, amount) values (%L, 'invoice', 1)$q$, :'w')) is not null, 'بعد حذفه: ما يقدر يضيف');
select pg_temp.chk(not exists (select 1 from storage.objects where name like :'w' || '/%'), 'بعد حذفه: ما يشوف الملفات');
reset role; set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
update public.members set perms = '{"services":["rentals"],"upload":false,"edit":false}' where workspace_id = :'w' and user_id = :'chg';
reset role;
set role authenticated; select pg_temp.login(:'chg', 'chg@test.om');
select pg_temp.chk((select string_agg(distinct kind, ',') from public.documents where workspace_id = :'w') = 'lease', 'بعد تقليل الصلاحية: يشوف العقود بس فوراً');
select pg_temp.chk(pg_temp.errd(format($q$update public.documents set note = 'x' where id = %L$q$, :'ls')) is not null
  or (select note from public.documents where id = :'ls') is null, 'وبدون صلاحية تعديل: ما يعدّل');
reset role;

-- ===== 5) التخزين: كل عملية لحالها =====
create temp table st (who text, op text, ok boolean);
grant all on st to authenticated;
create or replace function pg_temp.storage_ops(who text, path text, newpath text) returns void language plpgsql as $$
declare n int; e text;
begin
  -- SELECT / LIST / DOWNLOAD: كلها قراءة على storage.objects (التنزيل في الخادم يمر بسياسة القراءة نفسها)
  insert into st values (who, 'select', exists (select 1 from storage.objects where name = path));
  insert into st values (who, 'list', exists (select 1 from storage.objects where bucket_id = 'docs' and name like split_part(path, '/', 1) || '/%'));
  insert into st values (who, 'download', (select count(*) from storage.objects where bucket_id = 'docs' and name = path) = 1);
  e := pg_temp.errd(format($q$insert into storage.objects (bucket_id, name, owner) values ('docs', %L, auth.uid())$q$, newpath));
  insert into st values (who, 'insert', e is null);
  with x as (update storage.objects set metadata = '{"t":1}' where name = path returning 1) select count(*) into n from x;
  insert into st values (who, 'update', n > 0);
  e := pg_temp.errd(format($q$insert into storage.objects (id, bucket_id, name, owner) select id, bucket_id, name, owner from storage.objects where name = %L
        on conflict (id) do update set metadata = '{"u":1}'$q$, path));
  insert into st values (who, 'upsert', e is null and exists (select 1 from storage.objects where name = path and metadata ->> 'u' = '1'));
  with x as (delete from storage.objects where name = path returning 1) select count(*) into n from x;
  insert into st values (who, 'delete', n > 0);
end $$;
grant execute on function pg_temp.storage_ops(text, text, text) to authenticated;
-- كل دور يجرب على نسخة لحالها من ملف الكهرباء (عشان الحذف ما يأثر على الدور اللي بعده)
set role authenticated;
select pg_temp.login(:'rc', 'rc@test.om'); select pg_temp.storage_ops('receipts', :'w' || '/p05-elec.jpg', :'w' || '/' || :'el' || '.png');
select pg_temp.login(:'sara', 'sara@test.om'); select pg_temp.storage_ops('other_ws', :'w' || '/p05-elec.jpg', :'w' || '/' || :'el' || '.gif');
select pg_temp.login(:'gone', 'gone@test.om'); select pg_temp.storage_ops('removed', :'w' || '/p05-elec.jpg', :'w' || '/' || :'el' || '.bmp');
reset role;
select pg_temp.chk(not exists (select 1 from st where ok), 'موظف خدمة ثانية، مستخدم مساحة ثانية، وعضو محذوف: ولا عملية تخزين على أصل الكهرباء (' ||
  coalesce((select string_agg(who || ':' || op, ',') from st where ok), 'ولا وحدة') || ')');
select pg_temp.chk(exists (select 1 from storage.objects where name = :'w' || '/p05-elec.jpg'), 'الملف باقي بعد محاولاتهم');
delete from st;
set role authenticated;
select pg_temp.login(:'ut', 'ut@test.om'); select pg_temp.storage_ops('utilities', :'w' || '/p05-elec.jpg', :'w' || '/' || :'el' || '.jpeg');
reset role;
select pg_temp.chk((select string_agg(op, ',' order by op) from st where ok) = 'delete,download,insert,list,select,update,upsert',
  'موظف الكهرباء والماء (عنده رفع وحذف): كل عمليات التخزين على أصل فاتورته (' || coalesce((select string_agg(op || '=' || ok, ',' order by op) from st), '') || ')');

-- ===== 6) الدوال الخاصة والصلاحيات =====
set role authenticated; select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.chk(pg_temp.errd(format('select public.actor_name(%L, %L)', :'w', :'ali')) like '42501%', 'actor_name ما يرجع أسماء أعضاء مساحة ثانية (مقفولة)');
select pg_temp.chk(public.storage_doc_unused(:'w' || '/لا-يوجد.jpg') = false, 'storage_doc_unused ما تجاوب عن مسارات مساحة ثانية');
reset role;
select pg_temp.chk(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'كل دالة SECURITY DEFINER فيها search_path ثابت');
select pg_temp.chk(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
  and has_function_privilege('anon', p.oid, 'execute')), 'الزائر بدون حساب (anon) ما ينفذ أي دالة SECURITY DEFINER');
select pg_temp.chk(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), 'كل الجداول عليها RLS');
select pg_temp.chk(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v'
  and not coalesce((select option_value = 'true' from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), false)), 'كل العروض (views) بصلاحية المستخدم نفسه');
-- العروض والمشغلات اللي تستخدم الدوال المقفولة ما تنكسر للمستخدم: النشاط ينسجل باسم صاحبه
set role authenticated; select pg_temp.login(:'ali', 'ali@test.om');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w', 'invoice', 'ACT-1', 'نشاط', '2026-06-01', 1);
select pg_temp.chk((select actor_name from public.activity where workspace_id = :'w' and title = 'نشاط' limit 1) is not null, 'سجل النشاط يكتب اسم العضو (الدالة تشتغل داخل الخادم)');
reset role;

select count(*) > 0 as anyfail from p05_fail \gset
select n as total from p05_n \gset
\echo P05_TOTAL :total
\if :anyfail
  \echo P05_FAILED
  select string_agg(msg, E'\n') as failures from p05_fail \gset
  \echo :failures
  select 1/0;
\else
  \echo P05_PASSED
\endif

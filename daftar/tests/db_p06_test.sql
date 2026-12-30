-- اختبارات P0.6 (نسخة 5.3.6) لقاعدة البيانات. كل حالة تنسجل (ما يوقف عند أول فشل)، والنتيجة النهائية P06_PASSED أو P06_FAILED
-- 1) سجل الاسترجاع في الخادم: البداية، الخطة، الملكية، التتبع، التنظيف، التأكيد، الإنهاء
-- 2) إثبات ملكية ملف الحجر (quarantine_owner_ok)
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
create temp table p06_fail (msg text);
create temp table p06_n (n int);
insert into p06_n values (0);
grant all on p06_fail, p06_n to authenticated;
create or replace function pg_temp.chk(cond boolean, msg text) returns void language plpgsql as $$
begin
  update p06_n set n = n + 1;
  if cond is distinct from true then insert into p06_fail values (msg); raise notice 'FAIL - %', msg;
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
  perform set_config('request.headers', '{}', false);
end $$;
create or replace function pg_temp.hdr(rid text) returns void language plpgsql as $$
begin perform set_config('request.headers', json_build_object('x-restore-id', rid)::text, false); end $$;
grant execute on all functions in schema pg_temp to authenticated;

\set ali '88888888-8888-8888-8888-888888888881'
\set sara '88888888-8888-8888-8888-888888888882'
select gen_random_uuid() as rid, gen_random_uuid() as d1, gen_random_uuid() as d2, gen_random_uuid() as u1, gen_random_uuid() as p1,
       gen_random_uuid() as rid2, gen_random_uuid() as dx \gset

-- ===== 1) سجل الاسترجاع =====
set role authenticated;
select pg_temp.login(:'ali', 'p6a@test.om');
select public.restore_begin(:'rid', 'استرجاع P06', jsonb_build_object('documents', jsonb_build_array(:'d1', :'d2'), 'units', jsonb_build_array(:'u1'), 'properties', jsonb_build_array(:'p1'), 'categories', '[]'::jsonb)) as w \gset
select pg_temp.chk(:'w' is not null and (select status from public.restore_ops where restore_id = :'rid') = 'running', 'restore_begin: عملية جارية ومساحة مؤقتة جديدة');
select pg_temp.chk(public.restore_begin(:'rid', 'استرجاع P06', '{"documents":[],"units":[],"properties":[],"categories":[]}'::jsonb) = :'w', 'restore_begin لنفس المستخدم ونفس الرقم: نفس المساحة (إعادة المحاولة آمنة)');
-- كتابة بدون رقم العملية = ما تنحسب من الاسترجاع (ما تنحذف بالتنظيف)
insert into public.documents (workspace_id, kind, doc_no, amount, currency) values (:'w', 'invoice', 'P06-USER-DOC', 1, 'OMR') returning id as udoc \gset
select pg_temp.hdr(:'rid');
insert into public.properties (id, workspace_id, name) values (:'p1', :'w', 'عقار P06');
insert into public.units (id, workspace_id, property_id, name) values (:'u1', :'w', :'p1', 'وحدة P06');
insert into public.documents (id, workspace_id, kind, doc_no, amount, currency, unit_id) values (:'d1', :'w', 'invoice', 'P06-R1', 5, 'OMR', :'u1');
select pg_temp.chk(pg_temp.errd(format($q$insert into public.documents (id, workspace_id, kind, doc_no, amount, currency) values (%L, %L, 'invoice', 'P06-X', 1, 'OMR')$q$, :'dx', :'w')) like '42501%',
  'سطر برقم العملية بس مو من خطتها = مرفوض (42501)');
select pg_temp.hdr('not-a-uuid');
select pg_temp.chk(pg_temp.errd(format($q$insert into public.documents (id, workspace_id, kind, doc_no, amount, currency) values (%L, %L, 'invoice', 'P06-Y', 1, 'OMR')$q$, :'d2', :'w')) like '22023%',
  'رقم عملية غير صالح في الترويسة = مرفوض (22023)');
select pg_temp.login(:'ali', 'p6a@test.om');
select pg_temp.chk(pg_temp.errd(format($q$select public.restore_begin(%L, 'x', jsonb_build_object('documents', jsonb_build_array(%L)))$q$, :'rid2', :'udoc')) like '23505%',
  'خطة فيها معرّف مستند موجود من قبل = مرفوضة (23505)');
select pg_temp.chk((public.restore_counts(:'rid') -> 'left' ->> 'documents')::int = 1 and (public.restore_counts(:'rid') -> 'left' ->> 'units')::int = 1,
  'restore_counts: يعد بس اللي أنشأته العملية (مستند ووحدة)');
-- مستخدم ثاني
select pg_temp.login(:'sara', 'p6b@test.om');
select pg_temp.chk((select count(*) from public.restore_ops where restore_id = :'rid') = 0, 'مستخدم ثاني ما يشوف عملية غيره');
select pg_temp.chk(pg_temp.errd(format('select public.restore_counts(%L)', :'rid')) like '42501%', 'مستخدم ثاني: restore_counts مرفوض');
select pg_temp.chk(pg_temp.errd(format('select public.restore_cleanup(%L)', :'rid')) like '42501%', 'مستخدم ثاني: restore_cleanup مرفوض');
select pg_temp.chk(pg_temp.errd(format('select public.restore_mark_verified(%L)', :'rid')) like '42501%', 'مستخدم ثاني: restore_mark_verified مرفوض');
select pg_temp.chk(pg_temp.errd(format($q$select public.restore_begin(%L, 'x', '{}'::jsonb)$q$, :'rid')) like '42501%', 'مستخدم ثاني: restore_begin بنفس الرقم مرفوض');
select pg_temp.chk(pg_temp.errd('select * from public.restore_items') like '42501%', 'جدول عناصر الاسترجاع مقفول عن المستخدمين');
-- التنظيف: يحذف بس اللي أنشأته العملية، ويخلي مستند المستخدم
select pg_temp.login(:'ali', 'p6a@test.om');
select public.restore_cleanup(:'rid') as cl \gset
select pg_temp.chk((select count(*) from public.documents where id = :'d1') = 0 and (select count(*) from public.units where id = :'u1') = 0 and (select count(*) from public.properties where id = :'p1') = 0,
  'restore_cleanup: حذف مستند العملية ووحدتها وعقارها');
select pg_temp.chk((select count(*) from public.documents where id = :'udoc') = 1, 'restore_cleanup: مستند المستخدم (بدون رقم العملية) باقي');
select pg_temp.chk((select status from public.restore_ops where restore_id = :'rid') = 'discarding', 'بعد التنظيف: الحالة discarding');
select pg_temp.chk(pg_temp.errd(format('select public.restore_mark_verified(%L)', :'rid')) like '55000%', 'عملية انلغت ما تتأكد بعدين (55000)');
-- عملية ثانية تتأكد: التنظيف بعدها ممنوع
select gen_random_uuid() as rid3, gen_random_uuid() as d3 \gset
select public.restore_begin(:'rid3', 'استرجاع P06 ب', jsonb_build_object('documents', jsonb_build_array(:'d3'))) as w3 \gset
select pg_temp.hdr(:'rid3');
insert into public.documents (id, workspace_id, kind, doc_no, amount, currency) values (:'d3', :'w3', 'invoice', 'P06-R3', 7, 'OMR');
select pg_temp.login(:'ali', 'p6a@test.om');
select pg_temp.chk(public.restore_mark_verified(:'rid3') is not null and public.restore_mark_verified(:'rid3') is not null, 'restore_mark_verified: ينجح ويتكرر بأمان');
select pg_temp.chk(pg_temp.errd(format('select public.restore_cleanup(%L)', :'rid3')) like '55000%', 'بعد التأكيد: التنظيف ممنوع (55000)');
select pg_temp.chk((select count(*) from public.documents where id = :'d3') = 1, 'بعد التأكيد: البيانات باقية');
select public.restore_finish(:'rid3', 'نسخة مسترجعة P06') as fin \gset
select pg_temp.chk((select status from public.restore_ops where restore_id = :'rid3') = 'finished' and (select name from public.workspaces where id = :'w3') = 'نسخة مسترجعة P06',
  'restore_finish: الحالة finished والمساحة باسمها النهائي');
select pg_temp.chk(pg_temp.errd(format('select public.restore_name_discarded(%L, %L)', :'rid3', 'x')) like '42501%', 'تسمية «ملغاة» ممنوعة لعملية خلصت');

-- ===== 2) إثبات ملكية ملف الحجر =====
select gen_random_uuid() as qd, gen_random_uuid() as qd2 \gset
reset role;
insert into storage.objects (bucket_id, name, owner) values ('docs', :'w3' || '/' || :'qd' || '.jpg', :'ali');
insert into storage.objects (bucket_id, name, owner) values ('docs', :'w3' || '/' || :'qd2' || '.jpg', :'sara');
insert into public.members (workspace_id, user_id, role, email) values (:'w3', :'sara', 'editor', 'p6b@test.om') on conflict do nothing;
set role authenticated;
select pg_temp.login(:'ali', 'p6a@test.om');
select pg_temp.chk(public.quarantine_owner_ok(:'w3', :'qd') = true, 'الحجر: صاحب الأصل المرفوع في نفس المساحة يثبت ملكيته');
select pg_temp.chk(public.quarantine_owner_ok(:'w3', :'qd2') = false, 'الحجر: أصل رفعه مستخدم ثاني = ما يثبت');
select pg_temp.chk(public.quarantine_owner_ok(:'w3', gen_random_uuid()) = false, 'الحجر: ما فيه أصل في التخزين = ما يثبت');
select pg_temp.chk(public.quarantine_owner_ok(:'w', :'qd') = false, 'الحجر: نفس المعرّف في مساحة ثانية = ما يثبت');
select pg_temp.login(:'sara', 'p6b@test.om');
select pg_temp.chk(public.quarantine_owner_ok(:'w3', :'qd') = false, 'الحجر: عضو ثاني ما يقدر يدّعي أصل المالك');
reset role;
select pg_temp.chk(not has_function_privilege('anon', 'public.quarantine_owner_ok(uuid, uuid)', 'execute'), 'الحجر: الدالة مقفولة عن الزائر (anon)');

select count(*) > 0 as anyfail from p06_fail \gset
select n as total from p06_n \gset
\echo P06_TOTAL :total
\if :anyfail
  \echo P06_FAILED
  select string_agg(msg, E'\n') as failures from p06_fail \gset
  \echo :failures
  select 1/0;
\else
  \echo P06_PASSED
\endif

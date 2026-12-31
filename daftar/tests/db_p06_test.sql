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
-- 5.3.6 (مراجعة مستقلة): معرّف مو UUID (مثل «%») في الخطة = مرفوض، ما ينحفظ كملكية تطابق ملفات غيرها
select pg_temp.chk(pg_temp.errd(format($q$select public.restore_begin(gen_random_uuid(), 'x', '{"documents":["%%"],"units":[],"properties":[],"categories":[]}'::jsonb)$q$)) like '22023%',
  'خطة فيها معرّف «%» (مو UUID) = مرفوضة (22023)');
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

-- ===== 3) الإيجار: عقود متعاقبة ورقم العقد في السند (P0.6-09) =====
set role authenticated;
select pg_temp.login(:'ali', 'p6a@test.om');
select public.create_workspace('إيجار P06') as wr \gset
insert into public.properties (workspace_id, name) values (:'wr', 'عمارة P06') returning id as rp \gset
insert into public.units (workspace_id, property_id, name) values (:'wr', :'rp', 'R-U1') returning id as ru1 \gset
insert into public.units (workspace_id, property_id, name) values (:'wr', :'rp', 'R-U2') returning id as ru2 \gset
-- عقد قديم يناير–يونيو 100 انلغى أول أبريل، وعقد جديد لنفس الوحدة من أبريل 120
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'wr', 'lease', 'OLD-1', 'مستأجر قديم', '2026-01-01', '2026-06-30', 100, :'ru1', 'OMR', true) returning id as l1 \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, cancel_date, unit_id, linked_id) values (:'wr', 'lease_cancel', 'OLD-1', 'مستأجر قديم', '2026-04-01', :'ru1', :'l1');
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'wr', 'lease', 'NEW-2', 'مستأجر جديد', '2026-04-01', '2026-12-31', 120, :'ru1', 'OMR', true) returning id as l2 \gset
-- متأخرات تحمل رقم العقد القديم بتاريخ داخل العقد الجديد، والمستخدم اختار الوحدة
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, tenant, paid_amount, doc_date, currency, currency_confirmed)
  values (:'wr', 'receipt', 'rent', 'RA-1', 'OLD-1', 'مستأجر قديم', 100, '2026-05-10', 'OMR', true) returning id as ra1 \gset
update public.documents set unit_id = :'ru1', link_manual = true where id = :'ra1';
select pg_temp.chk((select linked_id from public.documents where id = :'ra1') = :'l1'::uuid, 'متأخرات برقم العقد القديم (الوحدة مختارة): تنربط بالعقد القديم، مو الجديد');
select pg_temp.chk((select coalesce(sum(paid_amount), 0) from public.rent_schedule where lease_id = :'l2') = 0, 'العقد الجديد ما انخصم منه شي من متأخرات القديم');
-- رقم عقد ما يطابق أي عقد، والوحدة معروفة: مراجعة، ما ينربط بالتاريخ بصمت
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed, unit_id)
  values (:'wr', 'receipt', 'rent', 'RA-2', 'ZZ-9', 120, '2026-05-10', 'OMR', true, :'ru1') returning id as ra2 \gset
select pg_temp.chk((select linked_id is null and link_issue like 'رقم العقد في السند%' from public.documents where id = :'ra2'), 'رقم عقد غير موجود: ما ينربط بعقد الوحدة الحالي، يطلب مراجعة');
-- رقم عقد مكرر في نفس المساحة: مرفوض أصلاً، فما يصير عندنا عقدين بنفس الرقم يحتار بينهم السند
select pg_temp.errd(format($q$insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed) values (%L, 'lease', 'NEW-2', 'ب', '2026-01-01', '2026-12-31', 60, %L, 'OMR', true)$q$, :'wr', :'ru2')) as dupl \gset
select pg_temp.chk(:'dupl' is not null and (select count(*) from public.documents where workspace_id = :'wr' and kind = 'lease' and contract_no = 'NEW-2') = 1, 'عقد ثاني بنفس الرقم مرفوض: ' || left(coalesce(:'dupl', 'انقبل!'), 50));
-- عملة مختلفة
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
  values (:'wr', 'receipt', 'rent', 'RA-4', 'NEW-2', 120, '2026-04-05', 'USD', true) returning id as ra4 \gset
select pg_temp.chk((select linked_id is null and link_issue like 'عملة السند%' from public.documents where id = :'ra4'), 'عملة السند تختلف عن عملة العقد: ما ينحسب');
-- دفعة جزئية ثم دفعة تغطي عدة شهور (العقد الجديد 120 شهرياً)
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
  values (:'wr', 'receipt', 'rent', 'RB-1', 'NEW-2', 60, '2026-04-05', 'OMR', true) returning id as rb1 \gset
select pg_temp.chk((select paid_amount from public.rent_schedule where lease_id = :'l2' and installment = 1) = 60 and (select linked_id from public.documents where id = :'rb1') = :'l2'::uuid, 'دفعة جزئية 60: أبريل = 60');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
  values (:'wr', 'receipt', 'rent', 'RB-2', 'NEW-2', 240, '2026-05-05', 'OMR', true) returning id as rb2 \gset
select pg_temp.chk((select array_agg(paid_amount::numeric order by installment) from public.rent_schedule where lease_id = :'l2' and installment <= 4) = array[120, 120, 60, 0]::numeric[],
  'دفعة 240 بعد 60: أبريل 120، مايو 120، يونيو 60، يوليو 0');
-- تعديل قيمة سند ثم حذفه
update public.documents set paid_amount = 30 where id = :'rb1';
select pg_temp.chk((select sum(paid_amount) from public.rent_schedule where lease_id = :'l2') = 270, 'تعديل السند من 60 إلى 30: الموزع 270');
delete from public.documents where id = :'rb1';
select pg_temp.chk((select sum(paid_amount) from public.rent_schedule where lease_id = :'l2') = 240, 'حذف السند: الموزع 240');
-- دفع زائد: عقد شهرين × 100، دفعة 500 ← الموزع ما يتعدى 200
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'wr', 'lease', 'SHORT-3', 'قصير', '2026-01-01', '2026-02-28', 100, :'ru2', 'OMR', true) returning id as l3 \gset
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
  values (:'wr', 'receipt', 'rent', 'RC-1', 'SHORT-3', 500, '2026-01-10', 'OMR', true) returning id as rc1 \gset
select pg_temp.chk((select sum(paid_amount) from public.rent_schedule where lease_id = :'l3') = 200, 'دفع زائد 500 على عقد 200: الموزع 200 بس (ما فيه توزيع زائد)');
-- سند مكرر (نفس الرقم والمبلغ): ما ينحسب مرتين بصمت
select pg_temp.errd(format($q$insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed) values (%L, 'receipt', 'rent', 'RC-1', 'SHORT-3', 500, '2026-01-10', 'OMR', true)$q$, :'wr')) as duperr \gset
select pg_temp.chk(:'duperr' like '23505%' or (select count(*) from public.documents where workspace_id = :'wr' and doc_no = 'RC-1') = 1, 'سند مكرر بنفس الرقم: مرفوض (' || left(coalesce(:'duperr', 'مقبول'), 40) || ')');
-- تغيير الوحدة: سند NEW-2 انتقل لوحدة ثانية ما فيها هالعقد ← ينفك ويطلب مراجعة
update public.documents set unit_id = :'ru2', link_manual = true where id = :'rb2';
select pg_temp.chk((select linked_id is null and link_issue is not null from public.documents where id = :'rb2'), 'تغيير الوحدة لوحدة ما فيها العقد المكتوب في السند: ينفك ويطلب مراجعة');
-- تغيير العقد يدوياً: المستخدم يختار العقد القديم بنفسه للسند RA-2 (رقمه غلط في السند) ← نحترم اختياره
update public.documents set linked_id = :'l1', link_manual = true, unit_id = :'ru1' where id = :'ra2';
select pg_temp.chk((select linked_id from public.documents where id = :'ra2') = :'l1'::uuid, 'تغيير العقد يدوياً: اختيار المستخدم يبقى');
-- عقدين متداخلين لنفس الوحدة وسند بدون رقم: مراجعة
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'wr', 'lease', 'OVL-A', 'ج', '2027-01-01', '2027-06-30', 80, :'ru2', 'OMR', true), (:'wr', 'lease', 'OVL-B', 'د', '2027-03-01', '2027-12-31', 90, :'ru2', 'OMR', true);
insert into public.documents (workspace_id, kind, service, doc_no, paid_amount, doc_date, currency, currency_confirmed, unit_id)
  values (:'wr', 'receipt', 'rent', 'RD-1', 80, '2027-04-05', 'OMR', true, :'ru2') returning id as rd1 \gset
select pg_temp.chk((select linked_id is null and link_issue is not null from public.documents where id = :'rd1'), 'عقدين متداخلين وسند بدون رقم عقد: ما نختار، مراجعة');
-- 5.3.6 (مراجعة مستقلة): اختيار المستخدم اليدوي ما ينمسح بأي تعديل لاحق (مبلغ، مراجعة، أو تعديل العقد نفسه)
update public.documents set paid_amount = 110, reviewed = true where id = :'ra2';
select pg_temp.chk((select linked_id from public.documents where id = :'ra2') = :'l1'::uuid, 'تعديل لاحق للسند (المبلغ والمراجعة) بعد اختيار العقد يدوياً: الاختيار يبقى');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed, unit_id, link_manual)
  values (:'wr', 'receipt', 'rent', 'RE-1', 'NEW-2', 100, '2026-02-10', 'OMR', true, :'ru2', true) returning id as re1 \gset
select pg_temp.chk((select linked_id from public.documents where id = :'re1') = :'l3'::uuid, 'تصحيح الوحدة يدوياً (رقم العقد انقرا غلط): ينربط بعقد الوحدة المختارة');
update public.documents set reviewed = true, note = 'تعديل' where id = :'re1';
select pg_temp.chk((select linked_id from public.documents where id = :'re1') = :'l3'::uuid, 'تعديل لاحق بعد تصحيح الوحدة يدوياً: الربط بعقد الوحدة يبقى');
update public.documents set tenant = 'قصير (اسم معدل)' where id = :'l3';
select pg_temp.chk((select linked_id from public.documents where id = :'re1') = :'l3'::uuid, 'تعديل العقد المربوط: السند المصحح يدوياً يبقى مربوط');
reset role;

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

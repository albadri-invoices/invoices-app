-- اختبارات P0.4: حدود الصلاحيات الفعلية، الإيجار، تحقق العملة، صلاحيات التنفيذ
-- كل فحص يسجّل نتيجته ويكمل (عشان نشوف كل حالات الفشل مرة وحدة)، وفي النهاية يفشل الملف لو فيه أي فشل
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;

create temp table p04_fail (msg text);
grant all on p04_fail to authenticated;
create or replace function pg_temp.chk(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then
    insert into p04_fail values (msg);
    raise notice 'FAIL - %', msg;
  else
    raise notice 'ok - %', msg;
  end if;
end $$;
-- يرجع: الكود | الرسالة | التفاصيل (DETAIL) | الملاحظة (HINT)
create or replace function pg_temp.errd(q text) returns text language plpgsql as $$
declare s text; m text; d text; h text;
begin
  execute q;
  return null;
exception when others then
  get stacked diagnostics s = returned_sqlstate, m = message_text, d = pg_exception_detail, h = pg_exception_hint;
  return s || ' | ' || m || ' | ' || coalesce(d, '') || ' | ' || coalesce(h, '');
end $$;
create or replace function pg_temp.login(uid uuid, email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, false);
  perform set_config('request.jwt.claim.sub', uid::text, false);
end $$;
-- لقطة كاملة لمستند (كل الأعمدة) كـ jsonb، بدون الأعمدة المسموح لها تتغير داخلياً
create or replace function pg_temp.snap(p_id uuid, allowed text[]) returns jsonb language sql as $$
  select to_jsonb(d) - allowed from public.documents d where d.id = p_id
$$;
grant execute on all functions in schema pg_temp to authenticated;

\set ali '11111111-1111-1111-1111-111111111111'
\set sara '22222222-2222-2222-2222-222222222222'
\set rina '44444444-4444-4444-4444-444444444444'
\set suha '55555555-5555-5555-5555-555555555555'
\set nada '66666666-6666-6666-6666-666666666666'
-- الآثار الداخلية المسموحة على مستند محجوب لما موظف يعدّل مستند ظاهر مرتبط فيه (إعادة حساب فقط)
\set allowed '{updated_at,linked_id,link_note,link_issue,unit_id,property_id,review_reasons,direction,needs_review}'

-- ===== تجهيز: مساحة علي، عقار ووحدة، ومستندات «محجوبة» عن الموظفين =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select public.create_workspace('مساحة P0.4') as w \gset
insert into public.properties (workspace_id, name) values (:'w', 'عمارة الاختبار') returning id as pr \gset
insert into public.units (workspace_id, property_id, name, elec_account, water_account) values (:'w', :'pr', 'U-1', 'E-100', 'W-200') returning id as u1 \gset
insert into public.units (workspace_id, property_id, name) values (:'w', :'pr', 'U-2') returning id as u2 \gset
-- عقد (خدمة الإيجارات)
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w', 'lease', 'HL-1', 'مستأجر سري', '2026-01-01', '2026-12-31', 77, :'u1') returning id as lease1 \gset
-- فاتورة كهرباء وماء (خدمة الكهرباء والماء)
insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount, party, image_path, img_hash)
  values (:'w', 'electricity', 'EB-9', 'E-100', '2026-02-01', 33.333, 'شركة الكهرباء السرية', :'w' || '/hidden-elec.jpg', 'p04-hash-secret') returning id as bill1 \gset
insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount, party)
  values (:'w', 'water', 'WB-4', 'W-200', '2026-02-01', 12.125, 'شركة الماء السرية') returning id as water1 \gset
-- فاتورة مشتريات (خدمة الفواتير)
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency)
  values (:'w', 'invoice', 'SINV-1', 'مورد سري', '2026-02-05', 444.444, 'OMR') returning id as inv1 \gset
-- سندات إيجار للعقد (خدمة السندات) + سند محتمل التكرار
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date)
  values (:'w', 'receipt', 'rent', 'HL-1', 'مستأجر سري', 77, '2026-01-05') returning id as hr1 \gset
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date)
  values (:'w', 'receipt', 'rent', 'HL-1', 'مستأجر سري', 77, '2026-01-05') returning id as hr2 \gset
reset role;
-- الموظفين (يضيفهم المالك من الدعوات؛ هنا مباشرة)
insert into public.members (workspace_id, user_id, role, email, perms) values
  (:'w', :'rina', 'editor', 'rina@test.om', '{"services":["rentals"],"upload":true,"edit":true,"delete":false}'),
  (:'w', :'suha', 'editor', 'suha@test.om', '{"services":["receipts"],"upload":true,"edit":true,"delete":true}'),
  (:'w', :'nada', 'editor', 'nada@test.om', '{"services":["receipts"],"upload":true,"edit":true,"delete":false}');
insert into storage.objects (bucket_id, name, owner) values ('docs', :'w' || '/hidden-elec.jpg', :'ali');

-- قيم سرية ما لازم تطلع للموظف في أي نص مخزن أو رسالة
create temp table secrets (s text);
insert into secrets values ('مستأجر سري'), ('شركة الكهرباء السرية'), ('شركة الماء السرية'), ('مورد سري'), ('SINV-1'), ('EB-9'), ('WB-4'),
  ('33.333'), ('12.125'), ('444.444'), (:'lease1'), (:'bill1'), (:'water1'), (:'inv1');
grant select on secrets to authenticated;
create or replace function pg_temp.leaks(t text) returns text language sql as $$
  select string_agg(s, ', ') from secrets where position(s in coalesce(t, '')) > 0
$$;
-- كل النصوص المشتقة في مستند (ما كتبها المستخدم): الربط وأسباب المراجعة
create or replace function pg_temp.derived(p_id uuid) returns text language sql security definer as $$
  select concat_ws(' | ', d.link_note, d.link_issue, array_to_string(d.review_reasons, ' ; ')) from public.documents d where d.id = p_id
$$;

-- ===== 1) موظفة السندات (سهى): سندات ظاهرة لها، مرتبطة بمستندات محجوبة =====
set role authenticated;
select pg_temp.login(:'suha', 'suha@test.om');
select pg_temp.chk((select count(*) from public.documents where id in (:'lease1', :'bill1', :'water1', :'inv1')) = 0, 'سهى ما تشوف العقد ولا الفواتير');
-- سند إيجار لعقد محجوب
insert into public.documents (workspace_id, kind, service, contract_no, paid_amount, doc_date) values (:'w', 'receipt', 'rent', 'HL-1', 70, '2026-02-05') returning id as sr1 \gset
-- سند كهرباء وماء لفواتير محجوبة (رقم الفاتورة والحساب)
insert into public.documents (workspace_id, kind, ref_no, account_no, paid_amount, doc_date) values (:'w', 'receipt', 'EB-9', 'E-100', 30, '2026-02-10') returning id as sr2 \gset
insert into public.documents (workspace_id, kind, account_no, paid_amount, doc_date) values (:'w', 'receipt', 'W-200', 12, '2026-02-11') returning id as sr3 \gset
-- سند دفع لفاتورة مشتريات محجوبة
insert into public.documents (workspace_id, kind, service, ref_no, paid_amount, doc_date, currency) values (:'w', 'receipt', 'other', 'SINV-1', 100, '2026-02-12', 'OMR') returning id as sr4 \gset
-- سند إيجار بالاسم بس (بدون رقم عقد): يدور على العقد بالاسم
insert into public.documents (workspace_id, kind, service, tenant, paid_amount, doc_date) values (:'w', 'receipt', 'rent', 'مستأجر سري', 70, '2026-03-05') returning id as sr5 \gset
select string_agg(concat_ws(' | ', link_note, link_issue, array_to_string(review_reasons, ' ; ')), ' || ') as sdt from public.documents where id in (:'sr1', :'sr2', :'sr3', :'sr4', :'sr5') \gset
select pg_temp.chk(pg_temp.leaks(:'sdt') is null,
  'سندات سهى: الربط وأسباب المراجعة ما تكشف مورد ولا مستأجر ولا مبلغ ولا رقم ولا معرّف المستند المحجوب (وجد: ' || coalesce(pg_temp.leaks(:'sdt'), '-') || ')');
-- السجل يكون محسوب بنفس الطريقة مهما كان اللي حفظه: الربط الداخلي يصير (للتقارير) بس بدون نصوص مكشوفة
reset role;
select pg_temp.chk((select linked_id from public.documents where id = :'sr1') = :'lease1'::uuid and (select linked_id from public.documents where id = :'sr2') = :'bill1'::uuid
  and (select linked_id from public.documents where id = :'sr3') = :'water1'::uuid,
  'الربط الداخلي (للتقارير) يصير مثل ما يصير لو المالك حفظه: سند الإيجار بعقده، وسند الكهرباء والماء بفواتيرهم');
select pg_temp.chk((select linked_id from public.documents where id = :'sr4') = :'inv1'::uuid, 'سند فاتورة المشتريات ينربط بالفاتورة داخلياً مثل ما يصير للمالك');
set role authenticated;
select pg_temp.login(:'suha', 'suha@test.om');
-- سجل النشاط: ما يظهر لها شي عن المستندات المحجوبة
select pg_temp.chk(pg_temp.leaks((select string_agg(concat_ws(' ', title, amount::text, ref::text), ' | ') from public.activity where workspace_id = :'w')) is null,
  'سجل النشاط اللي تشوفه سهى ما فيه مستندات محجوبة');
-- مفاتيح التكرار: ما تقرأ مفاتيح المستندات المحجوبة
select pg_temp.chk((select count(*) from public.doc_keys k where k.workspace_id = :'w' and not exists (select 1 from public.documents d where d.id = k.document_id)) = 0,
  'مفاتيح التكرار: كل مفتاح تشوفه سهى لمستند هي تشوفه');
-- رفض تكرار بسبب مستند محجوب: رسالة عامة، بدون معرّف في DETAIL
select coalesce(pg_temp.errd(format($q$insert into public.documents (workspace_id, kind, paid_amount, img_hash) values (%L, 'receipt', 5, 'p04-hash-secret')$q$, :'w')), '') as e1 \gset
select pg_temp.chk(:'e1' like 'PT409%' and pg_temp.leaks(:'e1') is null and split_part(:'e1', ' | ', 3) = '',
  'نفس صورة مستند محجوب: PT409 برسالة عامة، بدون معرّف في DETAIL (' || :'e1' || ')');
-- الربط اليدوي بمستند محجوب (لو عرف المعرّف): مرفوض بنفس رسالة «غير موجود»
select coalesce(pg_temp.errd(format($q$update public.documents set linked_id = %L, link_manual = true where id = %L$q$, :'bill1', :'sr3')), '') as e2 \gset
select coalesce(pg_temp.errd(format($q$update public.documents set linked_id = %L, link_manual = true where id = %L$q$, gen_random_uuid(), :'sr3')), '') as e3 \gset
select pg_temp.chk(:'e2' <> '' and split_part(:'e2', ' | ', 2) = split_part(:'e3', ' | ', 2),
  'الربط اليدوي بمستند محجوب ينرفض بنفس رسالة المستند غير الموجود (' || coalesce(nullif(:'e2', ''), 'انقبل!') || ')');

-- ===== 2) موظفة الإيجارات (رينا) تعدّل عقد له سندات محجوبة عنها =====
reset role;
select pg_temp.snap(:'hr1', :'allowed') as s_hr1, pg_temp.snap(:'hr2', :'allowed') as s_hr2, pg_temp.snap(:'sr1', :'allowed') as s_sr1,
  pg_temp.snap(:'bill1', '{}') as s_bill1, pg_temp.snap(:'inv1', '{}') as s_inv1 \gset
select array_to_string(review_reasons, '|') as rr_hr2 from public.documents where id = :'hr2' \gset
set role authenticated;
select pg_temp.login(:'rina', 'rina@test.om');
select pg_temp.chk((select count(*) from public.documents where id in (:'hr1', :'hr2', :'sr1')) = 0 and exists (select 1 from public.documents where id = :'lease1'),
  'رينا تشوف العقد وما تشوف سنداته');
-- تغيير الرقم والوحدة والتاريخ والعملة، ثم إلغاء
update public.documents set doc_no = 'HL-1', contract_no = 'HL-1', start_date = '2026-01-01', unit_id = :'u2' where id = :'lease1';
update public.documents set unit_id = :'u1', currency = 'OMR' where id = :'lease1';
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w', 'lease_cancel', 'HL-1', '2026-11-01') returning id as lc1 \gset
reset role;
select pg_temp.chk(pg_temp.snap(:'hr1', :'allowed') = :'s_hr1'::jsonb, 'سند محجوب (1): ما تغيّر فيه شي غير إعادة الحساب المسموحة (' ||
  coalesce((select string_agg(k, ',') from jsonb_object_keys(:'s_hr1'::jsonb) k where (:'s_hr1'::jsonb -> k) is distinct from (pg_temp.snap(:'hr1', :'allowed') -> k)), '') || ')');
select pg_temp.chk(pg_temp.snap(:'hr2', :'allowed') = :'s_hr2'::jsonb, 'سند محجوب (2): ما تغيّر فيه شي غير إعادة الحساب المسموحة (' ||
  coalesce((select string_agg(k, ',') from jsonb_object_keys(:'s_hr2'::jsonb) k where (:'s_hr2'::jsonb -> k) is distinct from (pg_temp.snap(:'hr2', :'allowed') -> k)), '') || ')');
select pg_temp.chk(pg_temp.snap(:'sr1', :'allowed') = :'s_sr1'::jsonb, 'سند سهى: ما تغيّر فيه شي غير إعادة الحساب المسموحة');
select pg_temp.chk((select array_to_string(review_reasons, '|') from public.documents where id = :'hr2') = :'rr_hr2' and :'rr_hr2' like '%قد يكون مكرر%',
  'تنبيه «قد يكون مكرر» على السند المحجوب باقي بعد تعديل رينا');
select pg_temp.chk((select updated_by from public.documents where id = :'hr1') is distinct from :'rina'::uuid
  and (select updated_by from public.documents where id = :'hr2') is distinct from :'rina'::uuid,
  'السندات المحجوبة ما تنسجل باسم رينا (هي ما عدّلتها)');
select pg_temp.chk(not exists (select 1 from public.activity a where a.actor = :'rina' and a.ref in (:'hr1', :'hr2', :'sr1')),
  'سجل النشاط ما يقول إن رينا عدّلت سندات ما تشوفها');
set role authenticated;
select pg_temp.login(:'rina', 'rina@test.om');
select pg_temp.chk(pg_temp.leaks((select concat_ws(' | ', link_note, link_issue, array_to_string(review_reasons, ';')) from public.documents where id = :'lc1')) is null,
  'إلغاء العقد اللي كتبته رينا ما يكشف شي من السندات');

-- ===== 3) سهى تعيد معالجة سندها المرتبط بفاتورة كهرباء محجوبة (رقم، حساب، تاريخ، عملة، تصنيف) =====
select pg_temp.login(:'suha', 'suha@test.om');
update public.documents set ref_no = 'EB-9', account_no = 'E-100', doc_date = '2026-02-15', paid_amount = 31 where id = :'sr2';
update public.documents set currency = 'OMR' where id = :'sr2';
update public.documents set note = 'تعديل' where id = :'sr2';
reset role;
select pg_temp.chk(pg_temp.snap(:'bill1', '{}') - '{img_hash}'::text[] = :'s_bill1'::jsonb - '{img_hash}'::text[],
  'فاتورة الكهرباء المحجوبة ما تغيّر فيها ولا حقل لما سهى عدّلت سندها');
select pg_temp.chk(pg_temp.snap(:'inv1', '{}') = :'s_inv1'::jsonb, 'فاتورة المشتريات المحجوبة ما تغيّرت');
select pg_temp.chk(pg_temp.leaks(pg_temp.derived(:'sr2')) is null, 'نص ربط السند بعد التعديل ما يكشف الفاتورة المحجوبة (' || coalesce(pg_temp.derived(:'sr2'), '') || ')');
-- المالك يعدّل الفاتورة: السند الظاهر لسهى ينعاد حسابه، ونصه يبقى بدون كشف
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
update public.documents set amount = 34.555, doc_no = 'EB-9' where id = :'bill1';
update public.documents set monthly_rent = 78, tenant = 'مستأجر سري' where id = :'lease1';
reset role;
select pg_temp.chk(pg_temp.leaks(pg_temp.derived(:'sr2')) is null and position('34.555' in coalesce(pg_temp.derived(:'sr2'), '')) = 0,
  'بعد تعديل المالك للفاتورة: نص سند سهى ما يكشف المبلغ الجديد ولا المورد');
select pg_temp.chk(pg_temp.leaks(pg_temp.derived(:'sr1')) is null and pg_temp.leaks(pg_temp.derived(:'sr5')) is null,
  'بعد تعديل المالك للعقد: سندات الإيجار الظاهرة لسهى ما تكشف المستأجر');
-- التصنيف: المالك ينقل سند سهى لخدمة خاصة، فيختفي عنها، وسندها ما يتأثر بالخصوصية
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.categories (workspace_id, name) values (:'w', 'صيانة P04') returning id as cat1 \gset
update public.documents set category_id = :'cat1' where id = :'sr3';
select pg_temp.login(:'suha', 'suha@test.om');
select pg_temp.chk(not exists (select 1 from public.documents where id = :'sr3'), 'بعد نقل السند لخدمة ما عندها صلاحية: سهى ما تشوفه');

-- ===== 4) نفس العملية بمستخدمين مختلفين = نفس النتيجة (الحساب ما يعتمد على مين حفظ) =====
select pg_temp.login(:'nada', 'nada@test.om');
insert into public.documents (workspace_id, kind, service, contract_no, paid_amount, doc_date) values (:'w', 'receipt', 'rent', 'HL-1', 70, '2026-04-05') returning id as nr1 \gset
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.documents (workspace_id, kind, service, contract_no, paid_amount, doc_date) values (:'w', 'receipt', 'rent', 'HL-1', 70, '2026-04-06') returning id as ar1 \gset
reset role;
select pg_temp.chk((select linked_id from public.documents where id = :'nr1') is not distinct from (select linked_id from public.documents where id = :'ar1'),
  'سند حفظته موظفة وسند حفظه المالك: نفس الربط الداخلي');

-- ===== 5) الملفات الأصلية (Storage) بحسب صلاحية رؤية المستند =====
set role authenticated;
select pg_temp.login(:'suha', 'suha@test.om');
select pg_temp.chk(not exists (select 1 from storage.objects where name = :'w' || '/hidden-elec.jpg'), 'سهى ما تشوف (ولا تنزّل) أصل فاتورة محجوبة');
select coalesce(pg_temp.errd(format($q$insert into storage.objects (bucket_id, name, owner) values ('docs', %L, %L)$q$, :'w' || '/' || :'bill1' || '.jpg', :'suha')), '') as e4 \gset
select pg_temp.chk(:'e4' like '42501%', 'سهى ما ترفع ملف باسم مستند محجوب (' || coalesce(nullif(:'e4', ''), 'انقبل!') || ')');
with x as (update storage.objects set metadata = '{"x":1}' where name = :'w' || '/hidden-elec.jpg' returning 1) select count(*) as upd from x \gset
select pg_temp.chk(:'upd'::int = 0, 'سهى ما تستبدل أصل فاتورة محجوبة');
with x as (delete from storage.objects where name = :'w' || '/hidden-elec.jpg' returning 1) select count(*) as del from x \gset
select pg_temp.chk(:'del'::int = 0, 'سهى ما تحذف أصل فاتورة محجوبة');
-- الرفع قبل إنشاء السجل (مسار مستند جديد): مسموح، وتشوف ملفها
select gen_random_uuid() as newid \gset
insert into storage.objects (bucket_id, name, owner) values ('docs', :'w' || '/' || :'newid' || '.jpg', :'suha');
select pg_temp.chk(exists (select 1 from storage.objects where name = :'w' || '/' || :'newid' || '.jpg'), 'الرفع قبل السجل: سهى تشوف ملفها الجديد');
select pg_temp.login(:'rina', 'rina@test.om');
select pg_temp.chk(not exists (select 1 from storage.objects where name = :'w' || '/' || :'newid' || '.jpg'), 'رينا (خدمة ثانية) ما تشوف ملف سهى اللي ما له سجل');
select pg_temp.login(:'suha', 'suha@test.om');
insert into public.documents (id, workspace_id, kind, paid_amount, doc_date, image_path) values (:'newid', :'w', 'receipt', 9, '2026-05-01', :'w' || '/' || :'newid' || '.jpg');
select pg_temp.chk(exists (select 1 from storage.objects where name = :'w' || '/' || :'newid' || '.jpg'), 'بعد السجل: سهى تشوف أصل سندها');
with x as (update storage.objects set metadata = '{"v":2}' where name = :'w' || '/' || :'newid' || '.jpg' returning 1) select count(*) as upd2 from x \gset
select pg_temp.chk(:'upd2'::int = 1, 'سهى تستبدل أصل سندها (upsert)');
select pg_temp.login(:'rina', 'rina@test.om');
select pg_temp.chk(not exists (select 1 from storage.objects where name = :'w' || '/' || :'newid' || '.jpg'), 'رينا ما تشوف أصل سند محجوب عنها');
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.chk((select count(*) from storage.objects where name like :'w' || '/%') = 2, 'المالك يشوف كل الأصول');
-- سحب العضوية: ما تشوف ولا ترفع
reset role;
delete from public.members where workspace_id = :'w' and user_id = :'nada';
set role authenticated;
select pg_temp.login(:'nada', 'nada@test.om');
select pg_temp.chk((select count(*) from storage.objects) = 0 and (select count(*) from public.documents where workspace_id = :'w') = 0, 'بعد سحب العضوية: ندى ما تشوف أصول ولا مستندات');
select pg_temp.chk(pg_temp.errd(format($q$insert into storage.objects (bucket_id, name, owner) values ('docs', %L, %L)$q$, :'w' || '/' || gen_random_uuid() || '.jpg', :'nada')) like '42501%', 'بعد سحب العضوية: ندى ما ترفع');

-- ===== 6) تحقق العملة: هوية المسجّل ووقته من الجلسة، ما ينتحل ولا ينزوّر =====
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency) values (:'w', 'invoice', 'CC-1', 'مورد', '2026-02-01', 5, 'OMR') returning id as cc1 \gset
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency) values (:'w', 'invoice', 'CC-2', 'مورد', '2026-02-02', 6, 'OMR') returning id as cc2 \gset
select coalesce(pg_temp.errd(format($q$insert into public.currency_checks (document_id, workspace_id, checked_at) values (%L, %L, '2001-01-01')$q$, :'cc1', :'w')), '') as e5 \gset
reset role;
select pg_temp.chk(:'e5' <> '' or (select checked_at from public.currency_checks where document_id = :'cc1') > now() - interval '1 hour',
  'checked_at ما ينزوّر (يا ينرفض أو ينحفظ بوقت السيرفر) (' || coalesce(nullif(:'e5', ''), 'انحفظ: ' || (select checked_at::text from public.currency_checks where document_id = :'cc1')) || ')');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select coalesce(pg_temp.errd(format($q$insert into public.currency_checks (document_id, workspace_id, checked_by) values (%L, %L, %L)$q$, :'cc2', :'w', :'rina')), '') as e7 \gset
select pg_temp.chk(:'e7' <> '' or (select checked_by from public.currency_checks where document_id = :'cc2') = :'ali'::uuid, 'checked_by ما ينتحل هوية شخص ثاني');
select pg_temp.login(:'sara', 'sara@test.om');
select public.create_workspace('مساحة سارة P04') as ws2 \gset
select pg_temp.chk(pg_temp.errd(format($q$insert into public.currency_checks (document_id, workspace_id) values (%L, %L)$q$, :'cc2', :'ws2')) like '42501%', 'سارة ما تسجل تحقق لمستند مساحة ثانية باسم مساحتها');
select pg_temp.chk(pg_temp.errd(format($q$update public.currency_checks set workspace_id = %L where document_id = %L$q$, :'ws2', :'cc1')) like '42501%'
  or (select workspace_id from public.currency_checks where document_id = :'cc1') = :'w'::uuid, 'ما أحد يغيّر مساحة التحقق');

-- ===== 7) صلاحيات التنفيذ: الزائر (anon) ما يشغّل دوال SECURITY DEFINER =====
reset role;
select coalesce(string_agg(p.proname, ', ' order by p.proname), '') as anon_fns from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') \gset
select pg_temp.chk(:'anon_fns' = '', 'الزائر بدون دخول ما يشغّل أي دالة بصلاحيات مرفوعة (' || :'anon_fns' || ')');
select coalesce(string_agg(p.proname, ', ' order by p.proname), '') as auth_int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
    and p.proname in ('v53_actor_sees', 'documents_before', 'documents_after', 'units_after', 'documents_keys', 'documents_v53', 'documents_v53_after',
      'documents_activity', 'documents_zcategory', 'places_activity', 'members_guard', 'has_perm_for') \gset
select pg_temp.chk(:'auth_int' = '', 'دوال المشغلات والدوال الداخلية ما تنشغّل مباشرة من المستخدم (' || :'auth_int' || ')');
-- v53_actor_sees بدون جلسة (auth.uid() فاضي) ما ترجع «يشوف الكل» لمستخدم عادي
set role authenticated;
select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false) \gset
select pg_temp.chk((select count(*) from public.documents) = 0, 'مستخدم بدون هوية ما يشوف أي مستند');
reset role;

-- ===== 8) الإيجار: دفعة الشهر الملغى ما تدخل الرصيد مرتين =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.units (workspace_id, property_id, name) values (:'w', :'pr', 'R-1') returning id as ur \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency)
  values (:'w', 'lease', 'R4-1', 'مستأجر أربعة', '2026-01-01', '2026-04-30', 100, :'ur', 'OMR') returning id as l4 \gset
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w', 'lease_cancel', 'R4-1', '2026-03-01');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, bill_month, currency)
  values (:'w', 'receipt', 'rent', 'R4-APR', 'R4-1', 100, '2026-01-20', '2026-04-01', 'OMR');
select pg_temp.chk((select sum(paid_amount) from public.rent_rows(:'w', '2026-06-30') where lease_id = :'l4') = 100,
  'يناير–أبريل 100 شهرياً، إلغاء من مارس، دفعة وحدة 100 لأبريل: مجموع المخصص 100 مو 200 (طلع ' ||
  (select sum(paid_amount)::text from public.rent_rows(:'w', '2026-06-30') where lease_id = :'l4') || ')');
select pg_temp.chk((select string_agg(installment || ':' || paid_amount || ':' || status, ' ' order by installment) from public.rent_rows(:'w', '2026-06-30') where lease_id = :'l4')
  = '1:100.000:paid 2:0.000:late 3:0.000:cancelled 4:0.000:cancelled', 'الأقساط: يناير 100، فبراير صفر، مارس وأبريل ملغى صفر (' ||
  (select string_agg(installment || ':' || paid_amount || ':' || status, ' ' order by installment) from public.rent_rows(:'w', '2026-06-30') where lease_id = :'l4') || ')');
-- توزيعات مختلفة: دفعات جزئية ومتعددة وغير مخصصة ودفعة أكبر من القسط وعملة مختلفة ومكرر محتمل
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency)
  values (:'w', 'lease', 'R6-1', 'مستأجر ستة', '2026-01-01', '2026-06-30', 50, :'ur', 'OMR') returning id as l6 \gset
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, bill_month, currency) values
  (:'w', 'receipt', 'rent', 'R6-a', 'R6-1', 20, '2026-01-10', '2026-01-01', 'OMR'),   -- جزئي يناير
  (:'w', 'receipt', 'rent', 'R6-b', 'R6-1', 130, '2026-02-10', '2026-02-01', 'OMR'),  -- أكبر من قسط فبراير (الزايد للأقدم)
  (:'w', 'receipt', 'rent', 'R6-c', 'R6-1', 15, '2026-03-10', null, 'OMR'),           -- بدون فترة
  (:'w', 'receipt', 'rent', 'R6-d', 'R6-1', 50, '2026-03-11', '2026-05-01', 'OMR'),   -- لشهر سيلغى
  (:'w', 'receipt', 'rent', 'R6-e', 'R6-1', 999, '2026-03-12', null, 'USD');          -- عملة ثانية: ما تنحسب
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w', 'lease_cancel', 'R6-1', '2026-05-01');
-- مكرر محتمل (نفس اليوم والمبلغ بدون رقم)
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date, currency) values (:'w', 'receipt', 'rent', 'R6-1', 'مستأجر ستة', 7, '2026-03-20', 'OMR');
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date, currency) values (:'w', 'receipt', 'rent', 'R6-1', 'مستأجر ستة', 7, '2026-03-20', 'OMR') returning id as r6dup \gset
reset role;
-- الثوابت لكل عقد ولكل تاريخ
create temp table rent_check as
select l.id as lease_id, dt::date as on_date,
  (select coalesce(sum(r.paid_amount), 0) from public.rent_rows(:'w', dt::date) r where r.lease_id = l.id) as allocated,
  (select coalesce(sum(r.paid_amount), 0) from public.documents r where r.kind = 'receipt' and r.service = 'rent' and r.linked_id = l.id and r.currency = l.currency
     and r.currency_confirmed and coalesce(r.doc_date, r.orig_created_at::date, r.created_at::date) <= dt::date
     and (r.reviewed or not exists (select 1 from unnest(r.review_reasons) x where x like 'قد يكون مكرر%'))) as eligible,
  (select count(*) from public.rent_rows(:'w', dt::date) r where r.lease_id = l.id and (r.paid_amount < 0 or r.paid_amount > r.monthly_rent + 0.0005)) as bad_range,
  (select count(*) from public.rent_rows(:'w', dt::date) r where r.lease_id = l.id and r.status = 'cancelled' and r.paid_amount <> 0) as bad_cancel
from public.documents l, generate_series('2026-01-01'::date, '2026-07-31'::date, interval '9 days') dt
where l.workspace_id = :'w' and l.kind = 'lease';
select pg_temp.chk(not exists (select 1 from rent_check where allocated > eligible + 0.0005), 'لكل عقد ولكل تاريخ: المخصص ≤ المدفوع المؤهل (' ||
  coalesce((select string_agg(on_date || ':' || allocated || '>' || eligible, ' ') from rent_check where allocated > eligible + 0.0005), '') || ')');
select pg_temp.chk(not exists (select 1 from rent_check where bad_range > 0), 'لكل قسط: المدفوع بين صفر وقيمة القسط');
select pg_temp.chk(not exists (select 1 from rent_check where bad_cancel > 0), 'القسط الملغى صفر دائماً');
select pg_temp.chk((select max(paid_total) from public.rent_rows(:'w', '2026-07-31') where lease_id = :'l6') = 222, 'المدفوع المؤهل لعقد الستة = 222 (بدون الدولار، والسند الثاني المكرر المحتمل ما ينحسب) (طلع ' || (select max(paid_total)::text from public.rent_rows(:'w', '2026-07-31') where lease_id = :'l6') || ')');
select to_regprocedure('public.rent_balance(uuid,date)') is not null as has_rb \gset
\if :has_rb
select pg_temp.chk((select surplus from public.rent_balance(:'w', '2026-07-31') where lease_id = :'l6') = 22
  and (select allocated from public.rent_balance(:'w', '2026-07-31') where lease_id = :'l6') = 200,
  'الفائض محفوظ ومفهوم: 222 مؤهل، 200 مخصص لـ 4 أقساط، 22 فائض (rent_balance)');
\else
select pg_temp.chk(false, 'الفائض محفوظ ومفهوم: الدالة rent_balance غير موجودة');
\endif
update public.documents set reviewed = true where id = :'r6dup';
\if :has_rb
select pg_temp.chk((select max(paid_total) from public.rent_rows(:'w', '2026-07-31') where lease_id = :'l6') = 229
  and (select surplus from public.rent_balance(:'w', '2026-07-31') where lease_id = :'l6') = 29, 'بعد مراجعة المكرر المحتمل: 229 مؤهل، والفائض 29');
\endif
select pg_temp.chk((select string_agg(installment || ':' || paid_amount, ' ' order by installment) from public.rent_rows(:'w', '2026-02-15') where lease_id = :'l6') = '1:50.000 2:50.000 3:50.000 4:0.000 5:0.000 6:0.000',
  'في 15 فبراير (قبل باقي الدفعات): يناير 20+30 من زايد فبراير، فبراير 50، مارس من الزايد 50 (' ||
  (select string_agg(installment || ':' || paid_amount, ' ' order by installment) from public.rent_rows(:'w', '2026-02-15') where lease_id = :'l6') || ')');

-- ===== النتيجة =====
select count(*) as nfail, count(*) > 0 as anyfail from p04_fail \gset
\echo P04_FAIL_COUNT :nfail
\if :anyfail
  \echo P04_FAILED
  select string_agg(msg, E'\n') as failures from p04_fail \gset
  \echo :failures
  select 1/0;
\else
  \echo P04_PASSED
\endif

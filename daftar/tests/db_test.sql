-- اختبارات قاعدة البيانات: تُشغَّل على قاعدة نظيفة بعد reset-db.sh
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- يتوقع خطأ؛ يرجع رسالة الخطأ
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin
  execute q;
  return null;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.login(uid uuid, email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, false);
  perform set_config('request.jwt.claim.sub', uid::text, false);
end $$;

\set ali '11111111-1111-1111-1111-111111111111'
\set sara '22222222-2222-2222-2222-222222222222'
\set omar '33333333-3333-3333-3333-333333333333'

grant execute on all functions in schema pg_temp to authenticated;

-- ===== علي ينشئ مساحته =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select public.create_workspace('عمارة علي') as w1 \gset
select pg_temp.ok(public.my_role(:'w1') = 'owner', 'علي مالك مساحته');

-- ===== سارة تنشئ مساحتها =====
select pg_temp.login(:'sara', 'sara@test.om');
select public.create_workspace('بيت سارة') as w2 \gset
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w2', 'invoice', 'S-1', '2026-10-01', 15, 'لولو');
select pg_temp.ok((select count(*) from public.workspaces) = 1, 'سارة تشوف مساحة وحدة فقط');

-- ===== 4.3: التجربة المجانية =====
select pg_temp.ok((select trial_until > now() + interval '13 days' and trial_until < now() + interval '15 days' from public.workspaces where id = :'w2') and public.ws_plan(:'w2') = 'pro', 'أول مساحة تاخذ تجربة 14 يوم بالخطة الاحترافية');
select public.create_workspace('مساحة ثانية لسارة') as w2b \gset
select pg_temp.ok((select trial_until from public.workspaces where id = :'w2b') is null and public.ws_plan(:'w2b') = 'free', 'المساحة الثانية ما تاخذ تجربة');
reset role;
delete from public.workspaces where id = :'w2b';
update public.workspaces set trial_until = now() - interval '1 day';
select pg_temp.ok(public.ws_plan(:'w2') = 'free', 'بعد التجربة ترجع مجانية');
set role authenticated;
select pg_temp.login(:'sara', 'sara@test.om');

-- ===== العزل بين المستخدمين =====
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok((select count(*) from public.documents) = 0, 'علي ما يشوف مستندات سارة');
select pg_temp.ok((select count(*) from public.workspaces where id = :'w2') = 0, 'علي ما يشوف مساحة سارة');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, amount) values (%L, 'invoice', 1)$q$, :'w2')) like '42501%', 'علي ما يقدر يضيف في مساحة سارة');
select pg_temp.ok(pg_temp.err(format($q$update public.workspaces set plan = 'office' where id = %L$q$, :'w1')) like '42501%', 'المالك ما يقدر يغيّر خطته بنفسه');
update public.workspaces set name = 'عمارة الخوض' where id = :'w1';
select pg_temp.ok((select name from public.workspaces where id = :'w1') = 'عمارة الخوض', 'المالك يغيّر اسم المساحة');

-- ===== فاتورة كهرباء ورفض التكرار =====
insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount, img_hash)
  values (:'w1', 'electricity', 'B-9001', '0012345', '2025-11-17', 20.5, 'aaa111') returning id as bill1 \gset
select pg_temp.ok((select bill_month from public.documents where id = :'bill1') = '2025-11-01', 'شهر الفاتورة يتوحّد لأول الشهر');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount) values (%L, 'electricity', 'X-1', '12345', '2025-11-01', 20.5)$q$, :'w1'))
  like 'PT409%لنفس الحساب%نوفمبر 2025%', 'يرفض فاتورة كهرباء لنفس الحساب ونفس الشهر مع السبب');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, doc_no, amount, img_hash) values (%L, 'invoice', 'Q', 3, 'aaa111')$q$, :'w1'))
  like 'PT409%نفس الصورة%', 'يرفض نفس الصورة');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w1', 'invoice', '0202', '2026-03-01', 75, 'محل الحديد');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (%L, 'invoice', '202', '2026-03-02', 75, 'محل  الحديد')$q$, :'w1'))
  like 'PT409%من نفس المورد بنفس الرقم 0202 ونفس المبلغ 75.000%', 'يرفض فاتورة من نفس المورد بنفس الرقم والمبلغ');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w1', 'invoice', '0202', '2026-03-05', 75, 'مؤسسة النور');
select pg_temp.ok(true, 'يقبل نفس الرقم والمبلغ من مورد ثاني');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, currency) values (:'w1', 'invoice', '0202', '2026-03-05', 75, 'محل الحديد', 'USD');
select pg_temp.ok(true, 'يقبل نفس الرقم والمبلغ بعملة ثانية');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, vat_no) values (:'w1', 'invoice', 'T-9', '2026-03-06', 105, 'Lulu Hypermarket', 'OM1100012345');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, vat_no) values (%L, 'invoice', 'T9', '2026-03-06', 105, 'لولو هايبرماركت', 'OM 1100012345')$q$, :'w1'))
  like 'PT409%', 'نفس الرقم الضريبي = نفس المورد حتى لو الاسم مكتوب بلغة ثانية');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, vat_no, doc_subtype) values (:'w1', 'invoice', 'T-9', '2026-03-07', 105, 'Lulu Hypermarket', 'OM1100012345', 'credit_note');
select pg_temp.ok(true, 'الإشعار الدائن بنفس الرقم ما يعتبر تكرار للفاتورة');
select pg_temp.ok((select direction from public.documents where doc_no = 'T-9' and doc_subtype = 'credit_note') = 'out', 'الإشعار الدائن مو دخل نقدي: يبقى في المصاريف');
select pg_temp.ok((select l.amount from public.ledger l join public.documents d on d.id = l.id where d.doc_no = 'T-9' and d.doc_subtype = 'credit_note') = -105, 'الإشعار الدائن ينقص المصاريف في الدفتر (بالسالب)');
delete from public.documents where doc_no = 'T-9' and doc_subtype = 'credit_note';
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount) values (:'w1', 'invoice', '202', '2026-03-02', 80);
select pg_temp.ok(true, 'يقبل نفس الرقم بمبلغ مختلف');

-- ===== العقار والوحدة: ربط الفاتورة القديمة تلقائياً =====
insert into public.properties (workspace_id, name, city) values (:'w1', 'عمارة الخوض', 'مسقط') returning id as p1 \gset
insert into public.units (workspace_id, property_id, name, elec_account) values (:'w1', :'p1', 'شقة 1', '12345') returning id as u1 \gset
select pg_temp.ok((select unit_id from public.documents where id = :'bill1') = :'u1', 'الفاتورة الموجودة انربطت بالشقة من رقم الحساب');
select pg_temp.ok((select property_id from public.documents where id = :'bill1') = :'p1', 'والعقار انضاف معها');

-- ===== سند دفع قبل وصول فاتورته، ثم تجي الفاتورة =====
insert into public.documents (workspace_id, kind, doc_no, ref_no, account_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'R-1', 'B-9002', '12345', 18, '2026-01-10') returning id as rc1 \gset
select pg_temp.ok((select linked_id from public.documents where id = :'rc1') = :'bill1', 'السند انربط مؤقتاً بآخر فاتورة لنفس الحساب');
select pg_temp.ok((select link_issue from public.documents where id = :'rc1') like 'رقم الحساب مطابق%', 'مع ملاحظة للمراجعة');
insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount) values (:'w1', 'electricity', 'B-9002', '12345', '2025-12-01', 18) returning id as bill2 \gset
select pg_temp.ok((select linked_id from public.documents where id = :'rc1') = :'bill2', 'لما وصلت الفاتورة الصحيحة انتقل السند لها');
select pg_temp.ok((select link_issue is null and not needs_review from public.documents where id = :'rc1'), 'وزالت ملاحظة المراجعة');
select pg_temp.ok((select direction from public.documents where id = :'rc1') = 'none', 'سند الفاتورة للعلم فقط');

-- ===== عقد إيجار وسندات قبض الإيجار =====
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, account_no)
  values (:'w1', 'lease', '777', 'سالم الحارثي', '2025-01-01', '2025-12-31', 200, :'u1', '12345') returning id as lease1 \gset
select pg_temp.ok((select months = 12 and amount = 2400 and lease_role = 'landlord' and direction = 'none' from public.documents where id = :'lease1'),
  'العقد: 12 شهر = 2400، والمالك مؤجر، ومو مصروف');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date) values (:'w1', 'receipt', 'rent', '1', '777', 200, '2025-01-03');
insert into public.documents (workspace_id, kind, service, doc_no, tenant, paid_amount, doc_date) values (:'w1', 'receipt', 'rent', '2', 'سالم', 200, '2025-02-04') returning id as rr2 \gset
select pg_temp.ok((select linked_id from public.documents where id = :'rr2') = :'lease1', 'سند بدون رقم عقد انربط بالمستأجر من الاسم');
select pg_temp.ok((select needs_review from public.documents where id = :'rr2'), 'ويحتاج مراجعة لأنه بالاسم');
select pg_temp.ok((select direction from public.documents where id = :'rr2') = 'in', 'سند الإيجار دخل');
select pg_temp.ok((select count(*) from public.rent_schedule where lease_id = :'lease1' and status = 'paid') = 2, 'جدول الإيجار: قسطين مدفوعة');
select pg_temp.ok((select count(*) from public.rent_schedule where lease_id = :'lease1' and status = 'late') = 10, 'وعشرة متأخرة');

-- ===== إلغاء العقد =====
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w1', 'lease_cancel', '777', '2025-06-15') returning id as lc1 \gset
select pg_temp.ok((select linked_id = :'lease1' and unit_id = :'u1' from public.documents where id = :'lc1'), 'الإلغاء انربط بالعقد والشقة');
select pg_temp.ok((select link_note from public.documents where id = :'lc1') like '%انقضى: 5 شهر = 1,000.000%المتبقي: 7 شهر = 1,400.000%', 'ملاحظة الإلغاء فيها المنقضي والمتبقي');
select pg_temp.ok((select count(*) from public.rent_schedule where lease_id = :'lease1' and status = 'late') = 4, 'بعد الإلغاء: المتأخر 4 أقساط فقط');
select pg_temp.ok((select count(*) from public.rent_schedule where lease_id = :'lease1' and status = 'cancelled') = 6, 'و6 أقساط ملغاة');
select pg_temp.ok((select n from public.alerts where alert = 'rent_late' and doc_id = :'lease1') = 4, 'تنبيه الإيجار المتأخر');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (%L, 'lease_cancel', '0777', '2025-06-15')$q$, :'w1')) like 'PT409%إلغاء العقد%', 'يرفض تكرار الإلغاء');

-- ===== تنبيه فاتورة غريبة وعقد ينتهي =====
insert into public.documents (workspace_id, kind, account_no, bill_month, amount) values (:'w1', 'electricity', '12345', '2025-11-01'::date + interval '1 year', 35);
select pg_temp.ok((select n from public.alerts where alert = 'bill_spike') = 71, 'تنبيه: كهرباء نوفمبر أعلى 71٪ من السنة الماضية');
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent)
  values (:'w1', 'lease', '888', 'مكتب', current_date - 300, current_date + 20, 100);
select pg_temp.ok((select n from public.alerts where alert = 'lease_ending') = 20, 'تنبيه: عقد ينتهي بعد 20 يوم');
select pg_temp.ok((select lease_role from public.documents where contract_no = '888') = 'tenant', 'عقد بدون وحدة = المالك مستأجر');

-- ===== الدفتر المالي =====
select pg_temp.ok((select sum(amount) from public.ledger where direction = 'in') = 400, 'الدخل = سندات الإيجار 400');

-- ===== الحماية من الربط بين المساحات =====
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, amount, unit_id) values (%L, 'invoice', 5, %L)$q$, :'w2', :'u1')) like 'PT403%وحدة غير صحيحة%', 'سارة ما تقدر تربط مستند بوحدة علي');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, amount, linked_id) values (%L, 'invoice', 6, %L)$q$, :'w2', :'bill1')) like 'PT403%', 'ولا بمستند علي');
select pg_temp.ok((select count(*) from public.alerts) = 0, 'سارة ما تشوف تنبيهات علي');
select pg_temp.ok((select count(*) from public.rent_schedule) = 0, 'ولا جدول إيجاراته');

-- ===== الدعوات والصلاحيات =====
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.invites (workspace_id, email, role) values (:'w1', 'omar@test.om', 'viewer') returning token as tok \gset
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(pg_temp.err(format('select public.accept_invite(%L)', :'tok')) like 'PT402%', 'الخطة المجانية تسمح بمستخدم واحد');
reset role;
update public.workspaces set plan = 'pro' where id = :'w1';
set role authenticated;
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok(pg_temp.err(format('select public.accept_invite(%L)', :'tok')) like 'PT403%بريد ثاني%', 'الدعوة ما تنفع لبريد ثاني');
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(public.accept_invite(:'tok') = :'w1', 'عمر قبل الدعوة بعد ترقية الخطة');
select pg_temp.ok((select count(*) from public.documents) > 5, 'عمر يشوف المستندات');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, amount) values (%L, 'invoice', 1)$q$, :'w1')) like '42501%', 'المشاهد ما يقدر يضيف');
select pg_temp.ok(pg_temp.err(format('select public.consume_scan(%L)', :'w1')) like 'PT403%', 'المشاهد ما يستخدم القراءة');
select pg_temp.ok(pg_temp.err(format($q$update public.members set role = 'owner' where workspace_id = %L and user_id = %L$q$, :'w1', :'omar')) like 'PT403%للمالك فقط%', 'المشاهد ما يقدر يرقّي نفسه');
update public.members set display_name = 'عمر' where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.ok((select display_name from public.members where workspace_id = :'w1' and user_id = :'omar') = 'عمر', 'لكن يقدر يغيّر اسمه');
select pg_temp.ok(pg_temp.err(format($q$delete from public.documents where id = %L$q$, :'bill1')) is null and (select count(*) from public.documents where id = :'bill1') = 1, 'المشاهد ما يحذف');

select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok(pg_temp.err(format($q$delete from public.members where workspace_id = %L and user_id = %L$q$, :'w1', :'ali')) like 'PT403%مالك%', 'آخر مالك ما ينحذف');
update public.members set role = 'editor' where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.ok((select role from public.members where workspace_id = :'w1' and user_id = :'omar') = 'editor', 'المالك يغيّر صلاحية عمر');

-- ===== حد القراءات =====
select pg_temp.login(:'sara', 'sara@test.om');
select count(public.consume_scan(:'w2')) from generate_series(1, 30);
select pg_temp.ok(pg_temp.err(format('select public.consume_scan(%L)', :'w2')) like 'PT402%خلصت قراءات%30%', 'القراءة رقم 31 مرفوضة في الخطة المجانية');

-- ===== التخزين =====
select pg_temp.login(:'ali', 'ali@test.om');
insert into storage.objects (bucket_id, name) values ('docs', :'w1' || '/a.jpg');
select pg_temp.ok(pg_temp.err(format($q$insert into storage.objects (bucket_id, name) values ('docs', %L)$q$, :'w2' || '/x.jpg')) like '42501%', 'علي ما يرفع صور في مساحة سارة');
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'سارة ما تشوف صور علي');

-- ===== التعديل =====
select pg_temp.login(:'ali', 'ali@test.om');
update public.documents set reviewed = true where id = :'rr2';
select pg_temp.ok((select not needs_review from public.documents where id = :'rr2'), 'تمت المراجعة تشيل العلامة');
update public.units set utilities_paid_by = 'tenant' where id = :'u1';
select pg_temp.ok((select direction from public.documents where id = :'bill1') = 'none', 'لما المستأجر يدفع الكهرباء، فواتيرها ما تنحسب على المالك');

-- ===== 4.1: عدم الخصم مرتين + تحديد الطلبات =====
select pg_temp.login(:'ali', 'ali@test.om');
select (public.consume_scan(:'w1', 1, 'img|k1') ->> 'used')::int as u1 \gset
select pg_temp.ok((public.consume_scan(:'w1', 1, 'img|k1') ->> 'repeat')::boolean and (select scans from public.usage_monthly where workspace_id = :'w1' order by month desc limit 1) = :u1, 'نفس الملف ما ينخصم مرتين');
select count(public.consume_ask(:'w1')) from generate_series(1, 8);
select pg_temp.ok(pg_temp.err(format('select public.consume_ask(%L)', :'w1')) like 'PT429%', 'السؤال التاسع بالدقيقة مرفوض (تحديد الطلبات)');
select pg_temp.ok(pg_temp.err('select public.hit_rate(''x'', 1, 60)') like '42501%', 'المستخدم ما يستدعي عداد الطلبات مباشرة');

-- ===== سجل الأحداث =====
select public.log_event('error', 'upload', 'E1', 'test', '{"a":1}', :'w1');
select pg_temp.ok(pg_temp.err('select * from public.app_events') like '42501%', 'المستخدم ما يقرأ سجل الأحداث');
reset role;
select pg_temp.ok((select count(*) from public.app_events where code = 'E1' and workspace_id = :'w1') = 1, 'الحدث انسجل');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');

-- ===== تنبيه الضمان والمبلغ المكرر وإخفاء التنبيه =====
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, description, warranty_until)
  values (:'w1', 'invoice', 'W-1', current_date - 300, 120, 'شرف دي جي', 'مكيف', current_date + 20) returning id as wd \gset
select pg_temp.ok(exists (select 1 from public.alerts where alert = 'warranty_ending' and doc_id = :'wd' and n = 20), 'تنبيه الضمان قبل ما ينتهي');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w1', 'invoice', 'M-1', current_date - 10, 45, 'مؤسسة الصيانة');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w1', 'invoice', 'M-2', current_date - 2, 45, 'مؤسسة  الصيانه') returning id as md \gset
select pg_temp.ok(exists (select 1 from public.alerts where alert = 'dup_amount' and doc_id = :'md' and n = 8), 'تنبيه مبلغ مكرر لنفس المورد');
insert into public.alert_dismissals (workspace_id, alert, doc_id) values (:'w1', 'dup_amount', :'md');
select pg_temp.ok(not exists (select 1 from public.alerts where alert = 'dup_amount' and doc_id = :'md'), 'إخفاء التنبيه يشيله');
select pg_temp.ok(pg_temp.err(format($q$insert into public.alert_dismissals (workspace_id, alert, doc_id) values (%L, 'x', %L)$q$, :'w2', :'md')) like '42501%', 'ما يقدر يخفي تنبيه في مساحة غيره');

-- ===== ملخص المساحات =====
select pg_temp.ok((select count(*) from public.my_workspaces_summary()) = 1 and (select docs from public.my_workspaces_summary()) > 0, 'ملخص المساحات يرجع مساحاتي فقط');

-- ===== واتساب =====
select public.wa_link_code(:'w1') as wcode \gset
select pg_temp.ok(:'wcode' ~ '^\d{6}$', 'رمز ربط واتساب 6 أرقام');
select pg_temp.ok(pg_temp.err(format('select public.wa_claim(%L, %L)', '96890000000', :'wcode')) like '42501%', 'المستخدم ما يقدر يربط رقم بنفسه');
reset role;
select pg_temp.ok(public.wa_claim('96890000000', :'wcode') = :'w1' and public.wa_claim('96890000000', :'wcode') is null, 'الرمز يربط الرقم مرة وحدة');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok((select count(*) from public.wa_links) = 1, 'علي يشوف رقمه المربوط');

-- ===== 4.2: الخدمات =====
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok((select services from public.workspaces where id = :'w1') is null, 'المساحات القديمة: كل الخدمات مفعّلة');
select pg_temp.ok(public.set_services(:'w1', array['invoices', 'utilities', 'rentals', 'receipts', 'warranties', 'hack']) = array['invoices', 'receipts', 'rentals', 'utilities', 'warranties'], 'المالك يختار الخدمات والقيم الغريبة تنشال');
insert into public.categories (workspace_id, name, keywords) values (:'w1', 'صيانة', array['سباك', 'مكيف']) returning id as cat1 \gset
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party) values (:'w1', 'invoice', 'SB-1', current_date, 12, 'محل السباك الماهر') returning id as cd1 \gset
select pg_temp.ok((select category_id from public.documents where id = :'cd1') = :'cat1', 'المستند ينضاف للخدمة الخاصة تلقائياً من كلماتها');
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, note) values (:'w1', 'invoice', 'SB-2', current_date, 7, 'محل عام', 'صيانه') returning id as cd2 \gset
select pg_temp.ok((select category_id from public.documents where id = :'cd2') = :'cat1', 'اسم الخدمة في الملاحظة (مثل رسالة الواتساب) يصنّفها');
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(pg_temp.err(format('select public.set_services(%L, %L)', :'w1', '{invoices}')) like 'PT403%', 'غير المالك ما يغيّر الخدمات');
select pg_temp.ok(pg_temp.err(format($q$delete from public.categories where id = %L$q$, :'cat1')) is null and exists (select 1 from public.categories where id = :'cat1'), 'المحرر ما يحذف خدمة');

-- ===== 4.2: صلاحيات الموظفين =====
select pg_temp.login(:'ali', 'ali@test.om');
update public.members set perms = jsonb_build_object('upload', true, 'edit', false, 'delete', false, 'props', false, 'services', jsonb_build_array('utilities', 'c:' || :'cat1'))
  where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(pg_temp.err(format($q$update public.members set perms = '{"delete":true}' where workspace_id = %L and user_id = %L$q$, :'w1', :'omar')) like 'PT403%للمالك فقط%', 'الموظف ما يغيّر صلاحياته');
select pg_temp.ok((select count(*) from public.documents where kind not in ('electricity', 'water') and category_id is distinct from :'cat1') = 0
  and (select count(*) from public.documents) > 0, 'الموظف يشوف بس الخدمات المسموحة له');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, amount, party) values (%L, 'lease', 1, 'x')$q$, :'w1')) like '42501%', 'الموظف ما يضيف في خدمة مو له');
insert into public.documents (workspace_id, kind, doc_no, account_no, bill_month, amount) values (:'w1', 'water', 'W-77', '777', '2026-01-01', 5) returning id as od \gset
update public.documents set amount = 6 where id = :'od';
select pg_temp.ok((select amount from public.documents where id = :'od') = 6, 'الموظف يعدّل اللي رفعه هو');
update public.documents set amount = 99 where id = :'cd1';
select pg_temp.ok((select amount from public.documents where id = :'cd1') = 12, 'لكن ما يعدّل مستندات غيره بدون صلاحية التعديل');
select pg_temp.ok(pg_temp.err(format($q$insert into public.properties (workspace_id, name) values (%L, 'x')$q$, :'w1')) like '42501%', 'بدون صلاحية العقارات ما يضيف عقار');
delete from public.documents where id = :'od';
select pg_temp.ok(exists (select 1 from public.documents where id = :'od'), 'بدون صلاحية الحذف ما يحذف');
select pg_temp.ok((public.consume_scan(:'w1') ->> 'used') is not null, 'صلاحية الرفع تسمح بالقراءة');
reset role;
select pg_temp.ok(public.has_perm_for(:'omar', :'w1', 'upload') and not public.has_perm_for(:'omar', :'w1', 'delete'), 'صلاحيات الواتساب تمشي على نفس الإعدادات');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.invites (workspace_id, email, role, display_name, perms) values (:'w1', 'sara@test.om', 'editor', 'سارة المحاسبة', '{"upload":false,"edit":false,"export":true}') returning token as tok2 \gset
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok(public.accept_invite(:'tok2') = :'w1', 'سارة تقبل دعوة الموظفين');
select pg_temp.ok((select perms ->> 'export' from public.members where workspace_id = :'w1' and user_id = :'sara') = 'true'
  and not public.can_edit(:'w1'), 'الموظفة تنضم بالصلاحيات اللي حددها المالك');
select pg_temp.login(:'ali', 'ali@test.om');
delete from public.members where workspace_id = :'w1' and user_id = :'sara';
update public.members set perms = null where workspace_id = :'w1' and user_id = :'omar';

-- ===== 4.2: سجل الحركات =====
select pg_temp.ok((select count(*) from public.activity where workspace_id = :'w1' and action = 'add' and entity = 'document') >= 3, 'كل مستند ينضاف يتسجل في الحركات');
select pg_temp.ok(exists (select 1 from public.activity where workspace_id = :'w1' and action = 'join' and actor_name = 'سارة المحاسبة'), 'انضمام الموظف يتسجل');
select pg_temp.ok(exists (select 1 from public.activity where ref = :'od' and action = 'edit' and actor_name = 'عمر'), 'التعديل يتسجل باسم اللي سواه');
select pg_temp.ok(pg_temp.err(format($q$insert into public.activity (workspace_id, action, entity) values (%L, 'add', 'document')$q$, :'w1')) like '42501%', 'محد يكتب في السجل بيده');
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok((select count(*) from public.activity where workspace_id = :'w2') = 0, 'السجل معزول بين المساحات');

-- ===== 4.2: ربط رقم الواتساب من التطبيق =====
select pg_temp.login(:'ali', 'ali@test.om');
select public.wa_link_code(:'w1', '٩١٢٣٤٥٦٧') as wcode2 \gset
reset role;
select pg_temp.ok(public.wa_claim('96899999999', :'wcode2') is null, 'الرمز ما يشتغل من رقم غير اللي كتبه المستخدم');
select pg_temp.ok(public.wa_claim('96891234567', :'wcode2') = :'w1', 'الرقم العماني بدون مفتاح الدولة يتربط صح');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok(pg_temp.err(format('select public.wa_link_code(%L, %L)', :'w1', '12')) like '22023%', 'رقم قصير مرفوض');


-- ===== 5.0: لوحة مدير النظام والترجمات =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok(public.is_platform_admin() = false, 'علي مو مدير للنظام');
select pg_temp.ok(pg_temp.err('select public.admin_stats()') like '42501%', 'غير المدير ما يشوف أرقام النظام');
select pg_temp.ok(pg_temp.err('select public.admin_set_limits(1000, 1000, 10, ''x'')') like '42501%', 'غير المدير ما يغيّر الحدود');
select pg_temp.ok(pg_temp.err('select * from public.i18n_packs') like '42501%', 'جدول الترجمات مقفول عن المستخدمين');
select pg_temp.ok(pg_temp.err('select * from public.platform_admins') like '42501%', 'جدول المدراء مقفول');
select pg_temp.ok(pg_temp.err(format('insert into public.platform_admins (user_id) values (%L)', :'ali')) like '42501%', 'ما أحد يقدر يسوي نفسه مدير');
reset role;
insert into public.platform_admins (user_id) values (:'ali');
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok(public.is_platform_admin(), 'علي صار مدير');
select pg_temp.ok((public.admin_stats() ->> 'users')::int >= 2 and (public.admin_stats() ->> 'db_bytes')::bigint > 0
  and json_array_length(public.admin_stats() -> 'signups') = 14 and (public.admin_stats() ->> 'docs')::int > 0, 'المدير يشوف الأرقام العامة');
select public.admin_set_limits(8192, 102400, 100000, 'Supabase Pro');
select pg_temp.ok((public.admin_stats() ->> 'db_limit_bytes')::bigint = 8192::bigint * 1048576 and public.admin_stats() ->> 'plan_name' = 'Supabase Pro', 'المدير يحدّث الحدود بعد الترقية');
select pg_temp.ok(public.admin_stats()::text not like '%ali@test.om%', 'لوحة المدير ما فيها بريد أي مستخدم');
reset role;

-- ===== 5.3: صحة الإيجارات بين عقارين، والتقرير التاريخي =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.properties (workspace_id, name) values (:'w1', 'عقار A') returning id as pa \gset
insert into public.properties (workspace_id, name) values (:'w1', 'عقار B') returning id as pb \gset
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-1') returning id as ua \gset
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pb', 'B-1') returning id as ub \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'A-200', 'مستأجر أ', '2026-12-01', '2027-11-30', 200, :'ua') returning id as la \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'B-300', 'مستأجر ب', '2026-12-01', '2027-11-30', 300, :'ub') returning id as lb \gset
-- سند 150 انربط غلط بعقد A (رقم العقد مكتوب A-200)، وبعدين المستخدم صحّح الوحدة إلى B
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'rent', 'R-150', 'A-200', 150, '2026-12-03') returning id as r150 \gset
select pg_temp.ok((select linked_id from public.documents where id = :'r150') = :'la', 'السند انربط أولاً بعقد A');
update public.documents set unit_id = :'ub', link_manual = true where id = :'r150';
select pg_temp.ok((select linked_id = :'lb' and property_id = :'pb' from public.documents where id = :'r150'), 'بعد تصحيح الوحدة: انربط بعقد B وعقاره');
select pg_temp.ok((select paid_amount from public.rent_schedule where lease_id = :'la' and installment = 1) = 0, 'عقد A: ما انخصم منه شي (مستحق 200)');
select pg_temp.ok((select monthly_rent - paid_amount from public.rent_schedule where lease_id = :'lb' and installment = 1) = 150, 'عقد B: المتبقي 150 من 300');
-- رسوم البلدية ما تُحسب إيجار
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, unit_id)
  values (:'w1', 'receipt', null, 'M-72', 'A-200', 72, '2026-12-04', :'ua');
select pg_temp.ok((select paid_amount from public.rent_schedule where lease_id = :'la' and installment = 1) = 0, 'سند رسوم البلدية 72 ما يخصم من الإيجار');
-- وحدة بدون عقد في تاريخ السند: ما ينربط بعقد غلط
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pb', 'B-2 فاضية') returning id as ub2 \gset
update public.documents set unit_id = :'ub2' where id = :'r150';
select pg_temp.ok((select linked_id is null and link_issue like 'ما لقيت عقد إيجار للوحدة%' and needs_review from public.documents where id = :'r150'),
  'وحدة بدون عقد في تاريخ السند: يرجع للمراجعة بدل ما يخصم من عقد ثاني');
update public.documents set unit_id = :'ub' where id = :'r150';
-- التقرير التاريخي: إيجار ديسمبر انْدفع في يناير، فتقرير 31 ديسمبر يبقى يبيّنه غير مدفوع
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'rent', 'R-JAN', 'A-200', 200, '2027-01-10');
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-12-31') where lease_id = :'la' and installment = 1) = 0
  and (select status from public.rent_schedule_asof(:'w1', '2026-12-31') where lease_id = :'la' and installment = 1) = 'late',
  'تقرير 31 ديسمبر: إيجار ديسمبر 200 مستحق ومتأخر');
select pg_temp.ok((select status from public.rent_schedule_asof(:'w1', '2027-01-31') where lease_id = :'la' and installment = 1) = 'paid', 'تقرير يناير: صار مدفوع');
select pg_temp.ok((select count(*) from public.rent_schedule_asof(:'w2', '2027-01-31')) = 0, 'التقرير التاريخي ما يطلع بيانات مساحة ثانية');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w1', 'invoice', 'D-1', 'مورد مكرر', current_date - 5, 33);
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w1', 'invoice', 'D-2', 'مورد  مكرر', current_date - 2, 33) returning id as dd2 \gset
select pg_temp.ok((select n from public.alerts where alert = 'dup_amount' and doc_id = :'dd2') = 3, 'تنبيه نفس المبلغ لنفس المورد يشتغل بالطريقة السريعة');
select pg_temp.ok((select currency from public.alerts where alert = 'dup_amount' and doc_id = :'dd2') = 'OMR', 'التنبيه يحمل عملة مستنده');

-- ===== 5.3.1 (1) العملات =====
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency) values (:'w1', 'invoice', 'D-3', 'مورد مكرر', current_date - 1, 33, 'USD') returning id as dd3 \gset
select pg_temp.ok(not exists (select 1 from public.alerts where alert = 'dup_amount' and doc_id = :'dd3'), '33 دولار ما تتطابق مع 33 ريال في تنبيه المبلغ المكرر');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, currency_confirmed)
  values (:'w1', 'invoice', 'CUR-1', 'مورد عملة', '2026-06-10', 50, 'OMR', false) returning id as cu1 \gset
select pg_temp.ok((select needs_review and 'العملة غير مؤكدة' = any(review_reasons) from public.documents where id = :'cu1'), 'العملة غير المؤكدة تروح للمراجعة');
select pg_temp.ok(not exists (select 1 from public.ledger where id = :'cu1'), 'العملة غير المؤكدة ما تدخل الدفتر والمجاميع');
update public.documents set currency = 'AED' where id = :'cu1';
select pg_temp.ok((select currency_confirmed and not ('العملة غير مؤكدة' = any(review_reasons)) from public.documents where id = :'cu1')
  and (select currency from public.ledger where id = :'cu1') = 'AED', 'لما المستخدم يحدد العملة: تتأكد وتدخل المجاميع بعملتها');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, currency_confirmed)
  values (:'w1', 'invoice', 'CUR-2', 'مورد عملة', '2026-06-11', 60, 'OMR', false) returning id as cu2 \gset
update public.documents set reviewed = true where id = :'cu2';
select pg_temp.ok((select currency_confirmed from public.documents where id = :'cu2'), 'تعليم «تمت المراجعة» يأكد العملة المعروضة');

-- ===== 5.3.1 (3) المرتجعات =====
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount, vat_amount, net_amount)
  values (:'w1', 'invoice', 'CN-INV-1', 'مورد المرتجع', 'OM1100099999', '2026-06-01', 105, 5, 100) returning id as cninv \gset
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, vat_no, doc_date, amount, vat_amount, net_amount)
  values (:'w1', 'invoice', 'credit_note', 'CN-1', 'CN-INV-1', 'مورد المرتجع', 'OM1100099999', '2026-06-05', -21, -1, -20) returning id as cn1 \gset
select pg_temp.ok((select amount = 21 and vat_amount = 1 and net_amount = 20 from public.documents where id = :'cn1'), 'المرتجع بمبلغ سالب ينحفظ موجب (ما تنقلب الإشارة مرتين)');
select pg_temp.ok((select direction = 'out' and linked_id = :'cninv' from public.documents where id = :'cn1'), 'المرتجع مو دخل، ومربوط بالفاتورة الأصلية');
select pg_temp.ok((select sum(amount) from public.ledger where id in (:'cninv', :'cn1')) = 84
  and not exists (select 1 from public.ledger where id in (:'cninv', :'cn1') and direction = 'in'), 'الدفتر: مصروف صافي 84 وما فيه دخل نقدي');
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, doc_date, amount, currency)
  values (:'w1', 'invoice', 'credit_note', 'CN-2', 'CN-INV-1', 'مورد المرتجع', '2026-06-06', 10, 'USD') returning id as cn2 \gset
select pg_temp.ok((select link_issue like 'عملة الإشعار تختلف%' and needs_review from public.documents where id = :'cn2'), 'مرتجع بعملة غير الفاتورة: مراجعة');
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, doc_date, amount)
  values (:'w1', 'invoice', 'credit_note', 'CN-3', 'NOPE-9', 'مورد المرتجع', '2026-06-06', 5) returning id as cn3 \gset
select pg_temp.ok((select linked_id is null and link_issue like 'ما لقيت الفاتورة الأصلية%' from public.documents where id = :'cn3'), 'مرتجع لفاتورة غير موجودة: مراجعة');

-- سند دفع لفاتورة مشتريات
insert into public.documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount)
  values (:'w1', 'receipt', 'PAY-1', 'CN-INV-1', 'مورد المرتجع', '2026-06-20', 40) returning id as pay1 \gset
select pg_temp.ok((select linked_id = :'cninv' and link_issue is null and direction = 'none' from public.documents where id = :'pay1'), 'سند الدفع ينربط بفاتورته ولا ينحسب مصروف مرتين');
insert into public.documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, currency)
  values (:'w1', 'receipt', 'PAY-2', 'CN-INV-1', 'مورد المرتجع', '2026-06-21', 40, 'USD') returning id as pay2 \gset
select pg_temp.ok((select linked_id is null and link_issue like 'عملة السند تختلف%' from public.documents where id = :'pay2'), 'سند بعملة ثانية ما ينحسب دفعة للفاتورة');

-- ===== 5.3.1 (6) الإيجارات =====
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-2') returning id as ua2 \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'OLD-1', 'مستأجر قديم', '2025-01-01', '2025-12-31', 100, :'ua2') returning id as lold \gset
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'rent', 'R-OLD', 'OLD-1', 100, '2026-05-10') returning id as rold \gset
select pg_temp.ok((select linked_id is null and link_issue = 'تاريخ السند بعد نهاية العقد' from public.documents where id = :'rold'), 'سند بعد نهاية العقد: ما ينخصم منه، مراجعة');
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w1', 'lease_cancel', 'B-300', '2027-02-28');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'rent', 'R-AFTER', 'B-300', 300, '2027-06-01') returning id as raft \gset
select pg_temp.ok((select linked_id is null and link_issue = 'تاريخ السند بعد إلغاء العقد' from public.documents where id = :'raft'), 'سند بعد إلغاء العقد: مراجعة');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency)
  values (:'w1', 'receipt', 'rent', 'R-USD', 'A-200', 200, '2026-12-05', 'USD') returning id as rusd \gset
select pg_temp.ok((select linked_id is null and link_issue like 'عملة السند تختلف عن عملة العقد%' from public.documents where id = :'rusd'), 'سند إيجار بالدولار لعقد بالريال: ما ينحسب، مراجعة');
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-12-31') where lease_id = :'la' and installment = 1) = 0, 'وما أثّر على جدول العقد');
-- عقدين متداخلين لنفس الوحدة: ما نختار
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-3') returning id as ua3 \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'OV-1', 'شريك 1', '2026-01-01', '2026-12-31', 100, :'ua3');
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'OV-2', 'شريك 2', '2026-06-01', '2027-05-31', 120, :'ua3');
insert into public.documents (workspace_id, kind, service, doc_no, paid_amount, doc_date, unit_id)
  values (:'w1', 'receipt', 'rent', 'R-OV', 100, '2026-07-01', :'ua3') returning id as rov \gset
select pg_temp.ok((select linked_id is null and link_issue like 'أكثر من عقد للوحدة%' from public.documents where id = :'rov'), 'عقدين متداخلين: يطلب يختار العقد بدل التخمين');
update public.documents set unit_id = :'ua3', link_manual = true where id = :'rov';
select pg_temp.ok((select linked_id is null and link_issue like 'أكثر من عقد للوحدة%' from public.documents where id = :'rov'), 'وحتى بعد اختيار الوحدة يدوياً');
-- تخصيص الدفعة لشهرها: سند فبراير ما يسدد يناير
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-4') returning id as ua4 \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'AL-1', 'مستأجر التخصيص', '2026-01-01', '2026-12-31', 100, :'ua4') returning id as lal \gset
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, bill_month)
  values (:'w1', 'receipt', 'rent', 'R-FEB', 'AL-1', 100, '2026-02-03', '2026-02-01');
select pg_temp.ok((select string_agg(status, ',' order by installment) from public.rent_schedule_asof(:'w1', '2026-02-28') where lease_id = :'lal' and installment <= 2) = 'late,paid',
  'سند فبراير يروح لقسط فبراير، ويناير يبقى متأخر');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
  values (:'w1', 'receipt', 'rent', 'R-FREE', 'AL-1', 150, '2026-03-02');
select pg_temp.ok((select string_agg(status || ':' || paid_amount::numeric(10,0), ',' order by installment) from public.rent_schedule_asof(:'w1', '2026-03-31') where lease_id = :'lal' and installment <= 3)
  = 'paid:100,paid:100,late:50', 'سند بدون شهر يسدد الأقدم: يناير ثم مارس 50 (متأخر لأنه ناقص)');
select pg_temp.ok((select string_agg(status, ',' order by installment) from public.rent_schedule_asof(:'w1', '2026-02-28') where lease_id = :'lal' and installment <= 2) = 'late,paid',
  'والتقرير التاريخي لفبراير ما تغيّر بسند مارس');

-- ===== 5.3.1 (7) منع التكرار =====
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'VK-1', 'مورد عُمان', 'OM1234567890', '2026-04-01', 50);
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'VK-1', 'مورد السعودية', 'SA1234567890', '2026-04-01', 50);
select pg_temp.ok(true, 'رقمين ضريبيين بنفس الأرقام وحروف دولة مختلفة: موردين مختلفين');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w1', 'invoice', 'LN-1', 'شركة الخليج للتجارة والمقاولات العامة فرع مسقط', '2026-04-02', 70);
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (:'w1', 'invoice', 'LN-1', 'شركة الخليج للتجارة والمقاولات العامة فرع صلالة', '2026-04-02', 70);
select pg_temp.ok(true, 'اسمين يبدون بنفس أول 20 حرف: موردين مختلفين');
insert into public.documents (workspace_id, kind, party, doc_date, amount) values (:'w1', 'invoice', 'بقالة الحي', '2026-04-03', 4.5) returning id as nn1 \gset
insert into public.documents (workspace_id, kind, party, doc_date, amount) values (:'w1', 'invoice', 'بقالة الحي', '2026-04-03', 4.5) returning id as nn2 \gset
select pg_temp.ok((select needs_review and 'قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة' = any(review_reasons) from public.documents where id = :'nn2')
  and (select count(*) from public.documents where id in (:'nn1', :'nn2')) = 2, 'مستند بدون رقم بنفس المبلغ: ينحفظ ويروح للمراجعة بدل الرفض');
insert into public.documents (workspace_id, kind, party, doc_date, amount, currency) values (:'w1', 'invoice', 'بقالة الحي', '2026-04-03', 4.5, 'AED') returning id as nn3 \gset
select pg_temp.ok((select not needs_review from public.documents where id = :'nn3'), 'بعملة ثانية: ما يعتبر تكرار');
insert into public.documents (workspace_id, kind, doc_subtype, party, doc_date, amount) values (:'w1', 'invoice', 'credit_note', 'بقالة الحي', '2026-04-03', 4.5) returning id as nn4 \gset
select pg_temp.ok((select not ('قد يكون مكرر: نفس الجهة والمبلغ والتاريخ والعملة' = any(review_reasons)) from public.documents where id = :'nn4'), 'بنوع ثاني (مرتجع): ما يعتبر تكرار');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, party, doc_date, amount, img_hash) values (%L, 'invoice', 'x', '2026-04-03', 1, (select img_hash from public.documents where id = %L))$q$, :'w1', :'bill1')) like 'PT409%نفس الصورة%', 'نفس الأصل مرة ثانية: يرفض (بدون تكرار)');
select pg_temp.ok(pg_temp.err('select count(*) from public.v53_key_report') like '42501%', 'تقرير إعادة بناء المفاتيح مقفول عن المستخدمين');

-- ===== 5.3.1 (8) موظف بصلاحية محدودة =====
select pg_temp.login(:'ali', 'ali@test.om');
update public.members set perms = jsonb_build_object('upload', true, 'services', jsonb_build_array('utilities')) where workspace_id = :'w1' and user_id = :'omar';
set role authenticated;
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok((select count(*) from public.dup_amount_prev(:'w1', gen_random_uuid(), 33, 'OMR', current_date, now(), 'مورد مكرر')) = 0, 'موظف الكهرباء والماء ما يشوف فواتير المشتريات عبر دالة التنبيه');
select pg_temp.ok((select count(*) from public.rent_schedule_asof(:'w1', '2026-12-31')) = 0, 'ولا جدول الإيجارات التاريخي');
select pg_temp.ok(not exists (select 1 from public.alerts where alert in ('dup_amount', 'rent_late', 'lease_ending')), 'ولا تنبيهات الإيجار والمشتريات');
select pg_temp.ok(not exists (select 1 from public.ledger where kind not in ('electricity', 'water')), 'ولا حركاتها في الدفتر');
select pg_temp.login(:'ali', 'ali@test.om');
update public.members set perms = null where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok((select count(*) from public.members where workspace_id = :'w1' and user_id = :'sara') = 0, 'سارة مو عضو في مساحة علي');
select pg_temp.ok((select count(*) from public.dup_amount_prev(:'w1', gen_random_uuid(), 33, 'OMR', current_date, now(), 'مورد مكرر')) = 0, 'غير العضو ما يقدر يستعلم عن فواتير مساحة ثانية');
select pg_temp.ok((select count(*) from public.rent_schedule_asof(:'w1', '2026-12-31')) = 0 and (select count(*) from public.ledger where workspace_id = :'w1') = 0, 'ولا إيجاراتها ولا دفترها');
reset role;

-- ===== 5.3.2 (6) العملة غير المؤكدة ما تدخل الإيجار، والتكرار مع هوية مجهولة =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-UNC') returning id as uunc \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency_confirmed)
  values (:'w1', 'lease', 'UNC-1', 'مستأجر عملة مجهولة', '2026-01-01', '2026-12-31', 100, :'uunc', false) returning id as lunc \gset
select pg_temp.ok((select count(*) from public.rent_schedule_asof(:'w1', '2026-12-31') where lease_id = :'lunc') = 0, 'عقد عملته غير مؤكدة ما يدخل جدول الإيجار');
select pg_temp.ok(not exists (select 1 from public.alerts where doc_id = :'lunc' and alert = 'rent_late'), 'ولا تنبيه تأخير');
update public.documents set currency_confirmed = true where id = :'lunc';
select pg_temp.ok((select count(*) from public.rent_schedule_asof(:'w1', '2026-12-31') where lease_id = :'lunc') = 12, 'بعد التأكيد الصريح يدخل');
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency_confirmed)
  values (:'w1', 'receipt', 'rent', 'R-UNC', 'UNC-1', 100, '2026-01-05', false) returning id as runc \gset
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-01-31') where lease_id = :'lunc' and installment = 1) = 0, 'سند عملته غير مؤكدة ما ينخصم');
update public.documents set currency_confirmed = true where id = :'runc';
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-01-31') where lease_id = :'lunc' and installment = 1) = 100, 'وبعد تأكيده ينخصم');
-- نفس الرقم والمبلغ بدون أي هوية للمورد: ما نرفض، مراجعة
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount) values (:'w1', 'invoice', 'NOV-9', '2026-05-01', 77) returning id as nv1 \gset
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount) values (:'w1', 'invoice', 'NOV-9', '2026-05-02', 77) returning id as nv2 \gset
select pg_temp.ok((select 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)' = any(review_reasons) from public.documents where id = :'nv2'),
  'نفس الرقم والمبلغ والمورد مجهول: ينحفظ ويروح للمراجعة بدل الرفض');
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency_confirmed) values (:'w1', 'invoice', 'UC-9', 'مورد العملة', '2026-05-01', 88, false) returning id as uc1 \gset
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency_confirmed) values (:'w1', 'invoice', 'UC-9', 'مورد العملة', '2026-05-02', 88, false) returning id as uc2 \gset
select pg_temp.ok((select 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)' = any(review_reasons) from public.documents where id = :'uc2'),
  'نفس الرقم والمبلغ والعملة غير مؤكدة: مراجعة بدل الرفض');
select pg_temp.ok(not exists (select 1 from public.doc_keys where document_id in (:'nv1', :'nv2', :'uc1', :'uc2') and key like 'inv2|%'), 'وما ينحفظ لها مفتاح رفض أكيد');
select pg_temp.ok(pg_temp.err(format('update public.documents set currency_confirmed = true where id in (%L, %L)', :'uc1', :'uc2')) like 'PT409%',
  'لما تتأكد العملة ويصيرون نفس المورد والعملة: التكرار يصير أكيد وينرفض');

-- ===== 5.3.2 (6) فحص العملات القديمة: يعرض بدون أي تعديل =====
reset role;
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, source, created_at)
  values (:'w1', 'invoice', 'LEG-1', 'مورد قديم', '2025-06-01', 40, 'OMR', 'ai', '2025-06-02') returning id as leg1 \gset
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, source, created_at)
  values (:'w1', 'invoice', 'LEG-2', 'مورد يدوي', '2025-06-01', 41, 'OMR', 'manual', '2025-06-02') returning id as leg2 \gset
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok((select count(*) from public.legacy_currency_candidates(:'w1') where id = :'leg1') = 1, 'مستند قديم انقرا آلياً: يطلع في قائمة التحقق من العملة');
select pg_temp.ok((select count(*) from public.legacy_currency_candidates(:'w1') where id = :'leg2') = 0, 'المدخل يدوي (المستخدم اختار العملة): ما يطلع');
select pg_temp.ok((select count(*) from public.legacy_currency_candidates(:'w1') where created_at >= public.v53_installed_at()) = 0, 'مستندات 5.3 ما تطلع (لها عملة مؤكدة أو غير مؤكدة صريحة)');
select pg_temp.ok((select currency_confirmed from public.documents where id = :'leg1') and exists (select 1 from public.ledger where id = :'leg1'), 'وما انشال من المجاميع بدون قرار المالك');
update public.members set role = 'viewer' where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(pg_temp.err(format('insert into public.currency_checks (document_id, workspace_id) values (%L, %L)', :'leg1', :'w1')) like '42501%', 'المشاهد ما يقدر يأكد العملة');
select pg_temp.login(:'ali', 'ali@test.om');
update public.members set role = 'editor' where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok((select count(*) from public.legacy_currency_candidates(:'w1')) = 0, 'غير العضو ما يشوف القائمة');
select pg_temp.ok(pg_temp.err(format('insert into public.currency_checks (document_id, workspace_id) values (%L, %L)', :'leg1', :'w2')) like '42501%', 'ولا يقدر يأكد مستند مساحة ثانية من مساحته');
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.currency_checks (document_id, workspace_id) values (:'leg1', :'w1');
select pg_temp.ok((select count(*) from public.legacy_currency_candidates(:'w1') where id = :'leg1') = 0, 'بعد ما يأكدها المالك ما تطلع مرة ثانية');
reset role;

-- ===== 5.3.3 (5) الإيجار: القسط الملغى ما ياخذ دفعة، ومجموع الأقساط ≤ المدفوع الفعلي =====
set role authenticated;
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.units (workspace_id, property_id, name) values (:'w1', :'pa', 'A-CAN') returning id as ucan \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
  values (:'w1', 'lease', 'CAN-1', 'مستأجر الإلغاء', '2026-01-01', '2026-06-30', 100, :'ucan') returning id as lcan \gset
-- دفعة مخصصة لشهر أبريل (الفترة مكتوبة)، ودفعة يناير
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, bill_month)
  values (:'w1', 'receipt', 'rent', 'CAN-R4', 'CAN-1', 100, '2026-01-20', '2026-04-01'), (:'w1', 'receipt', 'rent', 'CAN-R1', 'CAN-1', 100, '2026-01-05', '2026-01-01');
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan' and installment = 4) = 100, 'دفعة أبريل المخصصة راحت لقسط أبريل');
-- إلغاء العقد من مارس: قسط أبريل صار ملغى
insert into public.documents (workspace_id, kind, contract_no, cancel_date) values (:'w1', 'lease_cancel', 'CAN-1', '2026-03-01');
select pg_temp.ok((select paid_amount from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan' and installment = 4) = 0
  and (select status from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan' and installment = 4) = 'cancelled', 'بعد الإلغاء: القسط الملغى ما ياخذ شي');
select pg_temp.ok((select sum(paid_amount) from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan') = 200
  and (select paid_amount from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan' and installment = 2) = 100,
  'دفعة أبريل راحت لفبراير مرة وحدة: مجموع الأقساط = 200 (المدفوع الفعلي)، مو 300');
select pg_temp.ok(not exists (select 1 from public.rent_schedule s where s.workspace_id = :'w1' group by s.lease_id, s.paid_total having sum(s.paid_amount) > s.paid_total + 0.0005),
  'لكل العقود: مجموع المخصص للأقساط ما يزيد عن المدفوع الفعلي');
-- سند «قد يكون مكرر» (بدون رقم، نفس التاريخ والمبلغ والمستأجر) ما ينحسب لين يراجعه المستخدم
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date) values (:'w1', 'receipt', 'rent', 'CAN-1', 'مستأجر الإلغاء', 50, '2026-02-10');
insert into public.documents (workspace_id, kind, service, contract_no, tenant, paid_amount, doc_date) values (:'w1', 'receipt', 'rent', 'CAN-1', 'مستأجر الإلغاء', 50, '2026-02-10') returning id as rdup \gset
select pg_temp.ok((select max(paid_total) from public.rent_rows(:'w1', '2026-06-30') where lease_id = :'lcan') = 250, 'السند المكرر المحتمل ما ينحسب دفعة مستقلة (المدفوع 250 مو 300)');
update public.documents set reviewed = true where id = :'rdup';
select pg_temp.ok((select max(paid_total) from public.rent_rows(:'w1', '2026-06-30') where lease_id = :'lcan') = 300
  and (select sum(paid_amount) from public.rent_schedule_asof(:'w1', '2026-06-30') where lease_id = :'lcan') = 200, 'بعد المراجعة ينحسب (300)، والأقساط ما تاخذ أكثر من قيمتها بعد الإلغاء (200)');

-- سند بدون تاريخ مسترجع من نسخة: يتأرخ بوقت إضافته الأصلي (orig_created_at) مو بوقت الاسترجاع
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, orig_created_at) values (:'w1', 'receipt', 'rent', 'CAN-OLD', 'CAN-1', 20, '2026-01-07T08:00:00Z') returning id as rold \gset
select pg_temp.ok((select max(paid_total) from public.rent_rows(:'w1', '2026-01-31') where lease_id = :'lcan') = 220
  and (select max(paid_total) from public.rent_rows(:'w1', '2026-01-06') where lease_id = :'lcan') = 100,
  'سند بدون تاريخ مسترجع: ينحسب في تاريخ إضافته الأصلي (7 يناير)، مو يوم الاسترجاع');
do $$ begin
  update public.documents set orig_created_at = '2020-01-01' where doc_no = 'CAN-OLD';
  raise exception 'should fail';
exception when insufficient_privilege then null; end $$;
select pg_temp.ok((select orig_created_at from public.documents where id = :'rold') = '2026-01-07T08:00:00Z', 'وقت الإضافة الأصلي ما ينعدّل بعد الحفظ (ما يقدر أحد يغيّر تاريخ التقارير)');
delete from public.documents where id = :'rold';

-- ===== 5.3.3 (5) ترتيب الإدخال: مجهول ثم معروف، ومعروف ثم مجهول =====
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-1', '2026-05-01', 66) returning id as o1 \gset
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-1', 'مورد معروف', 'OM555', '2026-05-02', 66) returning id as o2 \gset
select pg_temp.ok((select 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)' = any(review_reasons) from public.documents where id = :'o2'),
  'المجهول أول ثم المعروف: المعروف ينحفظ ويروح للمراجعة (ما يختفي التكرار المحتمل)');
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-2', 'مورد معروف', 'OM555', '2026-05-02', 67) returning id as o3 \gset
insert into public.documents (workspace_id, kind, doc_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-2', '2026-05-03', 67) returning id as o4 \gset
select pg_temp.ok((select 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)' = any(review_reasons) from public.documents where id = :'o4')
  and not (select 'قد يكون مكرر: نفس رقم الفاتورة والمبلغ (المورد أو العملة غير معروفة)' = any(review_reasons) from public.documents where id = :'o3'),
  'المعروف أول ثم المجهول: المجهول يروح للمراجعة');
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-3', 'مورد أ', 'OM601', '2026-05-02', 90) returning id as o5 \gset
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (:'w1', 'invoice', 'ORD-3', 'مورد ب', 'OM602', '2026-05-02', 90) returning id as o6 \gset
select pg_temp.ok(not exists (select 1 from public.documents where id in (:'o5', :'o6') and review_reasons::text like '%قد يكون مكرر%'),
  'فاتورتين صحيحتين لموردين معروفين مختلفين بنفس الرقم والمبلغ: تنحفظ الثنتين بدون رفض ولا مراجعة');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount) values (%L, 'invoice', 'ORD-3', 'مورد أ', 'OM601', '2026-06-01', 90)$q$, :'w1')) like 'PT409%',
  'نفس المورد المؤكد بنفس الرقم والمبلغ: الرفض الأكيد باقي');

-- ===== 5.3.3 (5) الصلاحيات داخل نفس المساحة: موظف محصور في خدمتي الكهرباء والسندات =====
update public.members set perms = jsonb_build_object('services', jsonb_build_array('utilities', 'receipts'), 'upload', true, 'edit', true) where workspace_id = :'w1' and user_id = :'omar';
insert into public.documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount, img_hash) values (:'w1', 'invoice', 'SEC-INV-1', 'مورد سري', 'OM777', '2026-05-05', 321, 'sec-hash-1') returning id as secinv \gset
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(not exists (select 1 from public.documents where id = :'secinv'), 'الموظف المحصور ما يشوف فاتورة المشتريات');
insert into public.documents (workspace_id, kind, service, doc_no, ref_no, paid_amount, doc_date) values (:'w1', 'receipt', 'other', 'SEC-R1', 'SEC-INV-1', 321, '2026-05-06') returning id as secr \gset
-- 5.3.4 (تغيير معيار موثق): قبل كان الربط نفسه يعتمد على صلاحية اللي حفظ (سند الموظف ما ينربط)، فالتقارير تختلف حسب مين رفع.
-- الحين: الربط الداخلي نفسه للكل (مثل لو المالك حفظه)، والنص المخزن عن الفاتورة المحجوبة عام بدون رقمها أو موردها أو مبلغها
select pg_temp.login(:'ali', 'ali@test.om');
insert into public.documents (workspace_id, kind, service, doc_no, ref_no, paid_amount, doc_date) values (:'w1', 'receipt', 'other', 'SEC-R0', 'SEC-INV-1', 321, '2026-05-06') returning id as secr0 \gset
reset role;
select pg_temp.ok((select concat_ws(' ', link_note, link_issue) not like '%مورد سري%' and concat_ws(' ', link_note, link_issue) not like '%SEC-INV%'
    and concat_ws(' ', link_note, link_issue) not like '%321%' from public.documents where id = :'secr'),
  'سند الموظف: نص الربط ما يكشف رقم الفاتورة المحجوبة ولا موردها ولا مبلغها');
select pg_temp.ok((select linked_id from public.documents where id = :'secr') is not distinct from (select linked_id from public.documents where id = :'secr0'),
  'سند الموظف ينربط داخلياً مثل سند المالك بالضبط (التقارير ما تعتمد على مين رفع)');
delete from public.documents where id = :'secr0';
set role authenticated;
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(pg_temp.err(format($q$insert into public.documents (workspace_id, kind, account_no, bill_month, amount, img_hash) values (%L, 'electricity', '99887', '2026-05-01', 5, 'sec-hash-1')$q$, :'w1')) ~ '^PT409.*ما عندك صلاحية',
  'نفس الصورة موجودة كمستند خارج صلاحيته: ينرفض برسالة عامة بدون تفاصيل المستند');
select pg_temp.ok((select count(*) from public.currency_checks where document_id = :'secinv') = 0, 'ما يشوف تحققات العملة لمستندات ما يشوفها');
select pg_temp.ok(pg_temp.err(format('insert into public.currency_checks (document_id, workspace_id, checked_by) values (%L, %L, %L)', :'secinv', :'w1', :'omar')) like '42501%',
  'ما يقدر يسجل تحقق لمستند خارج صلاحيته');
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok(pg_temp.err(format('insert into public.currency_checks (document_id, workspace_id, checked_by) values (%L, %L, %L)', :'secinv', :'w1', :'omar')) like '42501%',
  'checked_by لازم يكون هوية الجلسة: المالك ما يقدر يسجله باسم غيره');
insert into public.currency_checks (document_id, workspace_id) values (:'secinv', :'w1');
select pg_temp.ok((select checked_by from public.currency_checks where document_id = :'secinv') = :'ali'::uuid, 'checked_by = المستخدم الفعلي');
-- موظف بصلاحية الإيجارات بس يعدّل عقد: سندات العقد (خارج صلاحيته) تنعاد فحصها بنظرة المساحة كاملة، فتنبيه التكرار ما يختفي
select id as rdup1 from public.documents where workspace_id = :'w1' and kind = 'receipt' and contract_no = 'CAN-1' and paid_amount = 50
  and exists (select 1 from unnest(review_reasons) x where x like 'قد يكون مكرر%') limit 1 \gset
select array_to_string(review_reasons, '|') as rr0 from public.documents where id = :'rdup1' \gset
update public.members set perms = '{"services":["rentals"],"upload":true,"edit":true}' where workspace_id = :'w1' and user_id = :'omar';
select pg_temp.login(:'omar', 'omar@test.om');
select pg_temp.ok(not exists (select 1 from public.documents where id = :'rdup1') and exists (select 1 from public.documents where id = :'lcan'), 'موظف الإيجارات يشوف العقد وما يشوف السندات');
update public.documents set doc_no = doc_no, start_date = start_date where id = :'lcan';
select pg_temp.login(:'ali', 'ali@test.om');
select pg_temp.ok((select array_to_string(review_reasons, '|') from public.documents where id = :'rdup1') = :'rr0' and :'rr0' like '%قد يكون مكرر%',
  'تعديل الموظف للعقد ما شال تنبيه «قد يكون مكرر» من سند ما يشوفه');
update public.members set perms = null where workspace_id = :'w1' and user_id = :'omar';
reset role;

-- ===== حذف الحساب =====
select pg_temp.login(:'sara', 'sara@test.om');
select pg_temp.ok(public.delete_my_account() = 1, 'سارة تحذف حسابها ومساحتها');
reset role;
select pg_temp.ok(not exists (select 1 from auth.users where email = 'sara@test.om') and not exists (select 1 from public.workspaces where id = :'w2')
  and (select count(*) from public.documents where workspace_id = :'w1') > 0, 'حساب سارة انحذف وبيانات علي باقية');
set role authenticated;

reset role;
\echo ALL_DB_TESTS_PASSED

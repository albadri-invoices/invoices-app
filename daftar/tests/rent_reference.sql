-- P0.5: حالة الإيجار المرجعية (مطلوبة في الأمر): عقد يناير–أبريل 100 شهرياً، إلغاء أول مارس، دفعة واحدة 100 في أبريل
-- المتوقع (حساب مستقل): يناير 100، فبراير 0، مارس وأبريل ملغاة 0، المدفوع 100، الموزع 100
\set ON_ERROR_STOP 1
begin;
create temp table rr_fails (m text);
create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin if c then raise notice 'ok - %', m; else raise notice 'FAIL - %', m; insert into rr_fails values (m); end if; end $$;
insert into auth.users (id, email, aud, role) values ('99999999-9999-9999-9999-999999999991','rent5@test.om','authenticated','authenticated');
select set_config('request.jwt.claims', '{"sub":"99999999-9999-9999-9999-999999999991","role":"authenticated"}', true) \g /dev/null
select public.create_workspace('إيجار مرجعي') as ws \gset
insert into public.properties (workspace_id, name) values (:'ws', 'عمارة') returning id as p \gset
insert into public.units (workspace_id, property_id, name) values (:'ws', :'p', 'U') returning id as u \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'ws', 'lease', 'R-P05', 'مستأجر', '2026-01-01', '2026-04-30', 100, :'u', 'OMR', true) returning id as l \gset
insert into public.documents (workspace_id, kind, contract_no, tenant, cancel_date, unit_id) values (:'ws', 'lease_cancel', 'R-P05', 'مستأجر', '2026-03-01', :'u');
-- السند كما يطلع من القراءة الذكية: بدون وحدة
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, tenant, paid_amount, doc_date, currency, currency_confirmed)
  values (:'ws', 'receipt', 'rent', 'RC-1', 'R-P05', 'مستأجر', 100, '2026-04-05', 'OMR', true) returning id as r \gset
select pg_temp.ok((select linked_id is null and link_issue = 'تاريخ السند بعد إلغاء العقد' from public.documents where id = :'r'), 'آلياً: سند بعد الإلغاء ما ينخصم بدون تأكيد، يطلب مراجعة (السلوك القديم محفوظ)');
select pg_temp.ok((select coalesce(sum(paid_amount), 0) from public.rent_schedule where lease_id = :'l') = 0, 'قبل التأكيد: ولا شي موزع');
-- المستخدم يختار الوحدة في شاشة المراجعة (التطبيق يرسل unit_id مع link_manual)
update public.documents set unit_id = :'u', link_manual = true where id = :'r';
select pg_temp.ok((select linked_id = :'l' and link_issue is null from public.documents where id = :'r'), 'بعد اختيار الوحدة: السند انربط بالعقد');
\pset format unaligned
\pset tuples_only on
\o /tmp/rent_reference_result.json
select json_build_object('lease', 'R-P05 Jan–Apr 100/month, cancelled 2026-03-01', 'payment', '100 on 2026-04-05',
  'schedule', (select json_agg(json_build_object('month', to_char(due_date, 'YYYY-MM'), 'due', case when status = 'cancelled' then 0 else monthly_rent end, 'allocated', paid_amount, 'status', status) order by installment) from public.rent_schedule where lease_id = :'l'),
  'total_paid', (select paid_amount from public.documents where id = :'r'),
  'total_allocated', (select sum(paid_amount) from public.rent_schedule where lease_id = :'l'));
\o
\pset format aligned
\pset tuples_only off
select pg_temp.ok((select paid_amount from public.rent_schedule where lease_id = :'l' and installment = 1) = 100, 'يناير = 100');
select pg_temp.ok((select paid_amount from public.rent_schedule where lease_id = :'l' and installment = 2) = 0, 'فبراير = 0 (متأخر)');
select pg_temp.ok((select bool_and(paid_amount = 0 and status = 'cancelled') from public.rent_schedule where lease_id = :'l' and installment in (3, 4)), 'مارس وأبريل ملغاة = 0');
select pg_temp.ok((select sum(paid_amount) from public.rent_schedule where lease_id = :'l') = 100, 'الموزع = المدفوع = 100 (ولا يتكرر)');
-- سند ثاني بعد الإلغاء بدون رقم عقد، ووحدة فيها عقدين بدأت قبله: ما نخمّن
insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values (:'ws', 'lease', 'R-P05B', 'مستأجر ثاني', '2026-02-01', '2026-03-31', 50, :'u', 'OMR', true);
insert into public.documents (workspace_id, kind, service, doc_no, paid_amount, doc_date, currency, currency_confirmed)
  values (:'ws', 'receipt', 'rent', 'RC-2', 30, '2026-06-01', 'OMR', true) returning id as r2 \gset
update public.documents set unit_id = :'u', link_manual = true where id = :'r2';
select pg_temp.ok((select linked_id is null and link_issue like 'ما لقيت عقد%' from public.documents where id = :'r2'), 'عقدين محتملين وبدون رقم عقد: ما ينربط، يطلب اختيار');
do $$ begin if exists (select 1 from rr_fails) then raise exception 'FAIL: حالة الإيجار المرجعية'; end if; end $$;
rollback;
\echo RENT_REFERENCE_DONE

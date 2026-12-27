#!/bin/bash
# اختبار التحديث والتراجع على قاعدة 5.2 اصطناعية:
# 5.2 + بيانات وهمية ← نسخة احتياطية ← تطبيق 5.3 ← تحقق ← تراجع كامل ← تحقق ← تطبيق 5.3 مرة ثانية ← استرجاع النسخة ← تحقق
set -e
cd "$(dirname "$0")/.."
export PGPASSWORD=postgres
H="-h localhost -p 54329"
Q() { psql $H -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
fail() { echo "FAIL: $*"; exit 1; }
ok() { echo "ok - $*"; }

# 1) قاعدة نظيفة بنسخة 5.2 (كل الملفات قبل 5.3)
docker rm -f dbtest >/dev/null 2>&1 || true
docker run -d --name dbtest -e POSTGRES_PASSWORD=postgres -p 54329:5432 supabase/postgres:17.11.0.004 >/dev/null
for i in $(seq 1 60); do pg_isready $H -q && break; sleep 1; done; sleep 4
until psql $H -U supabase_admin -d postgres -qtc 'select 1' >/dev/null 2>&1; do sleep 1; done
psql $H -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f tests/bootstrap.sql
for f in supabase/migrations/*.sql; do [[ "$f" == *v53* ]] && continue; psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f "$f"; done
ok "قاعدة 5.2 جاهزة"

# 2) بيانات 5.2 اصطناعية: مساحتين، 3000+ مستند، عقود وسندات إيجار، فواتير بأرقام وبدون، وحالة تعارض مفاتيح متعمدة
psql $H -U supabase_admin -d postgres -qc "insert into auth.users (id, email, aud, role) values ('11111111-1111-1111-1111-111111111111','a@t.om','authenticated','authenticated'),('22222222-2222-2222-2222-222222222222','b@t.om','authenticated','authenticated')"
Q <<'SQL' >/dev/null
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
create temp table ids as select public.create_workspace('مساحة أ') as w1;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);
insert into ids select public.create_workspace('مساحة ب');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
do $$
declare w uuid; p uuid; u uuid; i int;
begin
  for w in select w1 from ids loop
    insert into public.properties (workspace_id, name) values (w, 'عمارة') returning id into p;
    for i in 1..40 loop
      insert into public.units (workspace_id, property_id, name, elec_account) values (w, p, 'شقة ' || i, 'E' || i) returning id into u;
      insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
        values (w, 'lease', 'L-' || i, 'مستأجر ' || i, date '2025-01-01', date '2025-12-31', 100 + i, u);
      insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
        select w, 'receipt', 'rent', 'R' || i || 'M' || m, 'L-' || i, 100 + i, make_date(2025, m, 3) from generate_series(1, 6) m;
      insert into public.documents (workspace_id, kind, account_no, doc_no, bill_month, amount)
        select w, 'electricity', 'E' || i, 'B' || i || 'M' || m, make_date(2025, m, 1), 10 + m from generate_series(1, 12) m;
    end loop;
    insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, vat_amount)
      select w, 'invoice', 'INV-' || g, 'مورد ' || (g % 30), date '2025-01-01' + g % 360, 10 + g % 97, 0.5 from generate_series(1, 600) g;
    insert into public.documents (workspace_id, kind, party, doc_date, amount)
      select w, 'invoice', 'بقالة ' || (g % 10), date '2025-02-01' + g, 3 + g from generate_series(1, 100) g;
    -- تعارض متعمد: نفس الرقم ونفس المورد بمبلغ 50 و−50 (مفتاحين في 5.2، مفتاح واحد في 5.3)
    insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values (w, 'other', 'CONF-1', 'مورد التعارض', '2025-05-01', 50), (w, 'other', 'CONF-1', 'مورد التعارض', '2025-05-02', -50);
  end loop;
end $$;
SQL
N0=$(Q -c "select count(*) from public.documents")
[ "$N0" -ge 2900 ] || fail "عدد المستندات $N0"
ok "بيانات 5.2: $N0 مستند"

# بصمة البيانات بأعمدة 5.2 فقط
COLS="id,workspace_id,kind,direction,doc_no,doc_date,bill_month,party,amount,currency,vat_amount,vat_no,account_no,paid_amount,contract_no,tenant,start_date,end_date,monthly_rent,unit_id,property_id,linked_id,link_issue,review_reasons,img_hash,image_path"
DH() { Q -c "select md5(string_agg(t::text, '|' order by t.id)) from (select $COLS from public.documents) t"; }
KH() { Q -c "select md5(string_agg(workspace_id || key || document_id, '|' order by workspace_id, key)) from public.doc_keys"; }
RS() { Q -c "select md5(string_agg(concat_ws(',', lease_id, installment, due_date, paid_amount, status), '|' order by lease_id, installment)) from public.rent_schedule"; }
D0=$(DH); K0=$(KH); R0=$(RS)
ok "بصمة قبل التحديث: بيانات $D0 · مفاتيح $K0"

# 3) نسخة احتياطية حقيقية لبيانات القاعدة قبل التحديث
docker exec dbtest pg_dump -U supabase_admin -d postgres --data-only --disable-triggers -t public.workspaces -t public.members -t public.properties -t public.units -t public.documents -t public.doc_keys -f /tmp/pre53.sql
ok "نسخة احتياطية قبل التحديث ($(docker exec dbtest du -h /tmp/pre53.sql | cut -f1))"

# 4) تطبيق 5.3
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
[ "$(DH)" = "$D0" ] || fail "التحديث غيّر بيانات المستندات"
ok "التحديث ما غيّر ولا مستند (نفس البصمة)"
[ "$(Q -c "select count(*) from public.documents")" = "$N0" ] || fail "العدد تغيّر"
CONF=$(Q -c "select count(*) from public.v53_key_report where note = 'conflict'")
[ "$CONF" = "2" ] || fail "تقرير التعارضات: $CONF"
ok "تقرير إعادة بناء المفاتيح سجّل التعارضين المتعمدين بدون ما يوقف التحديث: $(Q -c "select string_agg(note || ' ' || coalesce(key, ''), ' ; ') from public.v53_key_report where note <> 'conflict'")"
[ "$(Q -c "select count(*) from public.doc_keys where key like 'inv|%' or key like 'inv0|%' or key like 'rc0|%'")" = "0" ] || fail "مفاتيح قديمة باقية"
[ "$(Q -c "select count(*) from public.doc_keys where key like 'inv2|%'")" -ge 1200 ] || fail "مفاتيح inv2 ناقصة"
ok "مفاتيح 5.3 انبنت ($(Q -c "select count(*) from public.doc_keys where key like 'inv2|%'") مفتاح)"
[ "$(RS)" = "$R0" ] || echo "  ملاحظة: جدول الإيجار اختلف بعد التحديث ($(Q -c "select count(*) from public.rent_schedule"))"
[ "$(RS)" = "$R0" ] && ok "جدول الإيجار نفسه قبل وبعد (بيانات بنفس العملة وبدون إلغاء)"
LATE=$(Q -c "select count(*) from public.alerts_all where alert = 'rent_late'")
ok "التنبيهات تشتغل بعد التحديث (متأخرات: $LATE)"

# 5) تراجع كامل
psql $H -U postgres -v ON_ERROR_STOP=1 -q -f supabase/rollback/20261226000001_v53_down.sql
[ "$(DH)" = "$D0" ] || fail "التراجع غيّر البيانات"
[ "$(KH)" = "$K0" ] || fail "مفاتيح التكرار ما رجعت مثل 5.2"
[ "$(RS)" = "$R0" ] || fail "جدول الإيجار ما رجع مثل 5.2"
ok "التراجع رجّع البيانات والمفاتيح وجدول الإيجار مثل 5.2 بالضبط"
E=$(Q -c "select count(*) from pg_proc where proname in ('documents_v53', 'rent_rows', 'rent_schedule_asof', 'dup_amount_prev', 'vendor_key', 'same_vendor')")
[ "$E" = "0" ] || fail "دوال 5.3 باقية ($E)"
W1=$(Q -c "select id from public.workspaces where name = 'مساحة أ'")
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "select set_config('request.jwt.claims', '{\"sub\":\"11111111-1111-1111-1111-111111111111\",\"role\":\"authenticated\"}', false)" -c "insert into public.documents (workspace_id, kind, doc_no, party, amount) select '$W1', 'invoice', 'INV-1', 'مورد ثاني', amount from public.documents where doc_no = 'INV-1' and workspace_id = '$W1'" 2>&1 || true)
[[ "$R" == *PT409* ]] || fail "سلوك التكرار القديم ما رجع ($R)"
ok "سلوك 5.2 رجع (نفس الرقم والمبلغ من مورد ثاني ينرفض مثل قبل)"

# 6) تطبيق 5.3 مرة ثانية بعد التراجع
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
[ "$(DH)" = "$D0" ] || fail "التطبيق الثاني غيّر البيانات"
ok "5.3 ينطبق مرة ثانية بعد التراجع بدون مشاكل"

# 7) استرجاع النسخة الاحتياطية (بعد حذف البيانات) والتأكد إنها نفسها
psql $H -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qc "truncate public.workspaces, public.members, public.properties, public.units, public.documents, public.doc_keys cascade"
[ "$(Q -c "select count(*) from public.documents")" = "0" ] || fail "الحذف"
docker exec dbtest psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f /tmp/pre53.sql >/dev/null
[ "$(Q -c "select count(*) from public.documents")" = "$N0" ] || fail "عدد المستندات بعد الاسترجاع"
[ "$(DH)" = "$D0" ] || fail "البيانات بعد الاسترجاع ما تطابق"
ok "استرجاع النسخة الاحتياطية: $N0 مستند بنفس البصمة"
echo MIGRATION_TEST_PASSED

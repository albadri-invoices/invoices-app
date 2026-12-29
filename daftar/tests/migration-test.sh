#!/bin/bash
# اختبار التحديث والتراجع على قاعدة 5.2 اصطناعية:
# 5.2 + بيانات وهمية ← نسخة احتياطية ← تطبيق 5.3 ← تحقق ← تراجع كامل ← تحقق ← تطبيق 5.3 مرة ثانية ← استرجاع النسخة ← تحقق
set -e
# SOFT=1: وضع جمع الأدلة على نسخة قديمة (يكمل بعد أي فشل عشان نشوف كل النتائج)
[ -n "$SOFT" ] && set +e
cd "$(dirname "$0")/.."
export PGPASSWORD=postgres
H="-h localhost -p 54329"
Q() { psql $H -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
fail() { echo "FAIL: $*"; [ -n "$SOFT" ] && { AFTERFAIL=1; return 0; }; exit 1; }
# في وضع SOFT: سطر النجاح اللي بعد فشل نفس الفحص ما ينحسب
ok() { if [ -n "$AFTERFAIL" ]; then AFTERFAIL=; echo "   (skipped ok after FAIL) $*"; else echo "ok - $*"; fi; }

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
# نفس البصمة بدون أسباب المراجعة (التراجع يضيف سبب «تقارير 5.2 محدودة» بس)
DHX() { Q -c "select md5(string_agg(t::text, '|' order by t.id)) from (select ${COLS/,review_reasons/} from public.documents) t"; }
KH() { Q -c "select md5(string_agg(workspace_id || key || document_id, '|' order by workspace_id, key)) from public.doc_keys"; }
RS() { Q -c "select md5(string_agg(concat_ws(',', lease_id, installment, due_date, paid_amount, status), '|' order by lease_id, installment)) from public.rent_schedule"; }
D0=$(DH); K0=$(KH); R0=$(RS)
ok "بصمة قبل التحديث: بيانات $D0 · مفاتيح $K0"

# صلاحيات فعلية: علي يشوف كل مستنداته بس، وسلمى (مساحة ب) ما تشوف شي من مساحة أ
A=11111111-1111-1111-1111-111111111111; B=22222222-2222-2222-2222-222222222222
W1=$(Q -c "select id from public.workspaces where name = 'مساحة أ'")
AS() { psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "begin" -c "set local role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\"}', true)" -c "$2" -c "rollback" | tail -1; }
PERM() {
  local stage="$1" tot vis bvis ins
  tot=$(Q -c "select count(*) from public.documents where workspace_id = '$W1'")
  vis=$(AS $A "select count(*) from public.documents where workspace_id = '$W1'")
  bvis=$(AS $B "select count(*) from public.documents where workspace_id = '$W1'")
  ins=$(AS $A "insert into public.documents (workspace_id, kind, party, amount, doc_date) values ('$W1', 'invoice', 'فحص صلاحية', 1.234, current_date) returning 'inserted'")
  [ "$vis" = "$tot" ] && [ "$bvis" = "0" ] && [ "$ins" = "inserted" ] || fail "الصلاحيات بعد $stage: علي يشوف $vis من $tot، مساحة ب تشوف $bvis، إضافة: $ins"
  ok "الصلاحيات بعد $stage: صاحب المساحة يشوف $vis/$tot ويقدر يضيف، والمساحة الثانية تشوف 0"
}
PERM "5.2"
# 5.3.4: موظف محدود (كهرباء وماء بس) في مساحة أ، عشان نفحص تقارير 5.2 بصلاحيته بعد التراجع
C=33333333-3333-3333-3333-333333333333
psql $H -U supabase_admin -d postgres -qc "insert into auth.users (id, email, aud, role) values ('$C','c@t.om','authenticated','authenticated')" \
  -c "insert into public.members (workspace_id, user_id, role, perms) values ('$W1', '$C', 'editor', '{\"services\":[\"utilities\"],\"upload\":false,\"edit\":false}')" >/dev/null

# 3) نسخة احتياطية حقيقية لبيانات القاعدة قبل التحديث، مع وقتها
DUMP_AT=$(Q -c "select to_char(now() at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
docker exec dbtest pg_dump -U supabase_admin -d postgres --data-only --disable-triggers -t public.workspaces -t public.members -t public.properties -t public.units -t public.documents -t public.doc_keys -f /tmp/pre53.sql
ok "نسخة احتياطية قبل التحديث ($(docker exec dbtest du -h /tmp/pre53.sql | cut -f1)) وقتها $DUMP_AT"

# 4) تطبيق 5.3
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
# 5.3.5: لقطة كاملة على 5.3.4 (كل الأعمدة المالية والربط والملف) ثم ترقية 5.3.4 ← 5.3.5 ومقارنة سطر سطر
FCOLS="id,amount,paid_amount,balance_due,rounding_amount,net_amount,vat_amount,currency,currency_confirmed,reviewed,review_reasons,pay_role,prepaid_ref,orig_created_at,linked_id,link_note,link_issue,category_id,image_path,img_hash"
FSNAP() { Q -c "create schema if not exists mt" -c "drop table if exists mt.snap_$1" -c "create table mt.snap_$1 as select $FCOLS from public.documents" -c "drop table if exists mt.keys_$1" -c "create table mt.keys_$1 as select workspace_id, key, document_id from public.doc_keys"; }
FDIFF() { Q -c "select coalesce(string_agg(x, ' ; '), '') from (select coalesce(a.id, b.id)::text || ':' || (select string_agg(k, ',') from jsonb_each(to_jsonb(a)) e(k, v) where v is distinct from to_jsonb(b) -> k) as x
  from mt.snap_$1 a full join (select $FCOLS from public.documents) b on a.id = b.id where a is distinct from b) z"; }
KDIFF() { Q -c "select count(*) from ((select workspace_id, key, document_id from mt.keys_$1 except select workspace_id, key, document_id from public.doc_keys) union all (select workspace_id, key, document_id from public.doc_keys except select workspace_id, key, document_id from mt.keys_$1)) z"; }
FSNAP 534
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261229000001_v535.sql
# التغيير الوحيد المسموح: نص الربط القديم (5.2) اللي يكشف مستند خدمة ثانية يصير عام، والأصل محفوظ حرفياً في v535_link_backup
NRED=$(Q -c "select count(*) from public.v535_link_backup")
D534=$(Q -c "select coalesce(string_agg(d.id::text || ':' || (select string_agg(k, ',') from jsonb_each(to_jsonb(a)) e(k, v) where v is distinct from to_jsonb(b) -> k), ' ; '), '')
  from mt.snap_534 a join (select $FCOLS from public.documents) b on a.id = b.id join public.documents d on d.id = a.id left join public.documents l on l.id = d.linked_id left join public.v535_link_backup k on k.document_id = a.id
  where a is distinct from b and not (
    (to_jsonb(a) - 'link_note' - 'link_issue') = (to_jsonb(b) - 'link_note' - 'link_issue') and k.document_id is not null
    and k.link_note is not distinct from a.link_note and k.link_issue is not distinct from a.link_issue
    and (b.link_note is not distinct from a.link_note or b.link_note = 'مربوط بـ' || public.kind_ar(l.kind))
    and (b.link_issue is not distinct from a.link_issue or b.link_issue = 'ربطته بعقد حسب اسم المستأجر، تأكد منه'))")
NCH=$(Q -c "select count(*) from mt.snap_534 a join (select $FCOLS from public.documents) b on a.id = b.id where a is distinct from b")
[ -z "$D534" ] && [ "$(KDIFF 534)" = "0" ] && [ "$(Q -c "select count(*) from mt.snap_534")" = "$(Q -c "select count(*) from public.documents")" ] || fail "ترقية 5.3.4 ← 5.3.5 غيّرت بيانات غير نص الربط: $D534"
ok "ترقية 5.3.4 ← 5.3.5: $NCH مستند تغيّر فيه نص الربط القديم بس (يكشف مستأجر/عقد لموظف خدمة ثانية) إلى نص عام، والأصل محفوظ ($NRED سطر في v535_link_backup)؛ ولا مستند انحذف أو انضاف"
ok "ترقية 5.3.4 ← 5.3.5: كل الأعمدة (المبلغ، المدفوع، المتبقي، التقريب، الصافي، الضريبة، العملة وتأكيدها، المراجعة وأسبابها، دور الدفع، المرجع المسبق، تاريخ الإنشاء الأصلي، الربط ونصوصه، التصنيف، الملف وبصمته) ومفاتيح التكرار بدون أي تغيير"

[ "$(DH)" = "$D0" ] || fail "التحديث غيّر بيانات المستندات"
ok "التحديث ما غيّر ولا مستند (نفس البصمة)"
[ "$(Q -c "select count(*) from public.documents")" = "$N0" ] || fail "العدد تغيّر"
CONF=$(Q -c "select count(*) from public.v53_key_report where note = 'conflict'")
[ "$CONF" = "2" ] || fail "تقرير التعارضات: $CONF"
ok "تقرير إعادة بناء المفاتيح سجّل التعارضين المتعمدين بدون ما يوقف التحديث: $(Q -c "select string_agg(note || ' ' || coalesce(key, ''), ' ; ') from public.v53_key_report where note <> 'conflict'")"
[ "$(Q -c "select count(*) from public.doc_keys where key like 'inv|%' or key like 'inv0|%' or key like 'rc0|%'")" = "0" ] || fail "مفاتيح قديمة باقية"
INV2_FIRST=$(Q -c "select count(*) from public.doc_keys where key like 'inv2|%'")
[ "$INV2_FIRST" -ge 1200 ] || fail "مفاتيح inv2 ناقصة"
ok "مفاتيح 5.3 انبنت ($INV2_FIRST مفتاح)"
[ "$(RS)" = "$R0" ] && ok "جدول الإيجار نفسه قبل وبعد (بيانات بنفس العملة وبدون إلغاء)" || fail "جدول الإيجار تغيّر"
PERM "تطبيق 5.3"

# 4ب) كتابة بيانات جديدة في 5.3 (عن طريق المستخدم، بصلاحياته): فاتورتين بنفس الرقم والمبلغ من موردين مختلفين، مرتجع، عملة غير مؤكدة
# AS يرجع عن المعاملة؛ نكتبها فعلياً
psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 <<SQL >/dev/null
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"$A","role":"authenticated"}', false);
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values ('$W1', 'invoice', 'NEW-500', 'مورد الشمال', '2026-12-20', 500);
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount) values ('$W1', 'invoice', 'NEW-500', 'مورد الجنوب', '2026-12-21', 500);
insert into public.documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, doc_date, amount, vat_amount) values ('$W1', 'invoice', 'credit_note', 'NEW-CN', 'NEW-500', 'مورد الشمال', '2026-12-22', -21, -1);
insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency_confirmed) values ('$W1', 'invoice', 'NEW-UNC', 'مورد مجهول', '2026-12-23', 70, false);
SQL
[ "$(Q -c "select count(*) from public.documents where doc_no like 'NEW-%'")" = "4" ] || fail "بيانات 5.3 ما انكتبت"
ok "انكتبت بيانات 5.3: فاتورتين NEW-500 من موردين مختلفين (مقبولة في 5.3)، مرتجع، وعملة غير مؤكدة"
N1=$(Q -c "select count(*) from public.documents"); D1=$(DH); D1X=$(DHX)
KOLD() { Q -c "select md5(string_agg(k.workspace_id || k.key || k.document_id, '|' order by k.workspace_id, k.key)) from public.doc_keys k join public.documents d on d.id = k.document_id where d.created_at < '$DUMP_AT'"; }

# 5.3.4: مشغل موقف عمداً قبل التراجع (مثلاً المدير أوقفه): لازم يبقى موقف بعد التراجع وبعد إعادة الترقية
psql $H -U postgres -d postgres -qc "alter table public.documents disable trigger documents_activity"
TRG() { Q -c "select string_agg(tgname || '=' || tgenabled::text, ',' order by tgname) from pg_trigger where tgrelid = 'public.documents'::regclass and not tgisinternal"; }
# 5) تراجع كامل بعد كتابة بيانات 5.3 (ينفّذه postgres: مالك الجداول بدون صلاحية superuser)
[ "$(Q -c "select rolsuper from pg_roles where rolname = current_user")" = "f" ] || fail "التراجع لازم يتجرب بدور مو superuser"
FSNAP c1
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/rollback/20261229000001_v535_down.sql
psql $H -U postgres -v ON_ERROR_STOP=1 -q -f supabase/rollback/20261226000001_v53_down.sql
ok "التراجع اشتغل بدور مالك الجداول بدون superuser (postgres)، و DISABLE TRIGGER USER مسموح للمالك"

[ "$(Q -c "select count(*) from public.documents")" = "$N1" ] || fail "التراجع حذف مستندات"
[ "$(DHX)" = "$D1X" ] || fail "التراجع غيّر بيانات المستندات"
ok "التراجع ما حذف ولا غيّر أي مبلغ أو حقل ($N1، منها 4 انكتبت في 5.3)"
LIM="من نسخة 5.3: تقارير 5.2 ما تحسب هذا المستند صح، لا تعتمدها فيه"
LM=$(Q -c "select string_agg(doc_no || ':' || needs_review, ',' order by doc_no) from public.documents where '$LIM' = any (review_reasons)")
[ "$LM" = "NEW-CN:true,NEW-UNC:true" ] || fail "علامة «تقارير 5.2 محدودة» ($LM)"
[ "$(Q -c "select count(*) from public.ledger where id in (select id from public.documents where doc_no in ('NEW-CN', 'NEW-UNC'))")" = "0" ] || fail "المرتجع/العملة غير المؤكدة باقية في دفتر 5.2"
[ "$(Q -c "select count(*) from public.documents where '$LIM' = any (review_reasons) and doc_no not like 'NEW-%'")" = "0" ] || fail "علامة على مستندات 5.2 القديمة"
ok "تقارير 5.2 محمية: المرتجع والعملة غير المؤكدة معلّمة «تحتاج مراجعة» بسبب واضح، وطالعة من دفتر 5.2، والمستندات القديمة ما تأثرت ($(Q -c "select string_agg(note, ' ; ') from public.v53_rollback_report where note like 'limited_52%'"))"
[ "$(KOLD)" = "$K0" ] || fail "مفاتيح المستندات القديمة ما رجعت مثل 5.2"
ok "مفاتيح التكرار للمستندات القديمة رجعت مثل 5.2 بالضبط"
RC=$(Q -c "select count(*) from public.v53_rollback_report where note like 'conflict:%' and document_id = (select id from public.documents where doc_no = 'NEW-500' and party = 'مورد الجنوب')")
[ "$RC" = "1" ] || fail "تعارض الفاتورة الثانية ما انكتب في تقرير التراجع ($RC)"
ok "التعارض موثق في v53_rollback_report: فاتورة «مورد الجنوب» محفوظة بدون مفتاح 5.2 ($(Q -c "select string_agg(note || '=' || coalesce(key, ''), ' ; ') from public.v53_rollback_report where note not like 'conflict:%'"))"
[ "$(Q -c "select amount from public.documents where doc_no = 'NEW-CN'")" = "21.000" ] || fail "المرتجع تغيّر"
[ "$(RS)" = "$R0" ] || fail "جدول الإيجار ما رجع مثل 5.2"
E=$(Q -c "select count(*) from pg_proc where proname in ('documents_v53', 'rent_rows', 'rent_schedule_asof', 'dup_amount_prev', 'vendor_key', 'same_vendor', 'legacy_currency_candidates')")
[ "$E" = "0" ] || fail "دوال 5.3 باقية ($E)"
RR=$(AS $B "select count(*) from public.v53_rollback_report" 2>&1 || true)
[[ "$RR" == *"permission denied"* ]] && ok "تقرير التراجع مقفول عن المستخدمين" || fail "تقرير التراجع مكشوف ($RR)"
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "insert into public.documents (workspace_id, kind, doc_no, party, amount) select '$W1', 'invoice', 'INV-1', 'مورد ثاني', amount from public.documents where doc_no = 'INV-1' and workspace_id = '$W1'" 2>&1 || true)
[[ "$R" == *PT409* ]] || fail "سلوك التكرار القديم ما رجع ($R)"
ok "سلوك 5.2 رجع (نفس الرقم والمبلغ من مورد ثاني ينرفض مثل قبل)"
# 5.3.5: رسالة التكرار بعد التراجع ما تكشف مستند في خدمة ما يشوفها الموظف (لا رقمه ولا مبلغه ولا معرّفه في DETAIL)
DSTAFF=44444444-4444-4444-4444-444444444444
psql $H -U supabase_admin -d postgres -qc "insert into auth.users (id, email, aud, role) values ('$DSTAFF','d@t.om','authenticated','authenticated') on conflict do nothing" \
  -c "insert into public.members (workspace_id, user_id, role, perms) values ('$W1', '$DSTAFF', 'editor', '{\"services\":[\"utilities\"],\"upload\":true,\"edit\":true}') on conflict do nothing" \
  >/dev/null
# فاتورة (خدمة الفواتير، محجوبة عن موظف الكهرباء) يرفعها المالك على 5.2 بصورة لها بصمة
psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "insert into public.documents (workspace_id, kind, doc_no, party, amount, img_hash) values ('$W1', 'invoice', 'MT-SECRET-77', 'مورد محجوب', 777.125, 'mt-hidden-hash')" >/dev/null
HID=$(Q -c "select id || ' ' || doc_no || ' ' || amount from public.documents where img_hash = 'mt-hidden-hash'")
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$DSTAFF\",\"role\":\"authenticated\"}', false)" -c "insert into public.documents (workspace_id, kind, account_no, bill_month, amount, img_hash) values ('$W1', 'electricity', 'MT-E', '2026-01-01', 1, 'mt-hidden-hash')" 2>&1 || true)
set -- $HID
[[ "$R" == *PT409* ]] && [[ "$R" != *"$1"* ]] && [[ "$R" != *"$2"* ]] && [[ "$R" != *DETAIL* ]] || fail "رسالة التكرار بعد التراجع تكشف مستند محجوب ($R)"
ok "بعد التراجع: موظف الكهرباء يرفع صورة مكررة لفاتورة محجوبة عنه → رفض «مكرر» برسالة عامة، بدون رقمها ($2) ولا مبلغها ولا معرّفها (DETAIL)"
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "insert into public.documents (workspace_id, kind, doc_no, party, amount, img_hash) values ('$W1', 'invoice', 'MT-OWN', 'x', 1, 'mt-hidden-hash')" 2>&1 || true)
[[ "$R" == *PT409* ]] && [[ "$R" == *DETAIL* ]] || fail "المالك ما وصلته رسالة 5.2 الكاملة ($R)"
ok "المالك (يشوف المستند) يوصله رد 5.2 الكامل مثل قبل (التطبيق يفتح المستند الموجود من DETAIL)"
psql $H -U supabase_admin -d postgres -qc "delete from public.members where user_id = '$DSTAFF'" -c "delete from public.documents where img_hash = 'mt-hidden-hash'" >/dev/null
LC=$(AS $C "select count(*) from public.v53_limited_52" 2>&1); LA=$(AS $A "select count(*) from public.v53_limited_52" 2>&1)
[ "$LC" = "0" ] && [ "$LA" -ge 1 ] || fail "قائمة المحدود: الموظف $LC والمالك $LA"
ok "قائمة «تقارير 5.2 محدودة»: الموظف المحدود ما يشوف سطور مستندات محجوبة عنه ($LC)، والمالك يشوفها ($LA)"
PERM "التراجع"
# 5.3.4: تقارير 5.2 نفسها بصلاحية المستخدم بعد التراجع (المالك، الموظف المحدود، ومساحة ثانية)
LEDGER_CHECK() {
  local cyc="$1" lim exp got gotc expc gotb err
  lim=$(Q -c "select string_agg(d.doc_no, ',' order by d.doc_no) from public.v53_limited_52 l join public.documents d on d.id = l.document_id" 2>&1)
  exp=$(Q -c "select count(*) from public.documents d where d.workspace_id = '$W1' and d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null and d.id not in (select document_id from public.v53_limited_52)" 2>&1)
  got=$(AS $A "select count(*) from public.ledger where workspace_id = '$W1'" 2>&1)
  expc=$(Q -c "select count(*) from public.documents d where d.workspace_id = '$W1' and d.kind in ('electricity', 'water') and d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null and d.amount is not null and d.id not in (select document_id from public.v53_limited_52)" 2>&1)
  gotc=$(AS $C "select count(*) from public.ledger where workspace_id = '$W1'" 2>&1)
  gotb=$(AS $B "select count(*) from public.ledger where workspace_id = '$W1'" 2>&1)
  [ "$got" = "$exp" ] && [ "$gotc" = "$expc" ] && [ "$gotb" = "0" ] || fail "دفتر 5.2 بعد التراجع $cyc: المالك $got/$exp، الموظف $gotc/$expc، مساحة ثانية $gotb"
  ok "دفتر 5.2 بعد التراجع $cyc يشتغل بصلاحية المستخدم: المالك $got (من غير المحدود: $lim)، الموظف المحدود $gotc (كهرباء وماء بس)، المساحة الثانية 0"
  for v in "select count(*) from public.alerts" "select count(*) from public.rent_schedule" "select count(*) from public.my_workspaces_summary()" "select count(*) from public.documents"; do
    err=$(AS $A "$v" 2>&1); [[ "$err" =~ ^[0-9]+$ ]] || fail "تقرير 5.2 ($v) بعد التراجع $cyc: $err"
    err=$(AS $C "$v" 2>&1); [[ "$err" =~ ^[0-9]+$ ]] || fail "تقرير 5.2 للموظف ($v) بعد التراجع $cyc: $err"
  done
  ok "تقارير 5.2 اللي يقراها تطبيقه (التنبيهات، جدول الإيجار، ملخص المساحات، المستندات) تشتغل للمالك والموظف بعد التراجع $cyc"
  for t in v53_rollback_report v53_key_report; do
    for u in $A $C $B; do err=$(AS $u "select count(*) from public.$t" 2>&1 || true); [[ "$err" == *"permission denied"* ]] || fail "التقرير الإداري $t مكشوف للمستخدم $u ($err)"; done
  done
  [ "$(AS $B "select count(*) from public.v53_limited_52" 2>&1)" = "0" ] || fail "قائمة المحدود مكشوفة لمساحة ثانية"
  ok "التقارير الإدارية (v53_rollback_report و v53_key_report) مقفولة عن المالك والموظف والمساحة الثانية، وقائمة المحدود يشوفها عضو المساحة بس"
}
LEDGER_CHECK 1
T1=$(TRG)
[[ "$T1" == *"documents_activity=D"* ]] && [ "$(echo "$T1" | tr ',' '\n' | grep -c '=D')" = "1" ] || fail "حالة المشغلات بعد التراجع: $T1"
ok "حالة المشغلات رجعت مثل ما كانت: documents_activity موقف مثل قبل، والباقي شغال ($T1)"
[ "$(Q -c "select count(distinct cycle) || ':' || min(cycle) from public.v53_rollback_report" 2>&1)" = "1:1" ] || fail "رقم الدورة في تقرير التراجع"
# تعديل المستند المتعارض وهو على 5.2: ينرفض كـ«مكرر» بدون ما يتغير شي (موثق)، ومراجعة المستند المعلّم تنقبل
SOUTH=$(Q -c "select id from public.documents where doc_no = 'NEW-500' and party = 'مورد الجنوب'")
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "update public.documents set description = 'تعديل على 5.2' where id = '$SOUTH'" 2>&1 || true)
[[ "$R" == *PT409* ]] && [ -z "$(Q -c "select description from public.documents where id = '$SOUTH'")" ] || fail "تعديل المتعارض على 5.2 ($R)"
ok "تعديل الفاتورة المتعارضة على 5.2 ينرفض «مكرر» وما يتغير فيها شي (موثق في التقرير)"
psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "update public.documents set reviewed = true where doc_no = 'NEW-UNC'" >/dev/null
ok "المستخدم راجع مستند معلّم وهو على 5.2 (NEW-UNC)"

# 6) تطبيق 5.3 مرة ثانية بعد التراجع
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261229000001_v535.sql
# 5.3.5: بعد الدورة 5.2 ← 5.3.5: كل الأعمدة رجعت مثل ما كانت قبل التراجع، ما عدا المستندات اللي عدّلناها عمداً وهي على 5.2
DC1=$(FDIFF c1 | tr ';' '\n' | grep -v "^ *$(Q -c "select id from public.documents where doc_no = 'NEW-UNC'"):reviewed\(,review_reasons\)\?$" | tr -d ' ' | tr '\n' ' ' || true)
[ -z "${DC1// /}" ] && [ "$(KDIFF c1)" = "0" ] || fail "الدورة الأولى 5.3.5 ← 5.2 ← 5.3.5 غيّرت: $DC1"
ok "دورة 5.3.5 ← 5.2 ← 5.3.5 (1): كل الأعمدة المالية والربط والملف ومفاتيح التكرار مطابقة، والفرق الوحيد مراجعة NEW-UNC اللي سويناها على 5.2"

[ "$(DH)" = "$D1" ] && [ "$(Q -c "select count(*) from public.documents")" = "$N1" ] || fail "التطبيق الثاني غيّر البيانات"
[ "$(Q -c "select count(*) from public.documents where '$LIM' = any (review_reasons)")" = "0" ] || fail "علامة 5.2 باقية بعد إعادة الترقية"
[ "$(Q -c "select string_agg(doc_no || ':' || reviewed, ',' order by doc_no) from public.documents where doc_no in ('NEW-CN', 'NEW-UNC')")" = "NEW-CN:false,NEW-UNC:true" ] || fail "حالة المراجعة بعد إعادة الترقية"
ok "إعادة الترقية شالت علامة 5.2 ورجّعت البيانات بنفس البصمة، ومراجعة المستخدم على 5.2 انحفظت"
psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "update public.documents set description = 'تعديل بعد إعادة الترقية' where id = '$SOUTH'" >/dev/null
[ "$(Q -c "select description from public.documents where id = '$SOUTH'")" = "تعديل بعد إعادة الترقية" ] || fail "تعديل المتعارض بعد إعادة الترقية"
psql $H -U postgres -d postgres -qc "update public.documents set description = null where id = '$SOUTH'"
ok "بعد إعادة الترقية الفاتورة المتعارضة تنعدل عادي (5.3 يفرّق بين الموردين)"
NK=$(Q -c "select count(distinct document_id) from public.doc_keys where key like 'inv2|%' and document_id in (select id from public.documents where doc_no = 'NEW-500')")
[ "$NK" = "2" ] || fail "الفاتورتين ما رجع لهم مفتاح 5.3 ($NK)"
[ "$(Q -c "select count(*) from public.v53_key_report where note = 'conflict' and document_id in (select id from public.documents where doc_no like 'NEW-%')")" = "0" ] || fail "تعارض غير متوقع بعد إعادة الترقية"
[ "$(Q -c "select count(*) from public.documents where doc_no = 'NEW-UNC' and not currency_confirmed")" = "1" ] || fail "العملة غير المؤكدة ضاعت"
ok "إعادة الترقية: البيانات نفسها، والفاتورتين لهم مفاتيح 5.3 بدون تعارض، والعملة غير المؤكدة باقية"
PERM "إعادة الترقية"
[[ "$(TRG)" == *"documents_activity=D"* ]] || fail "المشغل الموقف انشغل بعد إعادة الترقية ($(TRG))"
ok "بعد إعادة الترقية المشغل الموقف باقي موقف"

# 6ب) 5.3.4: دورة ثانية كاملة (تراجع ← ترقية) مع تغيير عملة ومراجعة بينهم، وتقرير منفصل لكل دورة
AU() { psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "$1" >/dev/null; }
AU "update public.documents set currency_confirmed = true where doc_no = 'NEW-UNC'"
AU "update public.documents set reviewed = true where doc_no = 'NEW-CN'"
FULL() { Q -c "select md5(string_agg(t::text, '|' order by t.id)) from public.documents t"; }
F2=$(FULL); K2=$(KH); N2=$(Q -c "select count(*) from public.documents")
FSNAP c2
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/rollback/20261229000001_v535_down.sql
psql $H -U postgres -v ON_ERROR_STOP=1 -q -f supabase/rollback/20261226000001_v53_down.sql
LEDGER_CHECK 2
L2=$(Q -c "select string_agg(d.doc_no, ',' order by d.doc_no) from public.v53_limited_52 l join public.documents d on d.id = l.document_id")
[ "$L2" = "NEW-CN" ] || fail "المحدود في الدورة 2 ($L2)"
[ "$(Q -c "select count(*) from public.ledger where id = (select id from public.documents where doc_no = 'NEW-UNC')")" = "1" ] || fail "NEW-UNC (عملته تأكدت بين الدورتين) باقي خارج دفتر 5.2"
[ "$(Q -c "select count(*) from public.documents where doc_no = 'NEW-UNC' and '$LIM' = any (review_reasons)")" = "0" ] || fail "NEW-UNC معلّم في الدورة 2"
ok "الدورة 2: المرتجع بس محدود، والفاتورة اللي تأكدت عملتها بين الدورتين رجعت لدفتر 5.2 بدون علامة"
C2=$(Q -c "select string_agg(note || '=' || coalesce(key, ''), ' ; ' order by note) from public.v53_rollback_report where cycle = 2 and document_id is null")
C1=$(Q -c "select string_agg(note || '=' || coalesce(key, ''), ' ; ' order by note) from public.v53_rollback_report where cycle = 1 and document_id is null")
[ -n "$C2" ] && [ -n "$C1" ] && [ "$(Q -c "select key from public.v53_rollback_report where cycle = 2 and note like 'limited_52:%' and document_id = (select id from public.documents where doc_no = 'NEW-CN')")" = "reviewed=true" ] \
  && [ "$(Q -c "select count(*) from public.v53_rollback_report where cycle = 2 and note like 'conflict:%'")" = "1" ] || fail "تقرير الدورة 2 ($C2)"
ok "تقرير منفصل لكل دورة — الدورة 1: $C1 — الدورة 2: $C2"
[[ "$(TRG)" == *"documents_activity=D"* ]] || fail "حالة المشغلات في الدورة 2"
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261229000001_v535.sql
DC2=$(FDIFF c2)
echo "  فروق الدورة 2 (متوقعة من تعديلات بين الدورتين): ${DC2:-لا شي}"

[ "$(FULL)" = "$F2" ] && [ "$(KH)" = "$K2" ] && [ "$(Q -c "select count(*) from public.documents")" = "$N2" ] || fail "إعادة الترقية الثانية ما رجعت كل حقول 5.3 ($(Q -c "select string_agg(doc_no || ':' || reviewed || ':' || array_to_string(review_reasons, '/'), ',') from public.documents where doc_no like 'NEW-%'"))"
ok "إعادة الترقية الثانية: كل حقل في كل مستند (الروابط، الأصول، العملة، المراجعة وأسبابها) ومفاتيح التكرار بنفس البصمة قبل الدورة 2 بالضبط"
psql $H -U postgres -d postgres -qc "alter table public.documents enable trigger documents_activity"

# 7) ممنوع استرجاع نسخة قديمة فوق أي بيانات: حذف سجل، تغيير عضو وعقار، وأصل تغيّر بعد النسخة
DUMPF=/tmp/claude-0/pre53-$$.sql; mkdir -p /tmp/claude-0; docker cp dbtest:/tmp/pre53.sql "$DUMPF" >/dev/null
psql $H -U postgres -d postgres -qc "delete from public.documents where doc_no = 'INV-7' and workspace_id = '$W1'" \
  -c "update public.members set display_name = 'اسم جديد بعد النسخة' where user_id = '$B'" -c "update public.properties set name = 'عمارة (اسم جديد)' where workspace_id = '$W1'" \
  -c "update public.documents set image_path = '$W1/changed.jpg', img_hash = 'changed-after-backup' where doc_no = 'INV-8' and workspace_id = '$W1'"
SNAP() { Q -c "select (select count(*) from public.documents) || '|' || (select string_agg(coalesce(display_name, '-'), ',' order by user_id) from public.members) || '|' || (select string_agg(name, ',' order by id) from public.properties) || '|' || (select img_hash from public.documents where doc_no = 'INV-8' and workspace_id = '$W1')"; }
S0=$(SNAP)
G=$(tools/db-restore.sh "$DUMPF" "$DUMP_AT" $H -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [[ "$G" != *RESTORED* ]] || fail "الحارس ما رفض الاسترجاع فوق بيانات موجودة ($G)"
[ "$(SNAP)" = "$S0" ] || fail "الاسترجاع المرفوض غيّر شي"
ok "الاسترجاع المرفوض ما كتب ولا سطر: المستند المحذوف ما رجع، والعضو والعقار والأصل المتغيّر بعد النسخة باقين على الأحدث (${G##*REFUSED: })"
G=$(tools/db-restore.sh /etc/hostname "$DUMP_AT" $H -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] || fail "قبل ملف مو نسخة"

# 8) الاسترجاع في قاعدة نظيفة منفصلة، ثم ترقيتها وفحص مفاتيح inv2
H2="-h localhost -p 54330"
docker rm -f dbrestore >/dev/null 2>&1 || true
docker run -d --name dbrestore -e POSTGRES_PASSWORD=postgres -p 54330:5432 supabase/postgres:17.11.0.004 >/dev/null
for i in $(seq 1 60); do pg_isready $H2 -q && break; sleep 1; done; sleep 4
until psql $H2 -U supabase_admin -d postgres -qtc 'select 1' >/dev/null 2>&1; do sleep 1; done
psql $H2 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f tests/bootstrap.sql
for f in supabase/migrations/*.sql; do [[ "$f" == *v53* ]] && continue; psql $H2 -U postgres -v ON_ERROR_STOP=1 -q -1 -f "$f" 2>/dev/null; done
psql $H2 -U supabase_admin -d postgres -qc "insert into auth.users (id, email, aud, role) values ('$A','a@t.om','authenticated','authenticated'),('$B','b@t.om','authenticated','authenticated')"
# 5.3.4: قبل الاسترجاع الصحيح، نتأكد من الحالات اللي لازم تنرفض بدون ولا سطر في القاعدة النظيفة
CNT2() { psql $H2 -U supabase_admin -d postgres -qAt -c "select (select count(*) from public.workspaces) + (select count(*) from public.documents) + (select count(*) from public.units) + (select count(*) from public.doc_keys) + (select count(*) from public.members)"; }
DIRT=$(psql $H2 -U supabase_admin -d postgres -qAt -c "select string_agg(c.relname, ',') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'platform_settings' and (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::int > 0")
[ -z "$DIRT" ] || fail "القاعدة النظيفة فيها بيانات من الترحيلات ($DIRT)"
# (أ) نسخة بأمر نظام وحذف جدول مدسوسين بعد الترويسة الصحيحة
EVIL=/tmp/claude-0/evil-$$.sql; rm -f /tmp/claude-0/pwned-$$
{ sed -n '1,25p' "$DUMPF"; echo "\\! touch /tmp/claude-0/pwned-$$"; echo "DROP TABLE public.units;"; sed -n '26,$p' "$DUMPF"; } > "$EVIL"
G=$(tools/db-restore.sh "$EVIL" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [ ! -e /tmp/claude-0/pwned-$$ ] && [ "$(CNT2)" = "0" ] && [ -n "$(psql $H2 -U supabase_admin -d postgres -qAt -c "select to_regclass('public.units')")" ] || fail "نسخة فيها أوامر مدسوسة انقبلت ($G)"
ok "نسخة بترويسة pg_dump صحيحة بس فيها أمر نظام وحذف جدول: انرفضت قبل أي تنفيذ (${G##*REFUSED: })"
# (ب) نسخة مقصوصة، و(ج) بصمة محفوظة ما تطابق
head -c $(( $(stat -c %s "$DUMPF") / 2 )) "$DUMPF" > "$EVIL"
G=$(tools/db-restore.sh "$EVIL" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [ "$(CNT2)" = "0" ] || fail "نسخة مقصوصة انقبلت ($G)"
cp "$DUMPF" "$EVIL"; echo "0000000000000000000000000000000000000000000000000000000000000000  x" > "$EVIL.sha256"
G=$(tools/db-restore.sh "$EVIL" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [ "$(CNT2)" = "0" ] || fail "نسخة ببصمة غلط انقبلت ($G)"; rm -f "$EVIL.sha256"
ok "النسخة المقصوصة والنسخة اللي بصمتها ما تطابق ملف البصمة: انرفضت بدون كتابة"
# (د) جدول ما كان الحارس يفحصه (الخدمات المخصصة) فيه سطر: لازم يرفض
psql $H2 -U supabase_admin -d postgres -qc "set session_replication_role = replica" -c "insert into public.categories (workspace_id, name) values (gen_random_uuid(), 'بقايا')" >/dev/null
G=$(tools/db-restore.sh "$DUMPF" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [[ "$G" == *categories* ]] && [ "$(CNT2)" = "0" ] || fail "الحارس ما شاف جدول الخدمات ($G)"
psql $H2 -U supabase_admin -d postgres -qc "delete from public.categories" >/dev/null
ok "الحارس يفحص كل جداول التطبيق: سطر واحد في جدول الخدمات يرفض الاسترجاع (${G##*REFUSED: })"
# (هـ) دور مو superuser (مثل Supabase المستضاف): رفض واضح من البداية، ولا سطر
G=$(tools/db-restore.sh "$DUMPF" "$DUMP_AT" $H2 -U postgres -d postgres 2>&1 || true)
[[ "$G" == *REFUSED* ]] && [[ "$G" == *superuser* ]] && [ "$(CNT2)" = "0" ] || fail "الاسترجاع بدور مو superuser ($G)"
ok "الاسترجاع بدور مالك الجداول بدون superuser: ينرفض بسبب واضح وبدون كتابة (ما ندّعي إنه يشتغل على Supabase المستضاف)"
# (و) فشل في نص المعاملة: سطر مكرر في بيانات المستندات بعد ما انكتبت جداول قبلها → ولا سطر يبقى
awk 'BEGIN{d=0} /^COPY public.documents /{print; d=1; next} d==1{print; print; d=2; next} {print}' "$DUMPF" > "$EVIL"
G=$(tools/db-restore.sh "$EVIL" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1 || true)
[[ "$G" != *RESTORED* ]] && [ "$(CNT2)" = "0" ] || fail "فشل نص الاسترجاع ترك بيانات ($G)"
ok "فشل في نص الاسترجاع (مستند مكرر بعد ما انكتبت المساحات والعقارات والوحدات): المعاملة كلها انلغت، صفر سطور ($(echo "$G" | grep -o 'duplicate key[^"]*' | head -1))"
# (ز) الكتابة المتزامنة: الحارس يقفل الجداول، فأي كتابة من جلسة ثانية تنتظر (وتنقطع بمهلة القفل)
( psql $H2 -U supabase_admin -d postgres -qAt -1 -v ON_ERROR_STOP=1 -v dump_at="$DUMP_AT" -f tools/db-restore-guard.sql -c "select pg_sleep(4)" >/dev/null 2>&1 ) &
GP=$!; sleep 1.5
W=$(psql $H2 -U supabase_admin -d postgres -qAt -c "set lock_timeout = '1s'" -c "update public.workspaces set name = name" 2>&1 || true)
wait $GP || true
[[ "$W" == *"lock timeout"* ]] || fail "الكتابة المتزامنة ما انمنعت وقت الحارس ($W)"
ok "وقت الاسترجاع الجداول مقفولة: كتابة من جلسة ثانية انمنعت ($W)"
rm -f "$EVIL"
G=$(tools/db-restore.sh "$DUMPF" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1) || fail "الاسترجاع في قاعدة نظيفة انرفض ($G)"
[[ "$G" == *RESTORED* ]] || fail "الاسترجاع ($G)"
rm -f "$DUMPF"
Q2() { psql $H2 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
[ "$(Q2 -c "select count(*) from public.documents")" = "$N0" ] || fail "عدد المستندات بعد الاسترجاع"
[ "$(Q2 -c "select md5(string_agg(t::text, '|' order by t.id)) from (select $COLS from public.documents) t")" = "$D0" ] || fail "البيانات بعد الاسترجاع ما تطابق"
[ "$(Q2 -c "select md5(string_agg(workspace_id || key || document_id, '|' order by workspace_id, key)) from public.doc_keys")" = "$K0" ] || fail "مفاتيح 5.2 بعد الاسترجاع ما تطابق"
ok "استرجاع نسخة 5.2 في قاعدة نظيفة: $N0 مستند ومفاتيحها بنفس البصمة"
psql $H2 -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
psql $H2 -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261229000001_v535.sql
INV2_R=$(Q2 -c "select count(*) from public.doc_keys where key like 'inv2|%'")
CONF_R=$(Q2 -c "select count(*) from public.v53_key_report where note = 'conflict'")
[ "$INV2_R" = "$INV2_FIRST" ] && [ "$CONF_R" = "2" ] || fail "مفاتيح inv2 بعد ترقية النسخة المسترجعة: $INV2_R/$INV2_FIRST، تعارضات $CONF_R"
ok "ترقية النسخة المسترجعة: $INV2_R مفتاح inv2 (نفس الترقية الأولى) والتعارضين نفسهم موثقين"
W1=$(Q2 -c "select id from public.workspaces where name = 'مساحة أ'")
VIS=$(psql $H2 -U postgres -d postgres -qAt -c "begin" -c "set local role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true)" -c "select count(*) from public.documents where workspace_id = '$W1'" -c "rollback" | tail -1)
[ "$VIS" = "0" ] || fail "عزل المساحات بعد الاسترجاع"
ok "عزل المساحات سليم في القاعدة المسترجعة"
docker rm -f dbrestore >/dev/null 2>&1 || true
Q -c "drop schema if exists mt cascade"
echo MIGRATION_TEST_PASSED

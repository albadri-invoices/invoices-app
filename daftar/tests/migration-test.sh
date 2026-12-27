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

# 3) نسخة احتياطية حقيقية لبيانات القاعدة قبل التحديث، مع وقتها
DUMP_AT=$(Q -c "select to_char(now() at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
docker exec dbtest pg_dump -U supabase_admin -d postgres --data-only --disable-triggers -t public.workspaces -t public.members -t public.properties -t public.units -t public.documents -t public.doc_keys -f /tmp/pre53.sql
ok "نسخة احتياطية قبل التحديث ($(docker exec dbtest du -h /tmp/pre53.sql | cut -f1)) وقتها $DUMP_AT"

# 4) تطبيق 5.3
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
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

# 5) تراجع كامل بعد كتابة بيانات 5.3
psql $H -U postgres -v ON_ERROR_STOP=1 -q -f supabase/rollback/20261226000001_v53_down.sql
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
PERM "التراجع"
# تعديل المستند المتعارض وهو على 5.2: ينرفض كـ«مكرر» بدون ما يتغير شي (موثق)، ومراجعة المستند المعلّم تنقبل
SOUTH=$(Q -c "select id from public.documents where doc_no = 'NEW-500' and party = 'مورد الجنوب'")
R=$(psql $H -U postgres -d postgres -qAt -v VERBOSITY=verbose -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "update public.documents set description = 'تعديل على 5.2' where id = '$SOUTH'" 2>&1 || true)
[[ "$R" == *PT409* ]] && [ -z "$(Q -c "select description from public.documents where id = '$SOUTH'")" ] || fail "تعديل المتعارض على 5.2 ($R)"
ok "تعديل الفاتورة المتعارضة على 5.2 ينرفض «مكرر» وما يتغير فيها شي (موثق في التقرير)"
psql $H -U postgres -d postgres -qAt -v ON_ERROR_STOP=1 -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "update public.documents set reviewed = true where doc_no = 'NEW-UNC'" >/dev/null
ok "المستخدم راجع مستند معلّم وهو على 5.2 (NEW-UNC)"

# 6) تطبيق 5.3 مرة ثانية بعد التراجع
psql $H -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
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
G=$(tools/db-restore.sh "$DUMPF" "$DUMP_AT" $H2 -U supabase_admin -d postgres 2>&1) || fail "الاسترجاع في قاعدة نظيفة انرفض ($G)"
[[ "$G" == *RESTORED* ]] || fail "الاسترجاع ($G)"
rm -f "$DUMPF"
Q2() { psql $H2 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
[ "$(Q2 -c "select count(*) from public.documents")" = "$N0" ] || fail "عدد المستندات بعد الاسترجاع"
[ "$(Q2 -c "select md5(string_agg(t::text, '|' order by t.id)) from (select $COLS from public.documents) t")" = "$D0" ] || fail "البيانات بعد الاسترجاع ما تطابق"
[ "$(Q2 -c "select md5(string_agg(workspace_id || key || document_id, '|' order by workspace_id, key)) from public.doc_keys")" = "$K0" ] || fail "مفاتيح 5.2 بعد الاسترجاع ما تطابق"
ok "استرجاع نسخة 5.2 في قاعدة نظيفة: $N0 مستند ومفاتيحها بنفس البصمة"
psql $H2 -U postgres -v ON_ERROR_STOP=1 -q -1 -f supabase/migrations/20261226000001_v53.sql
INV2_R=$(Q2 -c "select count(*) from public.doc_keys where key like 'inv2|%'")
CONF_R=$(Q2 -c "select count(*) from public.v53_key_report where note = 'conflict'")
[ "$INV2_R" = "$INV2_FIRST" ] && [ "$CONF_R" = "2" ] || fail "مفاتيح inv2 بعد ترقية النسخة المسترجعة: $INV2_R/$INV2_FIRST، تعارضات $CONF_R"
ok "ترقية النسخة المسترجعة: $INV2_R مفتاح inv2 (نفس الترقية الأولى) والتعارضين نفسهم موثقين"
W1=$(Q2 -c "select id from public.workspaces where name = 'مساحة أ'")
VIS=$(psql $H2 -U postgres -d postgres -qAt -c "begin" -c "set local role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$B\",\"role\":\"authenticated\"}', true)" -c "select count(*) from public.documents where workspace_id = '$W1'" -c "rollback" | tail -1)
[ "$VIS" = "0" ] || fail "عزل المساحات بعد الاسترجاع"
ok "عزل المساحات سليم في القاعدة المسترجعة"
docker rm -f dbrestore >/dev/null 2>&1 || true
echo MIGRATION_TEST_PASSED

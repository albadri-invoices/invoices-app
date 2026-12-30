#!/bin/bash
# اختبارات قاعدة البيانات (5.3.6، P0.6-05). المشغّل ما يعتمد على علامة النجاح وحدها:
# المجموعة PASS بس إذا كل هذي صحيحة مع بعض:
#   الملف موجود، psql رجع 0، السجل مو فاضي، ما فيه ولا سطر FAIL ولا ERROR، علامة النهاية موجودة مرة وحدة وهي آخر سطر،
#   وعدد «ok - » يساوي على الأقل العدد المتوقع للمجموعة.
# أي شي غير كذا = FAIL (مفقود، SKIP، ناقص، فشل سابق قبل العلامة، فشل psql…). وفشل تجهيز القاعدة = BLOCKED.
# الخروج: 0 بس إذا كل المجموعات الإلزامية PASS وعددها كامل وما فيه FAIL ولا SKIP ولا BLOCKED ولا سطر فشل. غير كذا 1 (أو 2 لو BLOCKED).
#
# متغيرات:
#   OUT=<مجلد>                سجلات كاملة (افتراضياً مجلد مؤقت)
#   DB_TEST_INTENTIONAL_FAIL=1  يضيف ملف فشل متعمد (لازم يطلع الخروج غير صفري)
#   DB_TEST_NO_RESET=1          يستخدم القاعدة الحالية بدون إعادة إنشاء (لاختبارات المشغّل نفسه)
#   PSQL=<أمر>                  بديل psql (لاختبارات المشغّل: محاكاة خروج غير صفري)
# وضع الحكم لوحده (لاختبار المشغّل على سجل جاهز):
#   run-db-tests.sh --judge <سجل> <علامة> <العدد المتوقع> <كود خروج psql>
set -euo pipefail

# judge <log> <marker> <min_ok> <rc>  → يطبع السبب ويرجع 0 (PASS) أو 1 (FAIL)
judge() {
  local log=$1 marker=$2 min=$3 rc=$4 oks fails errs markers last why=()
  [ "$rc" = "0" ] || why+=("psql_exit=$rc")
  if [ ! -s "$log" ]; then why+=("empty_log"); echo "${why[*]}"; return 1; fi
  oks=$(grep -c 'ok - ' "$log" || true)
  fails=$(grep -cE '(^|[^A-Za-z_])FAIL( -|:| )' "$log" || true)
  errs=$(grep -cE '(^|: )ERROR: ' "$log" || true)
  markers=$(grep -cx "$marker" "$log" || true)
  last=$(grep -v '^[[:space:]]*$' "$log" | tail -1)
  [ "$fails" -eq 0 ] || why+=("fail_lines=$fails")
  [ "$errs" -eq 0 ] || why+=("error_lines=$errs")
  [ "$markers" -eq 1 ] || why+=("marker_count=$markers")
  [ "$last" = "$marker" ] || why+=("marker_not_last")
  [ "$oks" -ge "$min" ] || why+=("ok=$oks<expected=$min")
  echo "ok=$oks fail_lines=$fails error_lines=$errs marker_count=$markers exit=$rc${why:+ REASONS: ${why[*]}}"
  [ ${#why[@]} -eq 0 ]
}

if [ "${1:-}" = "--judge" ]; then
  judge "$2" "$3" "$4" "$5" && { echo "JUDGE PASS"; exit 0; } || { echo "JUDGE FAIL"; exit 1; }
fi

cd "$(dirname "$0")/.."
export PGPASSWORD=postgres
OUT="${OUT:-$(mktemp -d)}"; mkdir -p "$OUT"
PSQL="${PSQL:-psql}"
PASS=0; FAIL=0; SKIP=0; BLOCKED=0; OKS=0; FAILS=0; RAN=0
H="-h localhost -p 54329 -d postgres -X"

# المجموعات الإلزامية: اسم | ملف | علامة | أقل عدد «ok - » متوقع
SUITES=(
  "db_test|tests/db_test.sql|ALL_DB_TESTS_PASSED|200"
  "db_p04_test|tests/db_p04_test.sql|P04_PASSED|51"
  "db_p05_test|tests/db_p05_test.sql|P05_PASSED|42"
  "rent_reference|tests/rent_reference.sql|RENT_REFERENCE_DONE|8"
)
SUITES+=("db_p06_test|tests/db_p06_test.sql|P06_PASSED|${DB_P06_MIN:-27}")
EXPECTED=${#SUITES[@]}

if [ "${DB_TEST_NO_RESET:-0}" != "1" ]; then
  if ! ./tests/reset-db.sh > "$OUT/reset.log" 2>&1 || ! grep -qx DB_READY "$OUT/reset.log"; then
    echo "BLOCKED reset-db (see $OUT/reset.log)"; tail -5 "$OUT/reset.log" || true
    echo "DB_TESTS_RESULT PASS=0 FAIL=0 SKIP=0 BLOCKED=1 EXPECTED_SUITES=$EXPECTED RAN=0"; exit 2
  fi
fi
users() {
  if ! $PSQL $H -U supabase_admin -v ON_ERROR_STOP=1 -q -c "insert into auth.users (id, email, aud, role) values $1 on conflict do nothing" > "$OUT/users.log" 2>&1; then
    echo "BLOCKED test users (see $OUT/users.log)"; BLOCKED=$((BLOCKED + 1))
  fi
}

run() {
  local name=$1 file=$2 marker=$3 min=$4 log="$OUT/$1.log" rc verdict
  if [ ! -f "$file" ]; then
    # ملف إلزامي مفقود = فشل، مو تخطي
    echo "FAIL $name (mandatory file missing: $file)"; FAIL=$((FAIL + 1)); SKIP=$((SKIP + 1)); return 0
  fi
  RAN=$((RAN + 1))
  set +e
  $PSQL $H -U postgres -v ON_ERROR_STOP=1 -o /dev/null -f "$file" > "$log" 2>&1
  rc=$?
  set -e
  local oks fails
  oks=$(grep -c 'ok - ' "$log" || true); fails=$(grep -cE '(^|[^A-Za-z_])FAIL( -|:| )' "$log" || true)
  OKS=$((OKS + oks)); FAILS=$((FAILS + fails))
  # العرض بس (النتيجة من judge على السجل الكامل، مو من هالعرض)
  sed -E "s#^psql:$file:[0-9]+: (NOTICE:  )?##" "$log" | grep -v '^CONTEXT\|^PL/pgSQL\|^SQL statement\|^LINE\|^ *\^' || true
  if verdict=$(judge "$log" "$marker" "$min" "$rc"); then
    echo "PASS $name ($verdict, marker=$marker)"; PASS=$((PASS + 1))
  else
    echo "FAIL $name ($verdict)"; FAIL=$((FAIL + 1))
  fi
}

ALLUSERS="('88888888-8888-8888-8888-888888888881','p6a@test.om','authenticated','authenticated'),('88888888-8888-8888-8888-888888888882','p6b@test.om','authenticated','authenticated'),('11111111-1111-1111-1111-111111111111','ali@test.om','authenticated','authenticated'),('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('33333333-3333-3333-3333-333333333333','omar@test.om','authenticated','authenticated'),('44444444-4444-4444-4444-444444444444','rina@test.om','authenticated','authenticated'),('55555555-5555-5555-5555-555555555555','suha@test.om','authenticated','authenticated'),('66666666-6666-6666-6666-666666666666','nada@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777771','ut@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777772','rc@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777773','rn@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777774','cs@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777775','gone@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777776','chg@test.om','authenticated','authenticated')"
# المستخدمين التجريبيين قبل كل مجموعة (بعض المجموعات تحذف مستخدمين في آخرها)
for s in "${SUITES[@]}"; do IFS='|' read -r n f m c <<< "$s"; users "$ALLUSERS"; run "$n" "$f" "$m" "$c"; done
if [ "${DB_TEST_INTENTIONAL_FAIL:-0}" = "1" ]; then
  EXPECTED=$((EXPECTED + 1)); run db_intentional_fail tests/db_intentional_fail.sql INTENTIONAL_PASSED 1
fi

echo "DB_TESTS_RESULT PASS=$PASS FAIL=$FAIL SKIP=$SKIP BLOCKED=$BLOCKED ASSERT_OK=$OKS ASSERT_FAIL_LINES=$FAILS EXPECTED_SUITES=$EXPECTED RAN=$RAN LOGS=$OUT"
[ "$BLOCKED" -eq 0 ] || exit 2
[ "$FAIL" -eq 0 ] && [ "$SKIP" -eq 0 ] && [ "$FAILS" -eq 0 ] && [ "$PASS" -eq "$EXPECTED" ] && [ "$RAN" -eq "$EXPECTED" ] || exit 1
echo "DB_TESTS_ALL_PASSED"

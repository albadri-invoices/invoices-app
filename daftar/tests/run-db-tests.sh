#!/bin/bash
# اختبارات قاعدة البيانات (5.3.5): أي خطأ يوقف، كل كود خروج ينفحص، والفلترة للعرض بس (ما تخفي الفشل).
# لكل ملف: PASS (وصلت علامة النهاية وكود الخروج 0) / FAIL / SKIP / BLOCKED (ما قدرنا نشغله أصلاً، مثل فشل تجهيز القاعدة)
# DB_TEST_INTENTIONAL_FAIL=1 يضيف ملف فشل متعمد لإثبات إن الفشل يطلع بكود خروج غير صفر
# OUT=<مجلد> يحفظ السجلات الكاملة (افتراضياً مجلد مؤقت)
set -euo pipefail
cd "$(dirname "$0")/.."
export PGPASSWORD=postgres
OUT="${OUT:-$(mktemp -d)}"; mkdir -p "$OUT"
PASS=0; FAIL=0; SKIP=0; BLOCKED=0; OKS=0; FAILS=0
H="-h localhost -p 54329 -d postgres -X"

if ! ./tests/reset-db.sh > "$OUT/reset.log" 2>&1; then
  echo "BLOCKED reset-db (see $OUT/reset.log)"; tail -5 "$OUT/reset.log" || true
  echo "DB_TESTS_RESULT PASS=0 FAIL=0 SKIP=0 BLOCKED=1"; exit 2
fi
users() { psql $H -U supabase_admin -v ON_ERROR_STOP=1 -q -c "insert into auth.users (id, email, aud, role) values $1 on conflict do nothing" > /dev/null; }

# run <اسم> <ملف> <علامة النجاح>
run() {
  local name=$1 file=$2 marker=$3 log="$OUT/$1.log" rc
  if [ ! -f "$file" ]; then echo "SKIP $name (ما فيه ملف $file)"; SKIP=$((SKIP + 1)); return 0; fi
  set +e
  psql $H -U postgres -v ON_ERROR_STOP=1 -o /dev/null -f "$file" > "$log" 2>&1
  rc=$?
  set -e
  local oks fails
  oks=$(grep -c 'ok - ' "$log" || true); fails=$(grep -cE 'FAIL( -|:)' "$log" || true)
  OKS=$((OKS + oks)); FAILS=$((FAILS + fails))
  # العرض: نشيل بادئة psql بس. النتيجة تنحسب من كود الخروج والعلامة، مو من هالعرض
  sed -E "s#^psql:$file:[0-9]+: (NOTICE:  )?##" "$log" | grep -v '^CONTEXT\|^PL/pgSQL\|^SQL statement\|^LINE\|^ *\^' || true
  if [ "$rc" -eq 0 ] && grep -qx "$marker" "$log"; then
    echo "PASS $name (ok=$oks, exit=$rc, marker=$marker)"; PASS=$((PASS + 1))
  else
    echo "FAIL $name (ok=$oks, fail_lines=$fails, exit=$rc, marker $(grep -qx "$marker" "$log" && echo found || echo MISSING))"; FAIL=$((FAIL + 1))
  fi
}

users "('11111111-1111-1111-1111-111111111111','ali@test.om','authenticated','authenticated'),('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('33333333-3333-3333-3333-333333333333','omar@test.om','authenticated','authenticated')"
run db_test tests/db_test.sql ALL_DB_TESTS_PASSED
# P0.4: حدود الصلاحيات والإيجار
users "('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('44444444-4444-4444-4444-444444444444','rina@test.om','authenticated','authenticated'),('55555555-5555-5555-5555-555555555555','suha@test.om','authenticated','authenticated'),('66666666-6666-6666-6666-666666666666','nada@test.om','authenticated','authenticated')"
run db_p04_test tests/db_p04_test.sql P04_PASSED
# P0.5: الدفتر والتاريخ، تغيير التصنيف، النصوص القديمة، الأدوار، التخزين، الدوال الخاصة
users "('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777771','ut@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777772','rc@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777773','rn@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777774','cs@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777775','gone@test.om','authenticated','authenticated'),('77777777-7777-7777-7777-777777777776','chg@test.om','authenticated','authenticated')"
run db_p05_test tests/db_p05_test.sql P05_PASSED
# P0.5: حالة الإيجار المرجعية (إلغاء ثم دفعة متأخرات)
run rent_reference tests/rent_reference.sql RENT_REFERENCE_DONE
if [ "${DB_TEST_INTENTIONAL_FAIL:-0}" = "1" ]; then
  run db_intentional_fail tests/db_intentional_fail.sql INTENTIONAL_PASSED
fi

echo "DB_TESTS_RESULT PASS=$PASS FAIL=$FAIL SKIP=$SKIP BLOCKED=$BLOCKED ASSERT_OK=$OKS ASSERT_FAIL_LINES=$FAILS LOGS=$OUT"
[ "$FAIL" -eq 0 ] && [ "$BLOCKED" -eq 0 ] || exit 1

#!/bin/bash
# اختبارات مشغّل قاعدة البيانات نفسه (P0.6-05). كل حالة في نسخة معزولة من مجلد daftar (tests + supabase)، وتسجل stdout وstderr وكود الخروج.
# المطلوب: الحالات 1–5 والحالات الإضافية لازم تطلع بخروج غير صفري، والحالة 6 (سليمة) بخروج 0 وDB_TESTS_ALL_PASSED.
# الاستخدام: tests/runner-selftest.sh <مجلد الأدلة>
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EV="${1:-$(mktemp -d)}"; mkdir -p "$EV"
P=0; F=0
copy() { local d; d=$(mktemp -d); mkdir -p "$d/daftar"; cp -r "$ROOT/tests" "$ROOT/supabase" "$d/daftar/"; echo "$d/daftar"; }
# case <اسم> <المتوقع: nonzero|zero> <أمر…>
case_() {
  local name=$1 want=$2; shift 2
  "$@" > "$EV/$name.stdout" 2> "$EV/$name.stderr"; local rc=$?
  echo "$rc" > "$EV/$name.exit"
  local good=0
  if [ "$want" = zero ]; then [ "$rc" -eq 0 ] && grep -qx DB_TESTS_ALL_PASSED "$EV/$name.stdout" && good=1
  else [ "$rc" -ne 0 ] && ! grep -qx DB_TESTS_ALL_PASSED "$EV/$name.stdout" && good=1; fi
  if [ $good -eq 1 ]; then P=$((P + 1)); echo "ok   $name: exit=$rc (expected $want)"; else F=$((F + 1)); echo "FAIL $name: exit=$rc (expected $want)"; fi
  echo "     $(grep -E '^(FAIL|BLOCKED|JUDGE)|DB_TESTS_RESULT' "$EV/$name.stdout" | tr '\n' ' ' | cut -c1-400)"
}

# 1) ملف إلزامي مفقود: نحذف rent_reference.sql من نسخة معزولة
D=$(copy); rm "$D/tests/rent_reference.sql"
case_ 1-missing-rent_reference nonzero env OUT="$EV/1-logs" bash "$D/tests/run-db-tests.sh"

# 2) سجل تجريبي فيه فشل حقيقي وعلامة اكتمال في آخره
L="$EV/2-fake.log"; printf 'NOTICE:  ok - one\nNOTICE:  FAIL - balance wrong\nNOTICE:  ok - three\nP05_PASSED\n' > "$L"
case_ 2-fail-line-plus-marker nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$L" P05_PASSED 2 0

# 2ب) نفس الشي بتشغيل حقيقي: ملف مجموعة يطبع سطر FAIL وبعده علامة النهاية
D=$(copy); printf "\\\\echo 'NOTICE:  ok - one'\n\\\\echo 'NOTICE:  FAIL - balance wrong'\n\\\\echo RENT_REFERENCE_DONE\n" > "$D/tests/rent_reference.sql"
case_ 2b-fail-line-plus-marker-real-run nonzero env OUT="$EV/2b-logs" bash "$D/tests/run-db-tests.sh"

# 3) فشل SQL متعمد (ملف db_intentional_fail.sql)
D=$(copy)
case_ 3-intentional-sql-failure nonzero env OUT="$EV/3-logs" DB_TEST_INTENTIONAL_FAIL=1 bash "$D/tests/run-db-tests.sh"

# 4) psql يرجع خروج غير صفري (بعد ما يطبع كل شي، حتى العلامة) لملف rent_reference
W=$(mktemp -d)/psql-wrap; cat > "$W" <<'EOS'
#!/bin/bash
psql "$@"; rc=$?
for a in "$@"; do case "$a" in *rent_reference.sql) exit 3;; esac; done
exit $rc
EOS
chmod +x "$W"; D=$(copy)
case_ 4-psql-nonzero-exit nonzero env OUT="$EV/4-logs" PSQL="$W" bash "$D/tests/run-db-tests.sh"

# 5) اختبار ناقص: rent_reference.sql مقطوع في النص (ما يوصل لعلامة النهاية)
D=$(copy); head -n 20 "$ROOT/tests/rent_reference.sql" > "$D/tests/rent_reference.sql"
case_ 5-incomplete-suite nonzero env OUT="$EV/5-logs" bash "$D/tests/run-db-tests.sh"

# حالات حكم إضافية (سجلات جاهزة)
: > "$EV/x-empty.log"
case_ x1-empty-log nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$EV/x-empty.log" P05_PASSED 1 0
printf 'NOTICE:  ok - a\nP05_PASSED\nNOTICE:  ok - b\n' > "$EV/x-late.log"
case_ x2-marker-not-last nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$EV/x-late.log" P05_PASSED 1 0
printf 'NOTICE:  ok - a\nP05_PASSED\n' > "$EV/x-few.log"
case_ x3-fewer-asserts-than-expected nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$EV/x-few.log" P05_PASSED 42 0
printf 'NOTICE:  ok - a\npsql:x.sql:9: ERROR:  division by zero\nP05_PASSED\n' > "$EV/x-err.log"
case_ x4-error-line-before-marker nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$EV/x-err.log" P05_PASSED 1 0
printf 'NOTICE:  ok - a\nP05_PASSED\nP05_PASSED\n' > "$EV/x-dup.log"
case_ x5-marker-twice nonzero bash "$ROOT/tests/run-db-tests.sh" --judge "$EV/x-dup.log" P05_PASSED 1 0
# فشل تجهيز القاعدة: reset-db.sh يفشل
D=$(copy); printf '#!/bin/bash\necho "simulated setup failure" >&2\nexit 1\n' > "$D/tests/reset-db.sh"
case_ x6-setup-failure nonzero env OUT="$EV/x6-logs" bash "$D/tests/run-db-tests.sh"

# 6) حالة سليمة (نسخة معزولة بدون تعديل)
D=$(copy)
case_ 6-clean-pass zero env OUT="$EV/6-logs" bash "$D/tests/run-db-tests.sh"

echo "RUNNER_SELFTEST passed=$P failed=$F"
[ "$F" -eq 0 ]

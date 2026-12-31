#!/bin/bash
# P0.6: تشغيل كل الاختبارات على نسخة نظيفة من الكومِت، والمخرجات خارج الشجرة
C=$1; R=$2; D=$C/daftar; E2=$D/tests/e2e
mkdir -p $R; : > $R/exit-codes.txt
st() { (cd $E2 && ./start.sh > $R/start-$1.log 2>&1); }
rec() { echo "$1 exit=$2 $(date -u +%H:%M:%S)" >> $R/exit-codes.txt; }
run() { local n=$1; shift; st $n; (cd $E2 && "$@" > $R/$n.txt 2>&1); rec $n $?; }
echo "start $(date -u)" >> $R/exit-codes.txt
(cd $C && git rev-parse HEAD > $R/checkout-sha.txt; git status --porcelain > $R/clean-status-before.txt)
st db; (cd $D && ./tests/run-db-tests.sh > $R/db-tests.txt 2>&1); rec db-tests $?
L=$(grep -o 'LOGS=[^ ]*' $R/db-tests.txt | head -1 | cut -d= -f2); [ -d "$L" ] && cp -r $L $R/db-logs && cp $L/rent_reference.log $R/rent-reference.txt
(cd $D && DB_TEST_INTENTIONAL_FAIL=1 ./tests/run-db-tests.sh > $R/db-intentional-failure.txt 2>&1); rec db-intentional-failure $?
(cd $D && bash tests/runner-selftest.sh > $R/runner-selftest.txt 2>&1); rec runner-selftest $?
st conc; (cd $D && bash tests/rent_concurrency_p06.sh > $R/rent-concurrency.txt 2>&1); rec rent-concurrency $?
(cd $D && bash tests/restore_concurrency_p06.sh > $R/restore-concurrency.txt 2>&1); rec restore-concurrency $?
(cd $D && ./tests/migration-test.sh > $R/migration-test.txt 2>&1); rec migration-test $?
(cd $D && bash tests/migration-p06.sh > $R/migration-p06.txt 2>&1); rec migration-p06 $?
(cd $D/tests && deno test -A --no-check i18n_test.ts extract_test.ts ask_test.ts whatsapp_test.ts ask_p04_test.ts whatsapp_p05_test.ts dates_p06_test.ts ask_p06_test.ts extract_p06_test.ts scan_key_p06_test.ts whatsapp_p06_test.ts > $R/deno-tests.txt 2>&1); rec deno-tests $?
(cd $E2 && python3 ui_audit_finalize_test.py > $R/ui-finalize-selftest.txt 2>&1); rec ui-finalize-selftest $?
(cd $D && node tools/version.mjs check > $R/version-check.txt 2>&1); rec version-check $?
(cd $D && node tools/i18n-coverage.mjs > $R/i18n-coverage.txt 2>&1); rec i18n-coverage $?
(cd $E2 && node csv_injection.mjs > $R/csv-injection.txt 2>&1); rec csv-injection $?
run e2e env OUT=$R/e2e-out node e2e.mjs
run e2e-p04 env OUT=$R/e2e-p04-out node e2e_p04.mjs
run e2e-session env OUT=$R/e2e-session-out node e2e_p04_session.mjs
run e2e-p05-queue env OUT=$R/e2e-p05-queue-out node e2e_p05_queue.mjs
run e2e-p05-accounting env OUT=$R/e2e-p05-accounting-out node e2e_p05_accounting.mjs
run e2e-p06-session env OUT=$R/e2e-p06-session-out node e2e_p06_session.mjs
run e2e-p06-logout env OUT=$R/e2e-p06-logout-out node e2e_p06_logout.mjs
run e2e-p06-accounting env OUT=$R/e2e-p06-accounting-out node e2e_p06_accounting.mjs
run e2e-p06-dates env OUT=$R/e2e-p06-dates-out node e2e_p06_dates.mjs
run e2e-p06-focus node e2e_p06_focus.mjs
run queue-versions env OUT=$R/queue-versions-out node queue-versions.mjs
run pwa-https env OUT=$R/pwa-https-out node pwa-https.mjs
run pwa-upgrade-loop env OUT=$R/pwa-loop-out node pwa-upgrade-loop.mjs
run pwa-upgrade-loop-provoked env OUT=$R/pwa-loop-provoked-out PROVOKE=1 PLAN=5.3.5:10 MODES=same-origin,cross-origin BUSY=4 node pwa-upgrade-loop.mjs
run currency-reference env OUT_JSON=$R/currency-reference.json node currency_reference.mjs
run i18n-fallback node i18n_fallback.mjs
run forms-validation env OUT=$R/forms-out node forms_validation.mjs
run touch-targets node touch_targets.mjs
run load10k env OUT=$R/load10k-out node load10k.mjs
run perf-scale env OUT_JSON=$R/performance-results.json node perf_scale.mjs
run perf-p06 env OUT=$R/perf-p06-out node perf_p06.mjs
run ui-audit env OUT=$R/ui-out node ui_audit.mjs
run ui-audit-vat env OUT=$R/ui-vat-out VIEWS=vat node ui_audit.mjs
(cd $E2 && python3 ui_audit_finalize.py $R/ui-out $R/ui-vat-out $R/ui-final > $R/ui-finalize.txt 2>&1); rec ui-finalize $?
(cd $D && bash tests/perm-stack/start-perm.sh > $R/perm-start.txt 2>&1 && OUT=$R/perm-out node tests/perm-stack/perm-matrix.mjs > $R/perm-matrix.txt 2>&1); rec perm-matrix $?
(cd $E2 && python3 journeys.py $R $R/user-journeys.csv > $R/journeys.txt 2>&1); rec journeys $?
docker rm -f st6perm pgrst6perm pg6perm > /dev/null 2>&1
(cd $C && git status --porcelain > $R/clean-status-after.txt; git rev-parse HEAD > $R/checkout-sha-after.txt)
echo "end $(date -u)" >> $R/exit-codes.txt
echo RERUN_ALL_DONE >> $R/exit-codes.txt

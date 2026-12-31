#!/usr/bin/env bash
# 5.3.6 (مراجعة مستقلة): إضافة سطر من خطة الاسترجاع بنفس لحظة التنظيف، من اتصالين حقيقيين لقاعدة البيانات
#  التنظيف يمسك المعاملة ثانيتين؛ الإضافة تبدأ وهو مفتوح. المطلوب: الإضافة تنرفض (العملية ما عادت «جارية»)
#  وما يبقى أي سطر من العملية بعد التنظيف بدون ما ينعد. بيانات وهمية فقط، على قاعدة الاختبار المحلية
set -u
PSQL=${PSQL:-psql}
export PGPASSWORD=${PGPASSWORD:-postgres}
DB="-h 127.0.0.1 -p 54329 -d postgres -X -q -v ON_ERROR_STOP=1"
OK=0; BAD=0
ok() { if [ "$1" = 1 ]; then OK=$((OK+1)); echo "ok - $2"; else BAD=$((BAD+1)); echo "FAIL - $2"; fi; }
U=88888888-8888-8888-8888-8888888888d1
q() { $PSQL $DB -U supabase_admin -Atc "$1"; }
q "insert into auth.users (id, email, aud, role) values ('$U','p6r@test.om','authenticated','authenticated') on conflict do nothing" >/dev/null
as_user() { printf "set role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', false) \\\\g /dev/null\n%s\n" "$U" "$1" | $PSQL $DB -U postgres -At 2>&1; }
RID=$(q "select gen_random_uuid()"); D1=$(q "select gen_random_uuid()"); D2=$(q "select gen_random_uuid()")
WS=$(as_user "select public.restore_begin('$RID', 'تزامن استرجاع', '{\"documents\":[\"$D1\",\"$D2\"],\"units\":[],\"properties\":[],\"categories\":[]}'::jsonb);" | tail -1)
[ -n "$WS" ] || { echo "FAIL - ما قدرت أبدأ عملية: $WS"; echo RESTORE_CONCURRENCY_FAILED; exit 1; }
HDR="select set_config('request.headers', '{\"x-restore-id\":\"$RID\"}', false) \\g /dev/null"
as_user "$HDR
insert into public.documents (id, workspace_id, kind, doc_no, amount, currency) values ('$D1', '$WS', 'invoice', 'RC-1', 1, 'OMR');" >/dev/null
# التنظيف يمسك المعاملة ثانيتين
as_user "begin;
select public.restore_cleanup('$RID') \\g /dev/null
select pg_sleep(2);
commit;" > /tmp/rcc_a.$$ 2>&1 & A=$!
sleep 0.6
as_user "$HDR
insert into public.documents (id, workspace_id, kind, doc_no, amount, currency) values ('$D2', '$WS', 'invoice', 'RC-2', 1, 'OMR');" > /tmp/rcc_b.$$ 2>&1; EB=$?
wait $A; EA=$?
echo "NOTE cleanup exit=$EA: $(tr '\n' ' ' < /tmp/rcc_a.$$ | cut -c1-160)"
echo "NOTE insert exit=$EB: $(tr '\n' ' ' < /tmp/rcc_b.$$ | cut -c1-200)"
N=$(q "select count(*) from public.documents where id in ('$D1','$D2')")
ST=$(q "select status from public.restore_ops where restore_id='$RID'")
ok $([ "$EA" = 0 ] && echo 1 || echo 0) "التنظيف نجح"
ok $(grep -q "42501\|مو من خطة عملية استرجاع جارية" /tmp/rcc_b.$$ && echo 1 || echo 0) "الإضافة اللي وصلت وقت التنظيف انرفضت (ما انحفظت بعده)"
ok $([ "$N" = 0 ] && echo 1 || echo 0) "ما بقى أي مستند من العملية بعد التنظيف (العدد=$N)"
ok $([ "$ST" = discarding ] && echo 1 || echo 0) "حالة العملية discarding ($ST)"
rm -f /tmp/rcc_*.$$
echo "RESTORE_CONCURRENCY ok=$OK fail=$BAD"
[ "$BAD" = 0 ] && { echo RESTORE_CONCURRENCY_PASSED; exit 0; } || { echo RESTORE_CONCURRENCY_FAILED; exit 1; }

#!/usr/bin/env bash
# P0.6-09 (5.3.6): دفعتين إيجار توصل بنفس اللحظة من جلستين منفصلتين (اتصالين حقيقيين لقاعدة البيانات)
#  أ) نفس السند (نفس الرقم) من جلستين: واحد بس ينحفظ
#  ب) سندين مختلفين لنفس العقد بنفس اللحظة: الاثنين ينحسبون، والموزع ما يتعدى قيمة العقد ولا شهر يتعدى إيجاره
# يحتاج قاعدة اختبار محلية فيها كل الـmigrations (tests/reset-db.sh أو tests/e2e/start.sh). بيانات وهمية فقط
set -u
PSQL=${PSQL:-psql}
export PGPASSWORD=${PGPASSWORD:-postgres}
DB="-h 127.0.0.1 -p 54329 -d postgres -X -q -v ON_ERROR_STOP=1"
OK=0; BAD=0
ok() { if [ "$1" = 1 ]; then OK=$((OK+1)); echo "ok - $2"; else BAD=$((BAD+1)); echo "FAIL - $2"; fi; }
U=88888888-8888-8888-8888-8888888888c1
q() { $PSQL $DB -U supabase_admin -Atc "$1"; }
q "insert into auth.users (id, email, aud, role) values ('$U','p6c@test.om','authenticated','authenticated') on conflict do nothing" >/dev/null
as_user() { printf "set role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', false) \\\\g /dev/null\n%s\n" "$U" "$1" | $PSQL $DB -U postgres -At 2>&1; }
TAG=$(date +%s%N | tail -c 7)
WS=$(as_user "select public.create_workspace('تزامن P06 $TAG');" | tail -1)
[ -n "$WS" ] || { echo "FAIL - ما قدرت أسوي مساحة: $WS"; echo "RENT_CONCURRENCY_FAILED"; exit 1; }
UNIT=$(as_user "insert into public.properties (workspace_id, name) values ('$WS','عمارة') returning id \\gset p_
insert into public.units (workspace_id, property_id, name) values ('$WS', :'p_id', 'C-1') returning id;" | tail -1)
LEASE=$(as_user "insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id, currency, currency_confirmed)
  values ('$WS','lease','CC-$TAG','مستأجر','2026-01-01','2026-03-31',100,'$UNIT','OMR',true) returning id;" | tail -1)
rcpt() { # $1 رقم السند  $2 المبلغ  $3 ثواني انتظار داخل المعاملة
  as_user "begin;
insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
  values ('$WS','receipt','rent','$1','CC-$TAG',$2,'2026-01-05','OMR',true);
select pg_sleep($3);
commit;"
}
# أ) نفس السند من جلستين: الأولى تمسك المعاملة ثانيتين، الثانية تبدأ وهي مفتوحة
rcpt "SAME-$TAG" 150 2 > /tmp/rc_a1.$$ 2>&1 & A1=$!
sleep 0.5
rcpt "SAME-$TAG" 150 0 > /tmp/rc_a2.$$ 2>&1 & A2=$!
wait $A1; E1=$?; wait $A2; E2=$?
N=$(q "select count(*) from public.documents where workspace_id='$WS' and doc_no='SAME-$TAG'")
echo "NOTE A1 exit=$E1: $(tr '\n' ' ' < /tmp/rc_a1.$$ | cut -c1-160)"
echo "NOTE A2 exit=$E2: $(tr '\n' ' ' < /tmp/rc_a2.$$ | cut -c1-160)"
ok $([ "$N" = 1 ] && echo 1 || echo 0) "نفس السند من جلستين بنفس اللحظة: انحفظ مرة وحدة (العدد=$N)"
ok $([ $((E1 + E2)) -gt 0 ] && [ "$E1" = 0 -o "$E2" = 0 ] && echo 1 || echo 0) "وحدة من الجلستين نجحت والثانية انرفضت برسالة واضحة"
# ب) سندين مختلفين بنفس اللحظة: 150 (ممسوك ثانيتين) و200
rcpt "P1-$TAG" 100 2 > /tmp/rc_b1.$$ 2>&1 & B1=$!
sleep 0.5
rcpt "P2-$TAG" 200 0 > /tmp/rc_b2.$$ 2>&1 & B2=$!
wait $B1; F1=$?; wait $B2; F2=$?
ok $([ "$F1" = 0 ] && [ "$F2" = 0 ] && echo 1 || echo 0) "سندين مختلفين بنفس اللحظة: الاثنين انحفظوا ($F1/$F2)"
SUM=$(q "select coalesce(sum(paid_amount),0) from public.rent_schedule where lease_id='$LEASE'")
MAX=$(q "select coalesce(max(paid_amount),0) from public.rent_schedule where lease_id='$LEASE'")
PAID=$(q "select coalesce(sum(paid_amount),0) from public.documents where workspace_id='$WS' and kind='receipt' and linked_id='$LEASE'")
echo "NOTE paid on receipts=$PAID allocated=$SUM max month=$MAX"
ok $(q "select (($SUM)::numeric = least(($PAID)::numeric, 300))::int") "الموزع = أقل من (المدفوع، قيمة العقد 300): $SUM"
ok $(q "select (($MAX)::numeric <= 100)::int") "ولا شهر انخصم منه أكثر من إيجاره (أعلى شهر $MAX)"
rm -f /tmp/rc_*.$$
echo "RENT_CONCURRENCY ok=$OK fail=$BAD"
[ "$BAD" = 0 ] && { echo RENT_CONCURRENCY_PASSED; exit 0; } || { echo RENT_CONCURRENCY_FAILED; exit 1; }

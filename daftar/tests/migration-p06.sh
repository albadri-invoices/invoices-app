#!/bin/bash
# P0.6-10 (5.3.6): مسارات الترقية والتراجع وحالة كل مشغل (O/D/R/A)، على قاعدة محلية منفصلة (حاوية خاصة على منفذ 54330)
#   P1: 5.2 ← 5.3.4 ← 5.3.5 ← 5.3.6      P2: 5.3.4 ← 5.3.6      P3: 5.3.5 ← 5.3.6
#   P4: 5.3.6 ← تراجع ← ترقية (مرتين)، وتراجع مرتين، وترقية مرتين
#   P5: فشل الترقية في المنتصف (القاعدة ترجع مثل ما كانت بالضبط)
# كل مرحلة تقارن قبل/بعد: عدد السجلات، القيم المالية، الروابط، الملفات، حالة كل مشغل، القيود والفهارس،
# الصلاحيات (Grants)، RLS والسياسات، الدوال، الـViews، وسياسات Storage. وفحص بصلاحية مستخدم authenticated حقيقي.
# MIGDIR/RBDIR: مجلد الـmigrations والتراجع (للتشغيل على نسخة قديمة BEFORE). OUT: مجلد اللقطات. بيانات وهمية فقط
set -u
cd "$(dirname "$0")/.."
ROOT=$(pwd)
MIGDIR=${MIGDIR:-$ROOT/supabase/migrations}; RBDIR=${RBDIR:-$ROOT/supabase/rollback}
PORT=${MIG_PORT:-54330}; NAME=${MIG_CONTAINER:-mig6test}
OUT=${OUT:-/tmp/migration-p06}; mkdir -p "$OUT"
export PGPASSWORD=postgres
H="-h 127.0.0.1 -p $PORT"
PASS=0; FAILN=0; NA=0
ok() { PASS=$((PASS+1)); echo "ok - $*"; }
bad() { FAILN=$((FAILN+1)); echo "FAIL - $*"; }
na() { NA=$((NA+1)); echo "NOT APPLICABLE - $*"; }
# الشرط يا «1» يا فاضي؛ الفاضي يختفي من المعاملات فيصير الوصف أول معامل
chk() { if [ "$1" = 1 ]; then ok "$2"; else bad "$1${2:+ ($2)}"; fi; }
Q() { psql $H -U postgres -d postgres -v ON_ERROR_STOP=1 -qAtX "$@"; }
SQ() { psql $H -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAtX "$@"; }
APPLY() { psql $H -U postgres -d postgres -v ON_ERROR_STOP=1 -qX -1 -f "$1" > "$OUT/apply.log" 2>&1; }
A=11111111-1111-1111-1111-111111111111; B=22222222-2222-2222-2222-222222222222
AS() { psql $H -U postgres -d postgres -qAtX -v ON_ERROR_STOP=1 -c "begin" -c "set local role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\"}', true)" -c "$2" -c "rollback" 2>&1 | tail -1; }
M53=$(ls $MIGDIR/*_v53.sql); M535=$(ls $MIGDIR/*_v535.sql 2>/dev/null); M536=$(ls $MIGDIR/*_v536.sql 2>/dev/null)
R536=$(ls $RBDIR/*_v536_down.sql 2>/dev/null)

fresh() { # $1 = up to which version: 52 | 534 | 535
  docker rm -f $NAME >/dev/null 2>&1
  docker run -d --name $NAME -e POSTGRES_PASSWORD=postgres -p $PORT:5432 supabase/postgres:17.11.0.004 >/dev/null || return 1
  for i in $(seq 1 90); do pg_isready $H -q && break; sleep 1; done; sleep 4
  until SQ -c 'select 1' >/dev/null 2>&1; do sleep 1; done
  SQ -f tests/bootstrap.sql >/dev/null 2>&1 || return 1
  for f in $MIGDIR/*.sql; do
    case "$f" in *_v536.sql) continue;; *_v535.sql) [ "$1" = 535 ] || continue;; *_v53.sql) [ "$1" = 52 ] && continue;; esac
    APPLY "$f" || { echo "apply $f failed: $(tail -3 $OUT/apply.log)"; return 1; }
  done
}
seed() {
  SQ -c "insert into auth.users (id, email, aud, role) values ('$A','mig6a@test.om','authenticated','authenticated'),('$B','mig6b@test.om','authenticated','authenticated') on conflict do nothing" >/dev/null
  Q <<SQL >/dev/null
select set_config('request.jwt.claims', '{"sub":"$A","role":"authenticated"}', false);
create temp table ids as select public.create_workspace('ترقية P06') as w;
select set_config('request.jwt.claims', '{"sub":"$B","role":"authenticated"}', false);
select public.create_workspace('ترقية P06 ب');
select set_config('request.jwt.claims', '{"sub":"$A","role":"authenticated"}', false);
insert into storage.buckets (id, name) values ('docs', 'docs') on conflict do nothing;
do \$\$
declare w uuid := (select w from ids); p uuid; u uuid; i int;
begin
  insert into public.properties (workspace_id, name) values (w, 'عمارة') returning id into p;
  for i in 1..20 loop
    insert into public.units (workspace_id, property_id, name, elec_account) values (w, p, 'شقة ' || i, 'E' || i) returning id into u;
    insert into public.documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
      values (w, 'lease', 'L-' || i, 'مستأجر ' || i, date '2025-01-01', date '2025-12-31', 100 + i, u);
    insert into public.documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date)
      select w, 'receipt', 'rent', 'R' || i || 'M' || m, 'L-' || i, 100 + i, make_date(2025, m, 3) from generate_series(1, 4) m;
    insert into public.documents (workspace_id, kind, account_no, doc_no, bill_month, amount)
      select w, 'electricity', 'E' || i, 'B' || i || 'M' || m, make_date(2025, m, 1), 10.125 + m from generate_series(1, 6) m;
  end loop;
  insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, vat_amount, image_path)
    select w, 'invoice', 'INV-' || g, 'مورد ' || (g % 30), date '2025-01-01' + g % 360, 10.005 + g % 97, 0.5, w || '/f' || g || '.jpg' from generate_series(1, 300) g;
  insert into storage.objects (bucket_id, name, owner) select 'docs', w || '/f' || g || '.jpg', '$A'::uuid from generate_series(1, 300) g;
end \$\$;
SQL
}
W() { Q -c "select id from public.workspaces where name = 'ترقية P06'"; }
# حالات المشغلات اللي نضبطها عمداً قبل الترقية: كل الحالات الأربع
set_states() {
  Q -c "alter table public.documents enable replica trigger documents_activity" \
    -c "alter table public.documents enable always trigger documents_zcategory" \
    -c "alter table public.documents disable trigger documents_keys" >/dev/null
  [ -n "$(Q -c "select 1 from pg_trigger where tgname = 'documents_v53_after'")" ] && Q -c "alter table public.documents disable trigger documents_v53_after" >/dev/null
  [ -n "$(Q -c "select 1 from pg_trigger where tgname = 'zz_restore_track' and tgrelid = 'public.units'::regclass")" ] && \
    Q -c "alter table public.units disable trigger zz_restore_track" -c "alter table public.properties enable replica trigger zz_restore_track" >/dev/null
  true
}
TRG() { Q -c "select string_agg(c.relname || '.' || g.tgname || '=' || g.tgenabled::text, ',' order by c.relname, g.tgname) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'storage') and not g.tgisinternal"; }
snap() { # $1 = اسم اللقطة: يكتب ملفات لكل جانب
  local s=$OUT/$1; mkdir -p $s
  Q -c "select relname || '=' || n_live_tup from (select c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', 'public', c.relname), false, true, '')))[1]::text::int as n_live_tup from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1) t" > $s/counts.txt
  Q -c "select count(*) from storage.objects" > $s/storage-objects.txt
  Q -c "select md5(string_agg(concat_ws(',', id, kind, amount, paid_amount, vat_amount, currency, monthly_rent, doc_date, bill_month, start_date, end_date), '|' order by id)) from public.documents" > $s/money.txt
  Q -c "select md5(string_agg(concat_ws(',', id, linked_id, unit_id, property_id, contract_no, doc_no), '|' order by id)) from public.documents" > $s/links.txt
  Q -c "select md5(string_agg(concat_ws(',', id, image_path), '|' order by id)) from public.documents" > $s/files.txt
  TRG | tr ',' '\n' > $s/triggers.txt
  Q -c "select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace order by 1" > $s/constraints.txt
  Q -c "select indexdef from pg_indexes where schemaname = 'public' order by 1" > $s/indexes.txt
  Q -c "select table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1" > $s/grants-tables.txt
  Q -c "select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || coalesce(array_to_string(p.proacl, ' '), 'default') from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1" > $s/grants-functions.txt
  Q -c "select relname || ' rls=' || relrowsecurity || ' force=' || relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1" > $s/rls.txt
  Q -c "select tablename || ' ' || policyname || ' ' || cmd || ' ' || array_to_string(roles, ',') || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where schemaname = 'public' order by 1" > $s/policies.txt
  Q -c "select tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '') from pg_policies where schemaname = 'storage' order by 1" > $s/storage-policies.txt
  Q -c "select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || md5(pg_get_functiondef(p.oid)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1" > $s/functions.txt
  Q -c "select viewname || ' ' || md5(definition) from pg_views where schemaname = 'public' order by 1" > $s/views.txt
}
same() { # $1 $2 لقطتين، $3.. الملفات اللي لازم تتطابق
  local a=$1 b=$2; shift 2; local diffs=""
  for f in "$@"; do
    if [ "$f" = counts ]; then # الجداول الجديدة من الترقية ما تنحسب فرق؛ نقارن الجداول الموجودة في الجهتين
      local cd=$(join -t= -j1 <(sort $OUT/$a/counts.txt) <(sort $OUT/$b/counts.txt) | awk -F= '$2 != $3 {print $1 ":" $2 "→" $3}' | tr '\n' ' ')
      [ -z "$cd" ] || diffs="$diffs counts[$cd]"
    else cmp -s $OUT/$a/$f.txt $OUT/$b/$f.txt || diffs="$diffs $f"; fi
  done
  echo "${diffs# }"
}
DATA="counts storage-objects money links files"
SCHEMA="constraints indexes grants-tables grants-functions rls policies storage-policies functions views"
# الحالات المتوقعة بعد الترقية = نفس حالات ما قبلها لكل مشغل كان موجود، والمشغلات الجديدة O
states_kept() { # $1 لقطة قبل، $2 لقطة بعد → يطبع المشغلات اللي تغيرت حالتها
  join -t= -j1 <(sort $OUT/$1/triggers.txt) <(sort $OUT/$2/triggers.txt) | awk -F= '$2 != $3 {print $1 ":" $2 "→" $3}' | tr '\n' ' '
}
authz() { # فحص بصلاحية authenticated حقيقية
  local w=$(W) tot vis bvis ins
  tot=$(Q -c "select count(*) from public.documents where workspace_id = '$w'")
  vis=$(AS $A "select count(*) from public.documents where workspace_id = '$w'")
  bvis=$(AS $B "select count(*) from public.documents where workspace_id = '$w'")
  ins=$(AS $A "insert into public.documents (workspace_id, kind, party, amount, doc_date, currency) values ('$w', 'invoice', 'فحص', 1.234, current_date, 'OMR') returning 'inserted'")
  chk $([ "$vis" = "$tot" ] && [ "$bvis" = 0 ] && [ "$ins" = inserted ] && echo 1) "$1: المالك يشوف $vis/$tot ويضيف، ومستخدم مساحة ثانية يشوف $bvis"
}

echo "== MIGDIR=$MIGDIR"
# ---------- P1: 5.2 ← 5.3.4 ← 5.3.5 ← 5.3.6 ----------
fresh 52 || { bad "P1: قاعدة 5.2 ما انبنت"; }
seed; set_states; snap p1-52; authz "P1 5.2"
echo "NOTE P1 states at 5.2: $(TRG)"
APPLY $M53 && ok "P1: ترقية 5.2 ← 5.3.4" || bad "P1: ترقية 5.3.4 فشلت: $(tail -2 $OUT/apply.log)"
snap p1-534
r=$(states_kept p1-52 p1-534); chk $([ -z "$r" ] && echo 1) "P1 5.2←5.3.4: حالة كل مشغل موجود ما تغيرت" "$r"
Q -c "alter table public.documents disable trigger documents_v53_after" >/dev/null; snap p1-534b
if [ -n "$M535" ]; then
  APPLY $M535 && ok "P1: ترقية 5.3.4 ← 5.3.5" || bad "P1: ترقية 5.3.5 فشلت: $(tail -2 $OUT/apply.log)"
  snap p1-535; r=$(states_kept p1-534b p1-535); chk $([ -z "$r" ] && echo 1) "P1 5.3.4←5.3.5: حالة كل مشغل (O/D/R/A) رجعت حرفياً، بما فيها documents_v53_after الموقف" "$r"
  d=$(same p1-534b p1-535 $DATA); chk $([ -z "$d" ] && echo 1) "P1 5.3.4←5.3.5: عدد السجلات والمبالغ والروابط والملفات ما تغيرت" "$d"
fi
if [ -n "$M536" ]; then
  APPLY $M536 && ok "P1: ترقية 5.3.5 ← 5.3.6" || bad "P1: ترقية 5.3.6 فشلت: $(tail -2 $OUT/apply.log)"
  snap p1-536; r=$(states_kept p1-535 p1-536); chk $([ -z "$r" ] && echo 1) "P1 5.3.5←5.3.6: حالة كل مشغل ما تغيرت" "$r"
  d=$(same p1-535 p1-536 $DATA); chk $([ -z "$d" ] && echo 1) "P1 5.3.5←5.3.6: البيانات نفسها" "$d"
  authz "P1 5.3.6"
else na "P1: ما فيه 5.3.6 في هالنسخة"; fi

# ---------- P2: 5.3.4 ← 5.3.6 (بدون المرور بقاعدة 5.3.5 جاهزة) ----------
fresh 534 || bad "P2: قاعدة 5.3.4 ما انبنت"
seed; set_states; snap p2-534; authz "P2 5.3.4"
for f in $M535 $M536; do APPLY $f || bad "P2: تطبيق $(basename $f) فشل: $(tail -2 $OUT/apply.log)"; done
snap p2-536; r=$(states_kept p2-534 p2-536); chk $([ -z "$r" ] && echo 1) "P2 5.3.4←$( [ -n "$M536" ] && echo 5.3.6 || echo 5.3.5): حالة كل مشغل رجعت حرفياً" "$r"
d=$(same p2-534 p2-536 $DATA); chk $([ -z "$d" ] && echo 1) "P2: البيانات نفسها" "$d"
authz "P2 بعد الترقية"

# ---------- P3: 5.3.5 ← 5.3.6 ----------
if [ -n "$M536" ]; then
  fresh 535 || bad "P3: قاعدة 5.3.5 ما انبنت"
  seed; set_states; snap p3-535
  APPLY $M536 && ok "P3: ترقية 5.3.5 ← 5.3.6" || bad "P3: فشلت $(tail -2 $OUT/apply.log)"
  snap p3-536; r=$(states_kept p3-535 p3-536); chk $([ -z "$r" ] && echo 1) "P3 5.3.5←5.3.6: حالة كل مشغل ما تغيرت" "$r"
  d=$(same p3-535 p3-536 $DATA); chk $([ -z "$d" ] && echo 1) "P3: البيانات نفسها" "$d"
  authz "P3 5.3.6"
  # ترقية مرتين: ما يتغير شي
  set_states; snap p3-536s
  APPLY $M536 && ok "P3: ترقية 5.3.6 مرة ثانية نجحت" || bad "P3: الترقية الثانية فشلت $(tail -2 $OUT/apply.log)"
  snap p3-536x; d=$(same p3-536s p3-536x $DATA $SCHEMA triggers); chk $([ -z "$d" ] && echo 1) "P3: الترقية مرتين = نفس القاعدة بالضبط (البيانات والمخطط والصلاحيات وحالة المشغلات حتى zz_restore_track الموقف/replica)" "$d"
  # ---------- P4: 5.3.6 ← تراجع ← ترقية، مرتين ----------
  # سجل استرجاع حقيقي بصلاحية المستخدم (مكتوب فعلاً) عشان نشوف إن التراجع ما يحذف بيانات
  psql $H -U postgres -d postgres -qAtX -c "set role authenticated" -c "select set_config('request.jwt.claims', '{\"sub\":\"$A\",\"role\":\"authenticated\"}', false)" -c "select public.restore_begin(gen_random_uuid(), 'سجل قبل التراجع', '{\"documents\":[],\"units\":[],\"properties\":[],\"categories\":[]}'::jsonb)" >/dev/null 2>&1
  NOPS=$(Q -c "select count(*) from public.restore_ops"); snap p4-536
  for cyc in 1 2; do
    APPLY $R536 && ok "P4 دورة $cyc: التراجع 5.3.6 ← 5.3.5 نجح" || bad "P4 دورة $cyc: التراجع فشل $(tail -2 $OUT/apply.log)"
    snap p4-down$cyc
    d=$(same p4-536 p4-down$cyc money links files storage-objects); chk $([ -z "$d" ] && echo 1) "P4 دورة $cyc: التراجع ما غيّر المبالغ والروابط والملفات" "$d"
    chk $([ "$(Q -c "select count(*) from public.restore_ops")" = "$NOPS" ] && echo 1) "P4 دورة $cyc: سجل الاسترجاع (بيانات) باقي بعد التراجع ($NOPS) ومقفول عن المستخدم: $(AS $A 'select count(*) from public.restore_ops' | cut -c1-40)"
    chk $([ "$(grep -c '^restore_begin\|^quarantine_owner_ok' $OUT/p4-down$cyc/functions.txt)" = 0 ] && echo 1) "P4 دورة $cyc: دوال 5.3.6 انشالت"
    v535fn=$(grep '^documents_v53()' $OUT/p3-535/functions.txt); nowfn=$(grep '^documents_v53()' $OUT/p4-down$cyc/functions.txt)
    chk $([ "$v535fn" = "$nowfn" ] && echo 1) "P4 دورة $cyc: دالة ربط الإيجار رجعت نسخة 5.3.5 حرفياً"
    authz "P4 بعد التراجع $cyc"
    [ $cyc = 1 ] && { APPLY $R536 && ok "P4: التراجع مرتين ورا بعض ما يخرب (الثاني ما يسوي شي)" || bad "P4: التراجع الثاني فشل $(tail -2 $OUT/apply.log)"; }
    APPLY $M536 && ok "P4 دورة $cyc: إعادة الترقية نجحت" || bad "P4 دورة $cyc: إعادة الترقية فشلت $(tail -2 $OUT/apply.log)"
    snap p4-up$cyc
    d=$(same p4-536 p4-up$cyc $DATA $SCHEMA triggers); chk $([ -z "$d" ] && echo 1) "P4 دورة $cyc: بعد التراجع وإعادة الترقية القاعدة مطابقة لما قبل (مع حالة المشغلات الموقفة/replica)" "$d"
    authz "P4 بعد إعادة الترقية $cyc"
  done
  # ---------- P5: فشل في المنتصف ----------
  snap p5-before
  { cat $M536; echo "select 1/0; -- فشل متعمد بعد ما انطبق كل الملف"; } > $OUT/v536_fail.sql
  APPLY $OUT/v536_fail.sql && bad "P5: الترقية المكسورة نجحت؟!" || ok "P5: الترقية وقفت بالخطأ المتعمد ($(grep -o 'division by zero' $OUT/apply.log | head -1))"
  snap p5-after; d=$(same p5-before p5-after $DATA $SCHEMA triggers); chk $([ -z "$d" ] && echo 1) "P5: بعد الفشل القاعدة بالضبط مثل قبل (معاملة وحدة)" "$d"
  { echo "begin;"; cat $R536; echo "select 1/0;"; } > $OUT/v536_down_fail.sql
  psql $H -U postgres -d postgres -v ON_ERROR_STOP=1 -qX -f $OUT/v536_down_fail.sql > $OUT/apply.log 2>&1 && bad "P5: التراجع المكسور نجح؟!" || ok "P5: التراجع وقف بالخطأ المتعمد"
  snap p5-after2; d=$(same p5-before p5-after2 $DATA $SCHEMA triggers); chk $([ -z "$d" ] && echo 1) "P5: بعد فشل التراجع القاعدة مثل قبل" "$d"
  authz "P5 بعد الفشلين"
else
  na "P3/P4/P5: ما فيه 5.3.6 في هالنسخة"
fi
docker rm -f $NAME >/dev/null 2>&1
echo "MIGRATION_P06 ok=$PASS fail=$FAILN not_applicable=$NA"
[ $FAILN = 0 ] && { echo MIGRATION_P06_PASSED; exit 0; } || { echo MIGRATION_P06_FAILED; exit 1; }

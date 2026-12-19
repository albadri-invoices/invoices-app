#!/bin/bash
# يطلب ترجمة كل لغة من دالة i18n ويحفظها كملف جاهز في web/i18n (أسرع للمستخدم)
# الاستخدام:  bash tools/i18n-fetch.sh es fr de ...
cd "$(dirname "$0")/.."
URL=${I18N_URL:-https://ergijfoerptdufbkggjf.supabase.co/functions/v1/i18n}
fetch() {
  for try in 1 2 3; do
    code=$(curl -s -m 280 -o "web/i18n/$1.json.tmp" -w "%{http_code}" "$URL?lang=$1&wait=1")
    if [ "$code" = "200" ] && python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert len(d['s']) > 500" "web/i18n/$1.json.tmp" 2>/dev/null; then
      python3 -c "import json,sys; d=json.load(open(sys.argv[1])); json.dump({'v': d['v'], 's': d['s']}, open(sys.argv[2], 'w'), ensure_ascii=False)" "web/i18n/$1.json.tmp" "web/i18n/$1.json"
      rm -f "web/i18n/$1.json.tmp"; echo "OK $1"; return 0
    fi
    sleep 20
  done
  rm -f "web/i18n/$1.json.tmp"; echo "FAIL $1 ($code)"; return 1
}
# ثلاث لغات في نفس الوقت عشان ما نضغط على الخدمة
running=0
for l in "$@"; do
  fetch "$l" &
  running=$((running + 1))
  if [ $running -ge 3 ]; then wait -n; running=$((running - 1)); fi
done
wait

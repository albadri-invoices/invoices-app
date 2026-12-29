#!/bin/bash
# يشغل بيئة الاختبار الكاملة: قاعدة + PostgREST + دالة القراءة + الخادم الوهمي
set -e
cd "$(dirname "$0")"
SECRET=super-secret-jwt-token-for-local-tests-only-0123456789
../reset-db.sh >/dev/null
PGPASSWORD=postgres psql -h localhost -p 54329 -U supabase_admin -d postgres -qc "alter role authenticator with password 'authpw'"
docker rm -f pgrst >/dev/null 2>&1 || true
docker run -d --name pgrst --network host -e PGRST_DB_URI=postgres://authenticator:authpw@127.0.0.1:54329/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET=$SECRET -e PGRST_SERVER_PORT=3000 postgrest/postgrest:v12.2.3 >/dev/null
pkill -f mock-server.mjs 2>/dev/null || true
pkill -f "extract/index.ts" 2>/dev/null || true
pkill -f "ask/index.ts" 2>/dev/null || true
pkill -f "ask-serve.ts" 2>/dev/null || true  # المساعد ينشغل من ask-serve.ts، فاسمه في قائمة العمليات غير
sleep 1
ANON=$(node -e "import('./mock-server.mjs').then(m=>{console.log(m.ANON);process.exit(0)})" 2>/dev/null | tail -1)
pkill -f mock-server.mjs 2>/dev/null || true
ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:8090/anthropic SUPABASE_URL=http://127.0.0.1:8090 SUPABASE_ANON_KEY=$ANON \
  nohup deno run --allow-net --allow-env --allow-read ../../supabase/functions/extract/index.ts > /tmp/fn.log 2>&1 &
ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:8090/anthropic SUPABASE_URL=http://127.0.0.1:8090 SUPABASE_ANON_KEY=$ANON \
  nohup deno run --allow-net --allow-env --allow-read ../ask-serve.ts > /tmp/fn-ask.log 2>&1 &
nohup node mock-server.mjs > /tmp/mock.log 2>&1 &
for i in $(seq 1 60); do curl -s -o /dev/null localhost:8000 && curl -s -o /dev/null localhost:8090/index.html && curl -s -o /dev/null localhost:3000 && break; sleep 1; done
echo E2E_READY

#!/bin/bash
# بيئة Supabase محلية معزولة لفحص الصلاحيات (P0.6-11): Postgres (54331) + خادم Supabase Storage الحقيقي (5001)
# + PostgREST (3010) + دالة المساعد (8011) + بوابة بمسارات Supabase (3011). كلها على هالجهاز، بمفتاح اختبار محلي، وبيانات وهمية.
# ملاحظة محلية: صورة Postgres المحلية ما تعطي postgres صلاحية على جداول storage؛ نعطيه عضوية supabase_storage_admin هنا بس
# عشان ملفات الـmigrations نفسها (سياسات storage.objects) تنطبق. هذا إعداد محلي، مو ادعاء عن Supabase المستضاف.
set -e
cd "$(dirname "$0")/../.."
export PGPASSWORD=postgres
SECRET=super-secret-jwt-token-for-local-tests-only-0123456789
P="psql -h 127.0.0.1 -p 54331"
docker rm -f st6perm pgrst6perm pg6perm >/dev/null 2>&1 || true
pkill -f "perm-stack/gateway.mjs" 2>/dev/null || true; pkill -f "ask-serve-port.ts" 2>/dev/null || true
docker run -d --name pg6perm -e POSTGRES_PASSWORD=postgres -p 54331:5432 supabase/postgres:17.11.0.004 >/dev/null
for i in $(seq 1 90); do pg_isready -h 127.0.0.1 -p 54331 -q && break; sleep 1; done; sleep 5
until $P -U supabase_admin postgres -qtc 'select 1' >/dev/null 2>&1; do sleep 1; done
$P -U supabase_admin postgres -qc "alter role supabase_storage_admin with login password 'postgres'; alter role authenticator with login password 'authpw'"
mk() { node -e "const c=require('crypto');const b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');const h=b({alg:'HS256',typ:'JWT'}),p=b($1);console.log(h+'.'+p+'.'+c.createHmac('sha256','$SECRET').update(h+'.'+p).digest('base64url'))"; }
ANON=$(mk "{role:'anon',iss:'local',exp:4102444800}"); SVC=$(mk "{role:'service_role',iss:'local',exp:4102444800}")
docker run -d --name st6perm --network host -e SERVER_PORT=5001 -e ANON_KEY=$ANON -e SERVICE_KEY=$SVC -e AUTH_JWT_SECRET=$SECRET -e PGRST_JWT_SECRET=$SECRET -e AUTH_JWT_ALGORITHM=HS256 \
  -e DATABASE_URL=postgres://supabase_storage_admin:postgres@127.0.0.1:54331/postgres -e DB_INSTALL_ROLES=false \
  -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/st6 -e TENANT_ID=stub -e REGION=stub -e GLOBAL_S3_BUCKET=stub -e FILE_SIZE_LIMIT=52428800 \
  -e ENABLE_IMAGE_TRANSFORMATION=false supabase/storage-api:v1.25.7 >/dev/null
for i in $(seq 1 90); do [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' 127.0.0.1:5001/status)" = 200 ] && break; sleep 1; done
$P -U supabase_admin postgres -qc "grant supabase_storage_admin to postgres"
# صلاحيات Supabase الافتراضية على جداول Storage (DB_INSTALL_ROLES=false ما يعطيها): الوصول يحكمه RLS والسياسات
$P -U supabase_admin postgres -qc "grant usage on schema storage to anon, authenticated, service_role; grant all on all tables in schema storage to anon, authenticated, service_role; grant all on all sequences in schema storage to anon, authenticated, service_role; grant execute on all functions in schema storage to anon, authenticated, service_role"
grep -v "storage\." tests/bootstrap.sql | grep -v "^  name text\|^  file_size_limit" | $P -U supabase_admin postgres -v ON_ERROR_STOP=1 -q
for f in supabase/migrations/*.sql; do $P -U postgres postgres -v ON_ERROR_STOP=1 -q -1 -f "$f" >/dev/null 2>&1 || { echo "MIGRATION FAILED $f"; exit 1; }; done
docker run -d --name pgrst6perm --network host -e PGRST_DB_URI=postgres://authenticator:authpw@127.0.0.1:54331/postgres -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET=$SECRET -e PGRST_SERVER_PORT=3010 postgrest/postgrest:v12.2.3 >/dev/null
nohup node tests/perm-stack/gateway.mjs > /tmp/perm-gateway.log 2>&1 &
PORT=8011 ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3011/anthropic SUPABASE_URL=http://127.0.0.1:3011 SUPABASE_ANON_KEY=$ANON \
  nohup deno run --allow-net --allow-env --allow-read tests/perm-stack/ask-serve-port.ts > /tmp/perm-ask.log 2>&1 &
for i in $(seq 1 60); do curl -s -o /dev/null 127.0.0.1:3010/ && curl -s -o /dev/null 127.0.0.1:3011/_test/aireqs && curl -s -o /dev/null 127.0.0.1:8011/ && break; sleep 1; done
echo "ANON=$ANON" > /tmp/perm-stack.env
echo PERM_STACK_READY

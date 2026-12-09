#!/bin/bash
# يعيد إنشاء قاعدة اختبار نظيفة ويطبق الملفات
set -e
cd "$(dirname "$0")/.."
docker rm -f dbtest >/dev/null 2>&1 || true
docker run -d --name dbtest -e POSTGRES_PASSWORD=postgres -p 54329:5432 supabase/postgres:17.11.0.004 >/dev/null
for i in $(seq 1 60); do pg_isready -h localhost -p 54329 -q && break; sleep 1; done
sleep 4
export PGPASSWORD=postgres
until psql -h localhost -p 54329 -U supabase_admin -d postgres -qtc 'select 1' >/dev/null 2>&1; do sleep 1; done
psql -h localhost -p 54329 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f tests/bootstrap.sql
for f in supabase/migrations/*.sql; do psql -h localhost -p 54329 -U postgres -v ON_ERROR_STOP=1 -q -1 -f "$f"; done
echo DB_READY

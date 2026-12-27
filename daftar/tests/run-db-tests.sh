#!/bin/bash
cd "$(dirname "$0")/.."
./tests/reset-db.sh >/dev/null 2>&1 || { echo RESET_FAILED; exit 1; }
export PGPASSWORD=postgres
psql -h localhost -p 54329 -U supabase_admin -d postgres -q -c "insert into auth.users (id, email, aud, role) values ('11111111-1111-1111-1111-111111111111','ali@test.om','authenticated','authenticated'),('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('33333333-3333-3333-3333-333333333333','omar@test.om','authenticated','authenticated')"
psql -h localhost -p 54329 -U postgres -d postgres -o /dev/null -f tests/db_test.sql 2>&1 | sed -E 's/^psql:tests\/db_test.sql:[0-9]+: (NOTICE:  )?//' | grep -v '^CONTEXT\|^PL/pgSQL'
# P0.4: حدود الصلاحيات والإيجار (ملف مستقل يسجّل كل حالة فشل)
psql -h localhost -p 54329 -U supabase_admin -d postgres -q -c "insert into auth.users (id, email, aud, role) values ('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('44444444-4444-4444-4444-444444444444','rina@test.om','authenticated','authenticated'),('55555555-5555-5555-5555-555555555555','suha@test.om','authenticated','authenticated'),('66666666-6666-6666-6666-666666666666','nada@test.om','authenticated','authenticated') on conflict do nothing"
psql -h localhost -p 54329 -U postgres -d postgres -o /dev/null -f tests/db_p04_test.sql 2>&1 | sed -E 's/^psql:tests\/db_p04_test.sql:[0-9]+: (NOTICE:  )?//' | grep -v '^CONTEXT\|^PL/pgSQL\|^SQL statement\|^LINE\|^ *\^'

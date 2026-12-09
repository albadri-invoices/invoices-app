#!/bin/bash
cd "$(dirname "$0")/.."
./tests/reset-db.sh >/dev/null 2>&1 || { echo RESET_FAILED; exit 1; }
export PGPASSWORD=postgres
psql -h localhost -p 54329 -U supabase_admin -d postgres -q -c "insert into auth.users (id, email, aud, role) values ('11111111-1111-1111-1111-111111111111','ali@test.om','authenticated','authenticated'),('22222222-2222-2222-2222-222222222222','sara@test.om','authenticated','authenticated'),('33333333-3333-3333-3333-333333333333','omar@test.om','authenticated','authenticated')"
psql -h localhost -p 54329 -U postgres -d postgres -o /dev/null -f tests/db_test.sql 2>&1 | sed -E 's/^psql:tests\/db_test.sql:[0-9]+: (NOTICE:  )?//' | grep -v '^CONTEXT\|^PL/pgSQL'

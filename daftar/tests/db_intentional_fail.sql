-- فشل متعمد: يثبت إن run-db-tests.sh يطلع بكود خروج غير صفر لما أي فحص يفشل (يشتغل بس مع DB_TEST_INTENTIONAL_FAIL=1)
\set ON_ERROR_STOP 1
do $$ begin raise notice 'ok - فحص ناجح قبل الفشل'; end $$;
do $$ begin if 1 <> 2 then raise exception 'FAIL: فشل متعمد (1 ما يساوي 2)'; end if; end $$;
\echo INTENTIONAL_PASSED

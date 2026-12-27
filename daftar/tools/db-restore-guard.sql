-- حارس إلزامي قبل استرجاع نسخة قاعدة بيانات قديمة (يشغّله tools/db-restore.sh في نفس المعاملة مع الاسترجاع).
-- القاعدة: الاسترجاع بس في قاعدة نظيفة (فيها الجداول بدون أي بيانات). أي بيانات موجودة = رفض،
-- لأن الحذف وتعديل الأعضاء والعقارات والملفات ما يترك دائماً وقت أحدث نقدر نقارنه.
-- الاستخدام المباشر (للفحص بس): psql -v dump_at='2026-12-27T10:00:00Z' -f tools/db-restore-guard.sql
\set ON_ERROR_STOP 1
select set_config('restore.dump_at', :'dump_at', false);
do $$
declare t timestamptz := current_setting('restore.dump_at')::timestamptz; n int; why text[] := '{}'; r record;
begin
  -- 5.3.4: النسخة فيها «DISABLE TRIGGER ALL» (pg_dump --disable-triggers) وهذا يحتاج superuser. بدونه نرفض من البداية بسبب واضح
  if not (select rolsuper from pg_roles where rolname = current_user) then
    raise exception 'REFUSED: الاسترجاع يحتاج دور superuser (النسخة توقف مشغلات الجداول وقت النسخ). الدور الحالي % مو superuser، فما انكتب شي. هذا متوقع في Supabase المستضاف: استرجع في قاعدة محلية/staging بصلاحية كاملة.', current_user;
  end if;
  -- 5.3.4: نقفل كل جداول التطبيق (وملفات التخزين) لين آخر المعاملة: ما فيه كتابة من أحد ثاني بين الفحص والاسترجاع
  for r in select c.oid::regclass as t from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r' loop
    execute format('lock table %s in exclusive mode', r.t);
  end loop;
  if to_regclass('storage.objects') is not null then lock table storage.objects in exclusive mode; end if;
  select count(*) into n from public.documents where created_at > t or updated_at > t;
  if n > 0 then why := why || (n || ' مستند أحدث من النسخة'); end if;
  -- 5.3.4: كل جداول التطبيق لازم تكون فاضية، مو بس بعضها (الخدمات، الدعوات، السجل، الاستخدام، فحوص العملة، الواتساب، ...)
  for r in select c.oid::regclass as t, c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where s.nspname = 'public' and c.relkind = 'r'
             -- مستثنى: إعدادات المنصة اللي تزرعها الترحيلات نفسها، وتقارير الترقية والتراجع الإدارية (مو بيانات مستخدمين)
             and c.relname not in ('platform_settings') and c.relname not like 'v53\_%' order by c.relname loop
    execute format('select count(*) from %s', r.t) into n;
    if n > 0 then why := why || (n || ' سطر في ' || r.relname); end if;
  end loop;
  if to_regclass('storage.objects') is not null then
    execute 'select count(*) from storage.objects where bucket_id = ''docs''' into n;
    if n > 0 then why := why || (n || ' ملف أصلي موجود'); end if;
  end if;
  if cardinality(why) > 0 then
    raise exception 'REFUSED: القاعدة مو نظيفة (%). ما نسترجع نسخة % فوق بيانات موجودة؛ استرجع في قاعدة جديدة نظيفة وانقل يدوياً اللي تحتاجه.',
      array_to_string(why, '، '), t;
  end if;
  raise notice 'guard ok: القاعدة نظيفة ومقفولة لين نهاية الاسترجاع';
end $$;

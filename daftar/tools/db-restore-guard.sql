-- حارس قبل استرجاع نسخة قاعدة بيانات قديمة: يرفض إذا فيه بيانات أحدث من وقت النسخة
-- الاستخدام: psql -v dump_at='2026-12-27T10:00:00Z' -f tools/db-restore-guard.sql
-- الحل الصحيح: استرجع في قاعدة جديدة نظيفة، وبعدين انقل يدوياً اللي يحتاج.
\set ON_ERROR_STOP 1
select set_config('restore.dump_at', :'dump_at', false);
do $$
declare t timestamptz := current_setting('restore.dump_at')::timestamptz; n int;
begin
  select count(*) into n from public.documents where created_at > t or updated_at > t;
  if n > 0 then
    raise exception 'REFUSED: % مستند أحدث من النسخة (%). ما نسترجع نسخة قديمة فوق بيانات حديثة؛ استرجع في قاعدة نظيفة.', n, t;
  end if;
  raise notice 'guard ok: ما فيه بيانات أحدث من النسخة';
end $$;

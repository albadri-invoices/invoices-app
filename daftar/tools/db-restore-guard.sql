-- حارس إلزامي قبل استرجاع نسخة قاعدة بيانات قديمة (يشغّله tools/db-restore.sh في نفس المعاملة مع الاسترجاع).
-- القاعدة: الاسترجاع بس في قاعدة نظيفة (فيها الجداول بدون أي بيانات). أي بيانات موجودة = رفض،
-- لأن الحذف وتعديل الأعضاء والعقارات والملفات ما يترك دائماً وقت أحدث نقدر نقارنه.
-- الاستخدام المباشر (للفحص بس): psql -v dump_at='2026-12-27T10:00:00Z' -f tools/db-restore-guard.sql
\set ON_ERROR_STOP 1
select set_config('restore.dump_at', :'dump_at', false);
do $$
declare t timestamptz := current_setting('restore.dump_at')::timestamptz; n int; why text[] := '{}';
begin
  select count(*) into n from public.documents where created_at > t or updated_at > t;
  if n > 0 then why := why || (n || ' مستند أحدث من النسخة'); end if;
  select count(*) into n from public.documents; if n > 0 then why := why || (n || ' مستند موجود'); end if;
  select count(*) into n from public.workspaces; if n > 0 then why := why || (n || ' مساحة موجودة'); end if;
  select count(*) into n from public.members; if n > 0 then why := why || (n || ' عضوية موجودة'); end if;
  select count(*) into n from public.properties; if n > 0 then why := why || (n || ' عقار موجود'); end if;
  select count(*) into n from public.units; if n > 0 then why := why || (n || ' وحدة موجودة'); end if;
  select count(*) into n from public.doc_keys; if n > 0 then why := why || (n || ' مفتاح تكرار موجود'); end if;
  if to_regclass('storage.objects') is not null then
    execute 'select count(*) from storage.objects where bucket_id = ''docs''' into n;
    if n > 0 then why := why || (n || ' ملف أصلي موجود'); end if;
  end if;
  if cardinality(why) > 0 then
    raise exception 'REFUSED: القاعدة مو نظيفة (%). ما نسترجع نسخة % فوق بيانات موجودة؛ استرجع في قاعدة جديدة نظيفة وانقل يدوياً اللي تحتاجه.',
      array_to_string(why, '، '), t;
  end if;
  raise notice 'guard ok: القاعدة نظيفة';
end $$;

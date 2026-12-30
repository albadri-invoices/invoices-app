-- التراجع عن 5.3.6: يشيل سجل عمليات الاسترجاع ودواله ومشغلاته بس. ما يلمس أي مستند أو وحدة أو عقار أو خدمة أو ملف.
-- ملاحظة: بعد التراجع، أداة الاسترجاع 5.3.6 ترفض التنظيف والإكمال (ما فيه سجل في الخادم) — استخدم أداة 5.3.5 مع نسخة 5.3.5.
do $$ declare t text; begin
  foreach t in array array['documents', 'units', 'properties', 'categories'] loop
    execute format('drop trigger if exists zz_restore_track on public.%I', t);
  end loop;
end $$;
drop function if exists public.restore_track();
drop function if exists public.restore_begin(uuid, text, jsonb);
drop function if exists public.restore_mark_verified(uuid);
drop function if exists public.restore_finish(uuid, text);
drop function if exists public.restore_cleanup(uuid);
drop function if exists public.restore_counts(uuid);
drop function if exists public.restore_name_discarded(uuid, text);
drop table if exists public.restore_items;
drop table if exists public.restore_ops;
drop function if exists public.quarantine_owner_ok(uuid, uuid);

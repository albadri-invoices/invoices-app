# P0.6-10 — حالات الـ triggers ومسارات الترقية والتراجع

## المشكلة (قبل الإصلاح، على ملفات 5.3.5)
ترقية 5.3.4→5.3.5 كانت ترجع أي trigger معطل أو مضبوط على وضع خاص إلى الوضع العادي (O).
السبب: الترقية تحذف الـ trigger وتنشئه من جديد، أو تعطله وترجّعه بـ `enable` عادي.
- documents_activity: R → O
- documents_v53_after: D → O
- documents_zcategory: A → O

الدليل في `before-5.3.5.txt`: 8 نجاح، 2 فشل، و2 ما ينطبق.

## الإصلاح (5.3.6)
- v535 (ما وصل الإنتاج، فتعدّل في مكانه):
  - documents_v53_after: نحفظ حالته قبل الحذف والإنشاء، ونرجعها بعدها.
  - التنظيف يعطل فقط الـ triggers اللي تشتغل على UPDATE وتلمس link_note/link_issue وما كانت معطلة أصلاً. بعدها نرجّع كل واحد لحالته بالضبط: always أو replica أو عادي.
- v536:
  - zz_restore_track: نحفظ حالة كل جدول، أو نقرأها من `v536_trigger_state` اللي تركه التراجع. نعيد الإنشاء، ونرجّع D أو A أو R.
- التراجع v536_down:
  - يحفظ الحالات في `v536_trigger_state` (عليه RLS ومسحوبة منه الصلاحيات).
  - **ما يحذف** restore_items وrestore_ops. يسحب الصلاحيات بس، والبيانات تبقى.
  - يرجّع تعريف documents_v53 حق 5.3.5.

## المسارات المفحوصة (`daftar/tests/migration-p06.sh`، حاوية محلية مستقلة mig6test على المنفذ 54330)
- P1: 5.2 → 5.3.5 → 5.3.6
- P2: 5.3.4 → 5.3.6
- P3: 5.3.5 → 5.3.6
- P4: تراجع ثم ترقية من جديد، وتراجع مرتين، وترقية مرتين
- P5: فشل في نص الترقية (المعاملة ترجع كاملة)

في كل مسار نقارن:
- الأعداد، والفلوس، والروابط، والملفات (storage.objects)
- الـ triggers وحالاتها، والقيود، والفهارس
- صلاحيات الجداول والدوال، وRLS، والسياسات، وسياسات Storage
- الدوال والـ views

وبعدها نفحص بمستخدم authenticated حقيقي: المالك يشوف بياناته، والمستخدم من مساحة ثانية ما يشوف شي.

**النتيجة بعد الإصلاح: 44/44 (MIGRATION_P06_PASSED)**، في `after-5.3.6.txt`.

## الصلاحيات المطلوبة (من توثيق PostgreSQL 17 الرسمي)
- `ALTER TABLE ... DISABLE/ENABLE [REPLICA | ALWAYS] TRIGGER`:
  - لازم تكون **مالك الجدول** ("You must own the table to use ALTER TABLE").
  - تعطيل أو تشغيل triggers القيود الداخلية (مثل المفاتيح الأجنبية) يحتاج **superuser**. ملفاتنا ما تلمسها: تسمّي triggers المستخدم بالاسم، وتختار بس اللي tgisinternal = false.
  - المصدر: https://www.postgresql.org/docs/17/sql-altertable.html
- `CREATE TRIGGER`: يحتاج صلاحية TRIGGER على الجدول وEXECUTE على الدالة. https://www.postgresql.org/docs/17/sql-createtrigger.html
- `ENABLE REPLICA` يشتغل بس لما `session_replication_role = replica`. و`ENABLE ALWAYS` يشتغل دايماً. (نفس صفحة ALTER TABLE)
- في Supabase المستضاف الجداول في public ملك الدور `postgres`، وملفات migrations تشتغل به. **ما جربنا هذا على مشروع مستضاف**: كل الفحص محلي، والصلاحيات المذكورة من التوثيق الرسمي ومن الحاوية المحلية (supabase/postgres:17.11.0.004) فقط.

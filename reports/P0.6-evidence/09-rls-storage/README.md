# P0.6-11 — مصفوفة الصلاحيات (RLS وملفات Storage)

## البيئة (محلية ومعزولة، بيانات وهمية)
- Postgres: صورة supabase/postgres:17.11.0.004 على المنفذ 54331، وعليها كل ملفات migrations.
- **خادم Supabase Storage الحقيقي**: supabase/storage-api:v1.25.7 على المنفذ 5001، والملفات على قرص الحاوية. التنزيل يمر عبر Storage API نفسه، ونقارن البايتات بالملف الأصلي. ما اعتمدنا على SELECT من storage.objects كدليل.
- PostgREST v12.2.3 على المنفذ 3010، ودالة المساعد ask نفسها (Deno) على المنفذ 8011.
- بوابة محلية بمسارات Supabase (`/rest/v1` و`/storage/v1` و`/functions/v1/ask`)، ونموذج ذكاء وهمي يسجّل كل طلب يوصله. كذا نتأكد أي مستند يوصل للمساعد.
- مفتاح JWT للاختبار المحلي فقط. ما فيه أي اتصال بمشروع مستضاف.
- **إعدادات محلية فقط** (مذكورة في `tests/perm-stack/start-perm.sh`):
  1. `grant supabase_storage_admin to postgres` عشان ملفات migrations تقدر تنشئ سياسات storage.objects في الصورة المحلية.
  2. صلاحيات Supabase الافتراضية لـ anon وauthenticated على جداول storage. الصورة المحلية ما تعطيها مع `DB_INSTALL_ROLES=false`، والوصول بعدها يحكمه RLS.
  
  هذي الإعدادات **ما هي ادعاء عن Supabase المستضاف**. ما طبقنا أي SQL على مشروع مستضاف.

## طريقة التشغيل
```
bash daftar/tests/perm-stack/start-perm.sh
OUT=/tmp/perm node daftar/tests/perm-stack/perm-matrix.mjs
```

## النتيجة: 146 خانة، 146 PASS، 0 FAIL
- الأدوار (9): مالك، مدير، موظف كامل، موظف محدود (كهرباء وماء بس، بدون رفع أو تعديل)، محاسب، مشاهد، موظف انشالت عضويته، مستخدم من مساحة ثانية، زائر غير مسجل.
- العمليات:
  - القراءة والتفاصيل وسجل النشاط
  - التعديل والحذف
  - البحث
  - التصدير (view ledger)
  - الربط
  - المجاميع (my_workspaces_summary والتنبيهات)
  - المساعد (وش وصل للنموذج فعلاً)
  - تنزيل الملف الأصلي فعلاً، مع مقارنة البايتات
  - الرابط المؤقت: إنشاؤه، يشتغل، ويُرفض بعد ثانيتين من انتهاء مدته
  - بعد تضييق الصلاحية، وبعد إزالة العضو

## ملاحظات بالتصميم (مو ثغرات، لكن لازم تنعرف)
- **الرابط المؤقت اللي انشأ قبل سحب الصلاحية يظل يشتغل لين تنتهي مدته.** هذا سلوك Supabase Storage: الرابط موقّع ومستقل عن الجلسة.
  - التطبيق يعطي مدة 900 ثانية (15 دقيقة)، في `app.js` عند `createSignedUrl(path, 900)`.
  - بعد السحب: التنزيل المباشر ممنوع، ورابط جديد ممنوع.
  - يُنصح بتقليل المدة لو تبي سحب أسرع.
- الموظف المحدود يشوف ملخص المساحة (عدد وأرقام عامة من my_workspaces_summary)، لكن ما يشوف تفاصيل المستندات الممنوعة ولا ملفاتها.

## مراجعة الدوال والعروض المذكورة في الأمر
| العنصر | النتيجة |
|---|---|
| v53_actor_sees | SECURITY DEFINER و`search_path=""`. ما يقدر يستدعيها anon ولا authenticated مباشرة (تُستخدم داخل triggers فقط). |
| actor_name | SECURITY DEFINER و`search_path=""`، وما تُستدعى مباشرة. |
| storage_doc_unused | SECURITY DEFINER و`search_path=""`. تُستدعى عبر RPC لكن ترجع true/false بس. الفحص أكد إنها ما تكشف بيانات. |
| storage_doc_ok / can_edit / can_see / has_perm / is_member | SECURITY DEFINER و`search_path=""`. ما يستدعيها anon، وكلها تعتمد على `auth.uid()`. |
| pg_trigger_depth() | يُستخدم في 5 دوال، كلها حماية من التكرار أو لتخطي سجل النشاط. **ما فيه أي صلاحية تنعطى بناءً عليه**، وهذا اللي انحذف في P0.4. documents_zzredact يحافظ على updated_by القديم داخل trigger متداخل، وما يعطي صلاحية. |
| currency_checks | سياسة القراءة: عضو، والمستند مرئي له. سياسة الإضافة: `checked_by = auth.uid()`، وصلاحية edit، والمستند من نفس المساحة. checked_by ما يقدر أحد يزوره. |
| ledger / rent_schedule / alerts / alerts_all | views بخيار `security_invoker=true`، يعني RLS المستخدم نفسه ينطبق. تأكدنا في المصفوفة: الموظف المحدود ما يشوف صف الفاتورة في ledger. |
| rent_rows | مو SECURITY DEFINER (invoker). |
| v53_key_report | RLS مفعّل، وما فيه صلاحية SELECT لـ authenticated. |

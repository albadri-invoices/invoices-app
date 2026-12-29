# جرد نظام Bills Center (5.3.5)

استخرجناه آلياً من الكود (web/app.js) وقاعدة الاختبار المحلية بعد تطبيق كل الترقيات. السكربت في reports/P0.5-evidence/00-environment/inventory.mjs.

## الملفات

| الملف | الوصف |
|---|---|
| web/index.html | الصفحة الرئيسية للتطبيق (PWA) |
| web/app.js | كل منطق الواجهة: الشاشات والطابور والتقارير والتصدير |
| web/app.css | التصميم |
| web/sw.js | Service Worker (العمل بدون اتصال وتحديث النسخة) |
| web/i18n.js + web/i18n/ | الترجمة (عربي/إنجليزي) |
| web/faq.js | الأسئلة الشائعة |
| web/about.html, web/privacy.html | صفحة التعريف والخصوصية |
| web/config.js | عنوان الخادم والمفتاح العام |
| web/vendor/ | مكتبات (supabase-js، exceljs …) |
| supabase/functions/extract | القراءة الذكية للفواتير (Anthropic) |
| supabase/functions/ask | المساعد |
| supabase/functions/whatsapp | استقبال واتساب |
| supabase/functions/i18n | ترجمة لغات إضافية |
| supabase/migrations/*.sql | 9 ترقيات: init, v41, v42, v43, v50, v51, v52, v53, v535 (جديدة) |
| supabase/rollback/ | التراجع من 5.3 و5.3.5 |
| tools/ | restore-backup.mjs, db-restore.sh, version.mjs, i18n-catalog.mjs |

## الشاشات (VIEWS) — 13

`admin`، `ask`، `docs`، `export`، `faq`، `home`، `live`، `more`، `prop`، `props`، `unit`، `upload`، `vat`

شاشات خارج VIEWS: تسجيل الدخول (renderLogin: البريد ثم رمز التحقق)، إنشاء أول مساحة (renderOnboard)، اختيار الخدمات (renderServicesSetup)، الإعداد (renderSetup).

## النوافذ (sheets) — 5

`openCurrency`، `openDoc`، `openLanguages`، `openServices`، `openWorkspace`، إضافة إلى نوافذ تتبنى داخل الشاشات (تأكيد الحذف، الدعوة، العقد، الوحدة، العملة …).

## أزرار التنقل (data-nav) — 10

`admin`، `ask`، `docs`، `export`، `faq`، `live`، `more`، `props`، `upload`، `vat`

## أزرار الإجراءات (data-act) — 33

`addp`، `addstaff`، `addu`، `adrefresh`، `alldocs`، `askclr`، `backup`، `catadd`، `catadd2`، `csv`، `cur`، `delacc`، `editp`، `editu`، `hijri`، `install`، `lang`، `legacylist`، `logout`، `manual`، `newws`، `qclear`، `qzdel`، `reload`، `rename`، `rev`، `review`، `signoutall`، `svcedit`، `theme`، `unitx`، `vatx`، `xlsx`

## الحقول (input/select/textarea بمعرّف) — 38

`input#askq`، `input#catn`، `input#catn2`، `input#city`، `input#code`، `input#currency_confirmed`، `input#db`، `input#dname`، `input#elec_account`، `input#em`، `input#email`، `input#name`، `input#plan`، `input#q`، `input#reviewed`، `input#scope`، `input#st`، `input#sv`، `input#us`، `input#vfr`، `input#vmo`، `input#vsq`، `input#vto`، `input#waph`، `input#water_account`، `input#wsn`، `select#category_id`، `select#direction`، `select#ey`، `select#kind`، `select#unit_id`، `select#utilities_paid_by`، `select#vcur`، `select#vq`، `select#vy`، `select#wacc`، `textarea#note`، `textarea#notes`


## دوال الخادم (RPC) اللي يناديها التطبيق — 12

`accept_invite`، `admin_set_limits`، `admin_stats`، `create_workspace`، `delete_my_account`، `is_platform_admin`، `legacy_currency_candidates`، `log_event`، `my_workspaces_summary`، `rent_schedule_asof`، `set_services`، `wa_link_code`


## الجداول والعروض اللي يقراها التطبيق — 16

`activity`، `alert_dismissals`، `alerts`، `categories`، `currency_checks`، `doc_keys`، `docs`، `documents`، `invites`، `members`، `properties`، `rent_schedule`، `units`، `usage_monthly`، `wa_links`، `workspaces`


## قاعدة البيانات (بعد 5.3.5)

- الجداول (23): activity, alert_dismissals, app_events, categories, currency_checks, doc_keys, documents, i18n_packs, invites, members, platform_admins, platform_settings, properties, rate_hits, scan_keys, units, usage_monthly, v535_link_backup (جديد، مقفول), v53_key_report, wa_codes, wa_links, wa_seen, workspaces
- العروض (5، كلها security_invoker): alerts, alerts_all, ledger, rent_schedule, system_health
- السياسات: 41 (public + storage). لكل جدول: activity:1, alert_dismissals:3, categories:4, currency_checks:2, doc_keys:1, documents:4, invites:3, members:4, storage.objects:4, properties:4, units:4, usage_monthly:1, wa_links:4, workspaces:2. الجداول الباقية RLS مفعّل بدون سياسة = مقفولة على المستخدم
- الدوال: 70 في public، منها 40 SECURITY DEFINER (كلها search_path ثابت، ولا وحدة ينفذها anon)
- المشغلات: documents (activity, after, before, keys, v53, v53_after, zcategory, zzredact), members.members_guard, properties.properties_activity, units (activity, after), currency_checks.currency_checks_before

## الاختبارات

| الحزمة | الملف |
|---|---|
| DB | tests/db_test.sql |
| DB P0.4 | tests/db_p04_test.sql |
| DB P0.5 (جديد) | tests/db_p05_test.sql |
| فشل متعمد (جديد) | tests/db_intentional_fail.sql |
| المشغّل | tests/run-db-tests.sh |
| Deno | tests/{i18n,extract,ask,whatsapp,ask_p04}_test.ts |
| E2E الرئيسي | tests/e2e/e2e.mjs |
| E2E P0.4 (دفعات/تواريخ/UBL) | tests/e2e/e2e_p04.mjs |
| E2E الجلسات | tests/e2e/e2e_p04_session.mjs |
| E2E الطابور (جديد) | tests/e2e/e2e_p05_queue.mjs |
| E2E المحاسبة (جديد) | tests/e2e/e2e_p05_accounting.mjs |
| PWA HTTPS | tests/e2e/pwa-https.mjs |
| الاسترجاع (رفض) | tests/e2e/restore-negative.mjs |
| الاسترجاع (انقطاع شبكة) | tests/e2e/restore-p04.mjs |
| تنظيف الاسترجاع (جديد) | tests/e2e/restore-cleanup-safety.mjs |
| 10 آلاف مستند | tests/e2e/load10k.mjs |
| الترقية والتراجع | tests/migration-test.sh |

## ما يمكن فحصه محلياً وما لا يمكن

- محلياً: كل الواجهات في Chromium (وFirefox/WebKit إذا متوفرين)، قاعدة البيانات والصلاحيات، الدوال بخادم وهمي، الترقية والتراجع، الاسترجاع، الأداء.
- يحتاج بيئة حقيقية: جوال حقيقي، Supabase مستضاف (staging)، Anthropic حقيقي، واتساب حقيقي، الدفع.

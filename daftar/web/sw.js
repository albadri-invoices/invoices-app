// يحفظ ملفات التطبيق في الجهاز عشان يفتح بسرعة. البيانات نفسها ما تنحفظ هنا.
// الإصدار لازم يطابق ?v= في index.html (يتأكد منه: node tools/version.mjs check)
const V = '5.3.4';
const CACHE = 'kaydly-' + V;
const SHELL = ['./', 'index.html', `app.css?v=${V}`, `app.js?v=${V}`, `config.js?v=${V}`, `i18n.js?v=${V}`, `faq.js?v=${V}`, 'vendor/supabase-2.99.3.js',
  'vendor/jsqr-1.4.0.js', 'vendor/xlsx-mini-0.18.5.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith('daftar-') || k.startsWith('kaydly-')) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // طلبات الخادم (لو كانت على نفس النطاق) ما تمر من هنا: ما تنحفظ، وما تعلّق تبديل النسخة وقت التحديث أو التراجع
  if (/^\/(rest|auth|storage|functions|realtime)\/v1\//.test(u.pathname)) return;
  // الصفحة: من الشبكة أولاً عشان التحديثات توصل، ومن الجهاز إذا ما فيه إنترنت
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('index.html')));
    return;
  }
  // الملفات: من الجهاز أولاً. الترجمات والأيقونات تنحفظ أول ما تنطلب عشان تشتغل بدون إنترنت
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((res) => {
    if (res.ok && /\/(i18n|icons)\//.test(u.pathname)) { const c = res.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); }
    return res;
  })));
});

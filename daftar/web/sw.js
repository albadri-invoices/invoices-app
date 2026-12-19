// يحفظ ملفات التطبيق في الجهاز عشان يفتح بسرعة. البيانات نفسها ما تنحفظ هنا.
const CACHE = 'kaydly-5.2.0';
const SHELL = ['./', 'index.html', 'app.css?v=5.2.0', 'app.js?v=5.2.0', 'config.js?v=5.2.0', 'i18n.js?v=5.2.0', 'faq.js?v=5.2.0', 'vendor/supabase-2.99.3.js',
  'vendor/jsqr-1.4.0.js', 'vendor/xlsx-mini-0.18.5.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith('daftar-') || k.startsWith('kaydly-')) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // الصفحة: من الشبكة أولاً عشان التحديثات توصل، ومن الجهاز إذا ما فيه إنترنت
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});

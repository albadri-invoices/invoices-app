/* Bills Center — اللغات
   النصوص الأصلية بالعربي. لكل لغة ثانية ملف ترجمة: الجاهزة في مجلد i18n/،
   وأي لغة ثانية تترجمها دالة i18n على الخادم أول مرة وتنحفظ للكل. */
(function () {
  'use strict';
  var V = 'a2659d9247';
  // اللغات الجاهزة كملفات (الباقي تنترجم أول ما أحد يطلبها)
  var STATIC = ['bn', 'de', 'en', 'es', 'fa', 'fr', 'hi', 'id', 'ja', 'ko', 'pt', 'ru', 'sw', 'tr', 'ur', 'zh'];
  var RTL = ['ar', 'fa', 'ur', 'he', 'ps', 'ckb', 'ku', 'dv', 'yi', 'sd', 'ug'];
  var NAMES = {
    ar: 'العربية', en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', it: 'Italiano', nl: 'Nederlands',
    tr: 'Türkçe', ru: 'Русский', uk: 'Українська', pl: 'Polski', ro: 'Română', el: 'Ελληνικά', sv: 'Svenska', no: 'Norsk', da: 'Dansk', fi: 'Suomi',
    cs: 'Čeština', hu: 'Magyar', fa: 'فارسی', ur: 'اردو', hi: 'हिन्दी', bn: 'বাংলা', pa: 'ਪੰਜਾਬੀ', ta: 'தமிழ்', te: 'తెలుగు', mr: 'मराठी',
    ml: 'മലയാളം', zh: '中文', ja: '日本語', ko: '한국어', id: 'Bahasa Indonesia', ms: 'Bahasa Melayu', th: 'ไทย', vi: 'Tiếng Việt', tl: 'Filipino',
    sw: 'Kiswahili', am: 'አማርኛ', ha: 'Hausa', yo: 'Yorùbá', zu: 'isiZulu', so: 'Soomaali', he: 'עברית', az: 'Azərbaycanca', kk: 'Қазақша', uz: 'Oʻzbekcha', ne: 'नेपाली', si: 'සිංහල', ps: 'پښتو'
  };
  var CODES = /^[a-z]{2,3}$/;
  function pick() {
    var q = /[?&#]lang=([a-zA-Z-]{2,10})/.exec(location.href);
    var saved = null; try { saved = localStorage.getItem('kaydly.lang'); } catch (e) {}
    var list = [q && q[1], saved].concat(navigator.languages || [navigator.language || 'ar']);
    for (var i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      var c = String(list[i]).toLowerCase().split(/[-_]/)[0];
      if (c === 'iw') c = 'he'; if (c === 'in') c = 'id'; if (c === 'nb' || c === 'nn') c = 'no'; if (c === 'fil') c = 'tl';
      if (CODES.test(c)) return c;
    }
    return 'ar';
  }
  var LANG = pick(), DICT = null;
  var html = document.documentElement;
  function T(s, vars) {
    var r = (DICT && Object.prototype.hasOwnProperty.call(DICT, s) && DICT[s]) || s;
    if (vars) r = r.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? vars[k] : m; });
    return r;
  }
  // يترجم نصوص صفحة ثابتة (صفحة التعريف والخصوصية)
  T.dom = function (root) {
    if (!DICT) return;
    var w = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT, null), n, list = [];
    while ((n = w.nextNode())) list.push(n);
    list.forEach(function (t) {
      var v = t.nodeValue, k = v.trim();
      if (k && DICT[k]) t.nodeValue = v.replace(k, DICT[k]);
    });
    (root || document).querySelectorAll('[placeholder],[title],[aria-label],meta[name=description]').forEach(function (el) {
      ['placeholder', 'title', 'aria-label', 'content'].forEach(function (a) { var v = el.getAttribute(a); if (v && DICT[v.trim()]) el.setAttribute(a, DICT[v.trim()]); });
    });
    if (DICT[document.title]) document.title = DICT[document.title];
  };
  T.lang = function () { return LANG; };
  T.names = NAMES;
  T.set = function (code) { try { localStorage.setItem('kaydly.lang', code); } catch (e) {} location.reload(); };
  window.T = T;
  function apply(lang) {
    LANG = lang; window.KAYDLY_LANG = lang;
    html.lang = lang; html.dir = RTL.indexOf(lang) >= 0 ? 'rtl' : 'ltr';
  }
  function cacheGet(lang) {
    try { var p = JSON.parse(localStorage.getItem('kaydly.i18n.' + lang) || 'null'); return p && p.v === V ? p.s : null; } catch (e) { return null; }
  }
  function cachePut(lang, s) { try { localStorage.setItem('kaydly.i18n.' + lang, JSON.stringify({ v: V, s: s })); } catch (e) {} }
  function getJSON(url, ms) {
    return new Promise(function (ok, no) {
      var x = new XMLHttpRequest(), done = false;
      var t = setTimeout(function () { if (!done) { done = true; x.abort(); no(new Error('timeout')); } }, ms);
      x.open('GET', url); x.onload = function () { if (done) return; done = true; clearTimeout(t); if (x.status === 200) { try { ok(JSON.parse(x.responseText)); } catch (e) { no(e); } } else no(new Error('HTTP ' + x.status)); };
      x.onerror = function () { if (!done) { done = true; clearTimeout(t); no(new Error('net')); } }; x.send();
    });
  }
  function fetchPack(lang) {
    var c = cacheGet(lang); if (c) return Promise.resolve(c);
    var cfg = window.DAFTAR_CONFIG || {};
    var p = STATIC.indexOf(lang) >= 0 ? getJSON('i18n/' + lang + '.json?v=' + V, 8000)
      : cfg.SUPABASE_URL ? getJSON(cfg.SUPABASE_URL + '/functions/v1/i18n?lang=' + lang + '&v=' + V, 9000) : Promise.reject(new Error('no server'));
    return p.then(function (j) { if (!j || !j.s) throw new Error('preparing'); cachePut(lang, j.s); return j.s; });
  }
  var waiting = [];
  T.ready = function (cb) { if (waiting) waiting.push(cb); else cb(); };
  function finish() { var w = waiting; waiting = null; w.forEach(function (f) { try { f(); } catch (e) { console.error(e); } }); }
  apply(LANG);
  if (LANG === 'ar') { finish(); return; }
  // 5.3.5: النص اللي ما انترجم بعد في لغة المستخدم يطلع بالإنجليزي، مو بالعربي (قبل: 164 نص بالعربي في 15 لغة)
  fetchPack(LANG).then(function (s) {
    if (LANG === 'en') { DICT = s; finish(); return; }
    fetchPack('en').then(function (en) { var m = {}, k; for (k in en) m[k] = en[k]; for (k in s) if (s[k]) m[k] = s[k]; DICT = m; finish(); },
      function () { DICT = s; finish(); });
  }, function () {
    // اللغة لسا تنجهز: نعرض بالإنجليزي هالمرة، والمرة الجاية تكون جاهزة
    if (LANG === 'en') { apply('ar'); finish(); return; }
    T.pending = LANG;
    fetchPack('en').then(function (s) { DICT = s; apply('en'); finish(); }, function () { apply('ar'); finish(); });
  });
})();

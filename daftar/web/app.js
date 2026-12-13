/* دفتر 4 — نسخة متعددة المستخدمين
   كل مستخدم له مساحة خاصة (أو أكثر)، ويقدر يدعو غيره بصلاحيات: مالك / محرر / مشاهد / محاسب.
   البيانات في Supabase، والحماية (من يشوف إيش) داخل قاعدة البيانات نفسها. */
(() => {
'use strict';
const CFG = window.DAFTAR_CONFIG || {};
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toLatin = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const KIND = { invoice: 'فاتورة', electricity: 'كهرباء', water: 'ماء', receipt: 'سند / إيصال', lease: 'عقد إيجار', lease_cancel: 'إلغاء عقد', warranty: 'ضمان', other: 'أخرى' };
const ROLE = { owner: 'مالك', editor: 'محرر', viewer: 'مشاهد', accountant: 'محاسب' };
const ROLE_HINT = { editor: 'يرفع ويعدّل', viewer: 'يشوف بس', accountant: 'يشوف ويصدّر للمحاسبة' };
const PLAN = { free: ['مجانية', 30, 1], basic: ['أساسية', 300, 3], pro: ['احترافية', 2000, 10], office: ['مكاتب', 10000, 25] };
const DIR = { out: 'مصروف', in: 'دخل', none: 'للعلم فقط' };
const CUR_AR = { OMR: 'ر.ع', SAR: 'ر.س', AED: 'د.إ', BHD: 'د.ب', KWD: 'د.ك', QAR: 'ر.ق', USD: '$' };
const DEC = c => (c === 'OMR' || c === 'BHD' || c === 'KWD') ? 3 : 2;
const fmtN = (n, cur = 'OMR') => (n == null || n === '' || !isFinite(+n)) ? '—'
  : (+n).toLocaleString('en-US', { minimumFractionDigits: DEC(cur), maximumFractionDigits: DEC(cur) });
const fmtD = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
// أرقام وتواريخ معزولة عشان ما يتلخبط ترتيبها داخل النص العربي
const bN = (n, cur) => `<bdi class="num">${fmtN(n, cur)}</bdi>`;
const bD = d => d ? `<bdi class="num">${fmtD(d)}</bdi>` : '';
const monthName = d => d ? MONTHS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4) : '';
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const ssGet = k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
const ssSet = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) {} };
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };

/* ================= الأيقونات ================= */
const GLYPH = {
  invoice: '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4z" fill="#fff"/><path d="M9 8h6M9 12h6M9 16h4" stroke="#0B8F6E" stroke-width="1.8" stroke-linecap="round"/>',
  electricity: '<path d="M13.5 2 5 13.5h6L9.5 22 19 9.5h-6z" fill="#fff"/>',
  water: '<path d="M12 2.5c3.6 4.6 6.5 8 6.5 11.7a6.5 6.5 0 0 1-13 0C5.5 10.5 8.4 7.1 12 2.5z" fill="#fff"/><path d="M9 14.5a3 3 0 0 0 3 3" stroke="#0A78C2" stroke-width="1.8" fill="none" stroke-linecap="round"/>',
  lease: '<path d="M3 11 12 3.5 21 11v10H3z" fill="#fff"/><rect x="10" y="14" width="4" height="7" rx="1" fill="#6A45E6"/>',
  lease_cancel: '<path d="M5 3h10l4 4v14H5z" fill="#fff"/><path d="m9 11 6 6m0-6-6 6" stroke="#D93A3A" stroke-width="2" stroke-linecap="round"/>',
  receipt: '<rect x="2.5" y="6" width="19" height="12" rx="3" fill="#fff"/><circle cx="12" cy="12" r="3" fill="#11908A"/><path d="M5.5 9.5h1M17.5 14.5h1" stroke="#11908A" stroke-width="1.8" stroke-linecap="round"/>'
};
const ico = (t, cls = '') => `<svg class="ico3d ${cls}" viewBox="0 0 48 48" aria-hidden="true"><rect x="4" y="8" width="40" height="37" rx="13" fill="#000" fill-opacity=".16"/><rect x="4" y="3" width="40" height="38" rx="13" fill="url(#g-${t})"/><rect x="8" y="5" width="32" height="14" rx="8" fill="url(#g-gloss)"/><g transform="translate(12 10)">${GLYPH[t] || GLYPH.invoice}</g></svg>`;
const coin = (cx, cy, s = 1) => `<g transform="translate(${cx} ${cy}) scale(${s})"><path d="M-28 0v10a28 10 0 0 0 56 0V0" fill="url(#g-coin-side)"/><ellipse rx="28" ry="10" fill="url(#g-coin)"/><ellipse rx="18" ry="6" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2"/></g>`;
const HERO_SVG = `<svg class="coins" viewBox="0 0 150 130" aria-hidden="true"><g transform="translate(86 6) rotate(9)"><rect x="-28" y="0" width="56" height="76" rx="8" fill="#000" fill-opacity=".15" transform="translate(4 5)"/><rect x="-28" y="0" width="56" height="76" rx="8" fill="url(#g-paper)"/><path d="M-17 16h34M-17 27h34M-17 38h24" stroke="#8CC8B8" stroke-width="5" stroke-linecap="round"/><path d="M-17 56h18" stroke="#0B8F6E" stroke-width="6" stroke-linecap="round"/></g>${coin(48, 108)}${coin(48, 94)}${coin(48, 80)}${coin(112, 112, .8)}</svg>`;
const I = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  docs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h6"/></svg>',
  cam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-5-5-8 8.5"/></svg>',
  stats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 20V11M12 20V5M19 20v-7"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>'
};
I.home2 = I.home;
I.build = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5l8-2v18M12 8l8 3v10M3 21h18M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2"/></svg>';
I.plus = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
I.users = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>';

/* ================= الحالة ================= */
const S = {
  session: null, user: null, wss: [], ws: null, role: null,
  docs: [], byId: new Map(), props: [], units: [], alerts: [], usage: 0, members: [], invites: [],
  view: 'home', propId: null, unitId: null, membersFor: null,
  f: { q: '', kind: 'all', review: false, unit: '' },
  queue: [], qRunning: false, loading: false, online: navigator.onLine, chan: null,
  chat: [], wsSum: null, waLinks: null, year: null, cb: { fails: 0, until: 0 }
};
const canEdit = () => S.role === 'owner' || S.role === 'editor';
const isOwner = () => S.role === 'owner';
const unitName = id => { const u = S.units.find(x => x.id === id); if (!u) return ''; const p = S.props.find(x => x.id === u.property_id); return (p ? p.name + ' – ' : '') + u.name; };
const docAmount = d => d.kind === 'receipt' ? d.paid_amount : d.amount;

const sb = (CFG.SUPABASE_URL && window.supabase)
  ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

/* ================= التخزين المحلي (IndexedDB) =================
   - cache: آخر نسخة من بيانات كل مساحة، تفتح فوراً وبعدها تتحدث من الخادم (Caching)
   - queue: ملفات الرفع، تبقى حتى لو انقفل التطبيق أو انقطع الإنترنت (Message queue) */
const IDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('no idb'));
    const r = indexedDB.open('daftar', 1);
    r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache'); if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    try {
      const db = await open();
      return await new Promise((res, rej) => { const t = db.transaction(store, mode); const s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); });
    } catch (e) { return undefined; }
  };
  return {
    get: (s, k) => tx(s, 'readonly', st => st.get(k)),
    put: (s, v, k) => tx(s, 'readwrite', st => k === undefined ? st.put(v) : st.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
    all: s => tx(s, 'readonly', st => st.getAll()),
    clear: s => tx(s, 'readwrite', st => st.clear())
  };
})();

/* ================= سجل الأخطاء (Observability) ================= */
let logN = 0;
function logEvent(level, source, code, message, ctx) {
  if (!sb || !S.user || logN++ > 40) return;
  sb.rpc('log_event', { p_level: level, p_source: source, p_code: code ? String(code).slice(0, 60) : null, p_message: String(message || '').slice(0, 500),
    p_ctx: Object.assign({ v: '4.1.0', ua: navigator.userAgent.slice(0, 120), view: S.view, online: navigator.onLine }, ctx || {}), p_ws: S.ws ? S.ws.id : null }).then(() => {}, () => {});
}
window.addEventListener('error', e => logEvent('error', 'js', 'onerror', (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
window.addEventListener('unhandledrejection', e => logEvent('error', 'js', 'promise', String(e.reason && (e.reason.message || e.reason)).slice(0, 300)));

/* ================= أدوات الواجهة ================= */
let toastT;
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}
const errMsg = e => {
  if (!e) return 'صار خطأ';
  if (!navigator.onLine) return 'ما فيه إنترنت';
  const m = e.message || String(e);
  if (/JWT|token is expired|not authenticated/i.test(m)) return 'انتهت الجلسة، سجّل دخولك مرة ثانية';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'تعذر الاتصال بالخادم';
  return m.length > 160 ? m.slice(0, 160) : m;
};
function sheet(html, onClose) {
  closeSheet();
  const el = document.createElement('div');
  el.className = 'sheet'; el.id = 'sheet';
  el.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true">${html}</div>`;
  el.addEventListener('click', e => { if (e.target === el) closeSheet(); });
  el._onClose = onClose;
  document.body.appendChild(el);
  const f = el.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 50);
  return el;
}
function closeSheet() { const el = $('#sheet'); if (el) { el.remove(); if (el._onClose) el._onClose(); } }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

/* ================= البداية والدخول ================= */
async function boot() {
  const sv = location.hash.match(/^#(upload|ask)$/);
  if (sv) { S.startView = sv[1]; history.replaceState(null, '', location.pathname); }
  const j = location.hash.match(/join=([a-f0-9]{32})/i);
  if (j) { lsSet('join', j[1]); history.replaceState(null, '', location.pathname); }
  if (!sb) return renderSetup();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('online', () => { S.online = true; renderTop(); reload(); if (S.queue.some(q => q.st === 'wait')) runQueue(); });
  window.addEventListener('offline', () => { S.online = false; renderTop(); });
  // رابط الدخول من البريد: يدعم الشكلين (#access_token أو ?code / ?token_hash)
  const qs = new URLSearchParams(location.search);
  let linkErr = '';
  if (qs.get('token_hash')) {
    const { error } = await sb.auth.verifyOtp({ token_hash: qs.get('token_hash'), type: qs.get('type') || 'email' });
    if (error) linkErr = 'الرابط انتهت صلاحيته أو استُخدم، اطلب رسالة جديدة';
    history.replaceState(null, '', location.pathname);
  } else if (qs.get('code')) {
    const { error } = await sb.auth.exchangeCodeForSession(qs.get('code'));
    if (error) linkErr = 'الرابط انفتح في متصفح غير اللي طلبت منه الدخول. اكتب بريدك هنا واطلب رسالة جديدة، وافتحها بنفس المتصفح.';
    history.replaceState(null, '', location.pathname);
  }
  const fromLink = /access_token=/.test(location.hash);
  const { data } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'SIGNED_OUT') { S.session = null; S.user = null; stopRealtime(); renderLogin(); }
    else if (session) { S.session = session; S.user = session.user; }
  });
  if (/access_token=|error_description=/.test(location.hash)) {
    const m = decodeURIComponent((location.hash.match(/error_description=([^&]+)/) || [])[1] || '').replace(/\+/g, ' ');
    history.replaceState(null, '', location.pathname);
    if (m && !data.session) linkErr = 'الرابط انتهت صلاحيته أو استُخدم، اطلب رسالة جديدة';
  }
  if (data.session) {
    S.session = data.session; S.user = data.session.user;
    if (fromLink || qs.get('code') || qs.get('token_hash')) toast('تم تسجيل دخولك ✓');
    await afterLogin();
  } else { renderLogin(); if (linkErr) $('#lerr').textContent = linkErr; }
}

function renderSetup() {
  $('#app').innerHTML = `<div class="setup c3d"><h1>دفتر</h1><p>التطبيق جاهز، بس ما تم ربطه بالخادم بعد.</p>
    <p class="muted">املأ رابط المشروع والمفتاح العام في ملف <bdi>config.js</bdi>.</p></div>`;
}

function renderLogin(step = 'email', email = '') {
  const join = lsGet('join');
  $('#app').innerHTML = `<div class="login"><form class="login-card c3d" id="loginForm" novalidate>
    <img src="icons/icon-192.png" alt="" width="72" height="72" style="border-radius:20px">
    <h1>دفتر</h1>
    <p class="muted" style="margin:0">${join ? 'وصلتك دعوة للانضمام. سجّل دخولك بنفس البريد اللي وصلته الدعوة.' : 'فواتيرك وعقود الإيجار في مكان واحد، مرتبة حسب كل عقار.'}</p>
    ${step === 'email' ? `
      <div class="field" style="width:100%"><label for="em">بريدك الإلكتروني</label>
        <input id="em" type="email" inputmode="email" autocomplete="email" dir="ltr" required value="${esc(email)}" autofocus></div>
      <button class="btn primary" style="width:100%" type="submit">أرسل لي رمز الدخول</button>
      <p class="meta">بنرسل لك رسالة فيها رابط دخول (أو رمز من 6 أرقام). ما تحتاج كلمة مرور.</p>`
    : `
      <p style="margin:0">أرسلنا رسالة إلى <bdi dir="ltr">${esc(email)}</bdi></p>
      <div class="banner" style="margin:0;text-align:start">افتح الرسالة واضغط الرابط اللي فيها (مثل «Confirm email address» أو «Log In»). بيفتح لك دفتر وأنت داخل مباشرة.<br>
        إذا كانت الرسالة فيها رمز من 6 أرقام، اكتبه هنا.</div>
      <p class="meta" style="margin:0">ما وصلت؟ شيّك على البريد غير المهم (Junk / Spam).</p>
      <div class="field" style="width:100%"><label for="code">رمز الدخول</label>
        <input id="code" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></div>
      <button class="btn primary" style="width:100%" type="submit">دخول</button>
      <button class="btn ghost small" type="button" id="back">غيّر البريد أو أعد الإرسال</button>`}
    <p class="err" id="lerr"></p></form></div>`;
  const form = $('#loginForm');
  if (step === 'code') {
    $('#back').onclick = () => renderLogin('email', email);
    $('#code').addEventListener('input', e => { e.target.value = toLatin(e.target.value).replace(/\D/g, '').slice(0, 6); if (e.target.value.length === 6) form.requestSubmit(); });
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]'); const er = $('#lerr'); er.textContent = '';
    btn.disabled = true;
    try {
      if (step === 'email') {
        const em = $('#em').value.trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new Error('اكتب البريد بشكل صحيح');
        const { error } = await sb.auth.signInWithOtp({ email: em, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error.status === 429 ? new Error('انتظر شوي قبل ما تطلب رمز جديد') : error;
        renderLogin('code', em);
      } else {
        const code = $('#code').value;
        if (code.length !== 6) throw new Error('الرمز 6 أرقام');
        const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
        if (error) throw new Error('الرمز غير صحيح أو انتهت صلاحيته');
        S.session = data.session; S.user = data.user;
        await afterLogin();
      }
    } catch (x) { er.textContent = errMsg(x); btn.disabled = false; }
  };
}

async function afterLogin() {
  $('#app').innerHTML = '<div class="login"><div class="skeleton" style="width:min(420px,90vw)"></div></div>';
  const join = lsGet('join');
  if (join) {
    const { data, error } = await sb.rpc('accept_invite', { p_token: join });
    lsSet('join', null);
    if (error) toast(errMsg(error), 6000);
    else { lsSet('ws', data); toast('تم انضمامك للمساحة ✓'); }
  }
  await loadWorkspaces();
  if (!S.wss.length) return renderOnboard();
  const want = lsGet('ws');
  await openWorkspace((S.wss.find(w => w.id === want) || S.wss[0]).id);
  if (S.startView && (S.startView !== 'upload' || canEdit())) { go(S.startView); S.startView = null; }
}

async function loadWorkspaces() {
  const [w, m] = await Promise.all([
    sb.from('workspaces').select('id,name,plan,created_at').order('created_at'),
    sb.from('members').select('workspace_id,role').eq('user_id', S.user.id)
  ]);
  if (w.error || m.error) { toast(errMsg(w.error || m.error)); S.wss = []; return; }
  const roles = new Map(m.data.map(x => [x.workspace_id, x.role]));
  S.wss = w.data.filter(x => roles.has(x.id)).map(x => ({ ...x, role: roles.get(x.id) }));
}

function renderOnboard(again = false) {
  $('#app').innerHTML = `<div class="login"><form class="login-card c3d" id="ob">
    <h1>${again ? 'مساحة جديدة' : 'أهلاً فيك 👋'}</h1>
    <p class="muted" style="margin:0">${again ? 'كل مساحة لها مستنداتها وأعضاؤها الخاصين.' : 'خلنا نسوي مساحتك الخاصة. محد يشوفها غيرك إلا اللي تدعوهم.'}</p>
    <div class="field" style="width:100%"><label for="wsn">اسم المساحة</label>
      <input id="wsn" maxlength="80" placeholder="مثلاً: عقارات العائلة" autofocus required></div>
    <button class="btn primary" style="width:100%" type="submit">ابدأ</button>
    ${again ? '<button class="btn ghost small" type="button" id="obc">رجوع</button>' : '<button class="btn ghost small" type="button" id="obo">تسجيل خروج</button>'}
    <p class="err" id="oberr"></p></form></div>`;
  if (again) $('#obc').onclick = () => render();
  else $('#obo').onclick = () => sb.auth.signOut();
  $('#ob').onsubmit = async e => {
    e.preventDefault();
    const name = $('#wsn').value.trim();
    if (!name) return;
    const { data, error } = await sb.rpc('create_workspace', { p_name: name });
    if (error) { $('#oberr').textContent = errMsg(error); return; }
    await loadWorkspaces();
    await openWorkspace(data);
  };
}

/* ================= تحميل البيانات ================= */
const DOC_COLS = 'id,workspace_id,kind,direction,direction_manual,doc_no,doc_date,bill_month,description,party,amount,currency,vat_amount,vat_no,' +
  'account_no,consumer_no,total_payable,ref_no,service,paid_amount,contract_no,landlord,tenant,property_text,start_date,end_date,monthly_rent,months,' +
  'cancel_date,lease_role,warranty_until,property_id,unit_id,linked_id,link_note,link_issue,review_reasons,reviewed,needs_review,note,image_path,source,created_at,updated_at';

async function fetchAll(build) {
  let out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out = out.concat(data);
    if (data.length < 1000) return out;
  }
}

async function openWorkspace(id) {
  const w = S.wss.find(x => x.id === id);
  if (!w) return;
  S.ws = w; S.role = w.role; lsSet('ws', id);
  S.view = 'home'; S.propId = null; S.unitId = null;
  S.docs = []; S.byId = new Map(); S.props = []; S.units = []; S.alerts = []; S.chat = []; S.wsSum = null;
  // نعرض آخر نسخة محفوظة في الجهاز فوراً، وبعدها نحدّث من الخادم
  const c = await IDB.get('cache', cacheKey(id));
  if (c && S.ws && S.ws.id === id) {
    S.docs = c.docs || []; S.byId = new Map(S.docs.map(d => [d.id, d])); S.props = c.props || []; S.units = c.units || [];
    S.alerts = c.alerts || []; S.usage = c.usage || 0; S.cachedAt = c.at;
  }
  render();
  restoreQueue(id);
  await reload();
  startRealtime();
}
const cacheKey = id => 'ws:' + id + ':' + (S.user ? S.user.id : '');

let reloadP = null, reloadAgain = false;
async function reload() {
  if (!S.ws) return;
  if (reloadP) { reloadAgain = true; return reloadP; }
  S.loading = true; renderTop();
  const ws = S.ws.id;
  reloadP = (async () => {
    try {
      const month = today().slice(0, 7) + '-01';
      const [docs, props, units, alerts, usage] = await Promise.all([
        fetchAll(() => sb.from('documents').select(DOC_COLS).eq('workspace_id', ws).order('created_at', { ascending: false })),
        sb.from('properties').select('*').eq('workspace_id', ws).order('name'),
        sb.from('units').select('*').eq('workspace_id', ws).order('name'),
        sb.from('alerts').select('*').eq('workspace_id', ws),
        sb.from('usage_monthly').select('scans').eq('workspace_id', ws).eq('month', month).maybeSingle()
      ]);
      for (const r of [props, units, alerts, usage]) if (r.error) throw r.error;
      if (!S.ws || S.ws.id !== ws) return;
      S.docs = docs; S.byId = new Map(docs.map(d => [d.id, d]));
      S.props = props.data; S.units = units.data; S.alerts = alerts.data;
      S.usage = usage.data ? usage.data.scans : 0;
      S.cachedAt = Date.now();
      IDB.put('cache', { at: S.cachedAt, docs: S.docs, props: S.props, units: S.units, alerts: S.alerts, usage: S.usage }, cacheKey(ws));
    } catch (e) {
      if (navigator.onLine) { toast(errMsg(e)); logEvent('error', 'reload', e.code, errMsg(e)); }
    }
  })();
  await reloadP;
  reloadP = null; S.loading = false;
  if (reloadAgain) { reloadAgain = false; return reload(); }
  render(true);
}

let rtT;
function startRealtime() {
  stopRealtime();
  const id = S.ws.id;
  const bump = () => { clearTimeout(rtT); rtT = setTimeout(() => { if (!S.qRunning) reload(); }, 900); };
  try {
    S.chan = sb.channel('ws-' + id);
    for (const t of ['documents', 'properties', 'units'])
      S.chan.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: 'workspace_id=eq.' + id }, bump);
    S.chan.subscribe();
  } catch (e) { S.chan = null; }
}
function stopRealtime() { if (S.chan) { try { sb.removeChannel(S.chan); } catch (e) {} S.chan = null; } }

/* ================= الهيكل ================= */
function render(keep) {
  if (!S.ws) return;
  if (!$('#main')) {
    $('#app').innerHTML = `<div class="shell">
      <header class="topbar" id="top"></header>
      <main id="main"></main>
      <nav class="nav c3d" id="nav" aria-label="التنقل"></nav></div>`;
  }
  renderTop(); renderNav();
  const y = keep ? window.scrollY : 0;
  const v = VIEWS[S.view] || VIEWS.home;
  $('#main').innerHTML = `<section class="view ${keep ? '' : 'enter'}">${v()}</section>`;
  bindView();
  if (keep) window.scrollTo(0, y); else window.scrollTo(0, 0);
}
function renderTop() {
  const t = $('#top'); if (!t || !S.ws) return;
  const initial = (S.user.email || '?').trim()[0].toUpperCase();
  const st = !S.online ? 'off' : (S.loading || S.qRunning) ? 'busy' : '';
  t.innerHTML = `<div class="brandmark"><img src="icons/icon-192.png" alt=""><div><div>دفتر</div><div class="wsname">${esc(S.ws.name)}</div></div></div>
    <span class="sp"></span>
    <span class="sync ${st}"><i></i><span>${!S.online ? 'بدون إنترنت' : st ? 'جاري التحديث' : 'محدّث'}</span></span>
    <button class="avatar" data-nav="more" aria-label="الحساب">${esc(initial)}</button>`;
}
function renderNav() {
  const n = $('#nav'); if (!n) return;
  const rev = S.docs.filter(d => d.needs_review).length;
  const b = (v, ic, l, badge) => `<button data-nav="${v}" ${S.view === v ? 'aria-current="page"' : ''}>${ic}<span>${l}</span>${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
  n.innerHTML = b('home', I.home, 'الرئيسية') + b('docs', I.docs, 'المستندات', rev || '') +
    (canEdit() ? `<button class="fab" data-nav="upload" aria-label="رفع مستندات">${I.cam}</button>` : b('export', I.dl, 'تصدير')) +
    b('props', I.build, 'عقاراتي') + b('more', I.more, 'المزيد');
  if (S.view === 'upload') { const f = n.querySelector('.fab'); if (f) f.setAttribute('aria-current', 'page'); }
}
document.addEventListener('click', e => {
  const nav = e.target.closest('[data-nav]');
  if (nav) { e.preventDefault(); go(nav.dataset.nav); }
});
function go(v, opts = {}) {
  closeSheet();
  S.view = v;
  if ('prop' in opts) S.propId = opts.prop;
  if ('unit' in opts) S.unitId = opts.unit;
  if (v === 'more') { loadMembers(); loadMoreExtras(); }
  render();
}

/* ================= الشاشات ================= */
const VIEWS = {};
let binders = [];
const bind = fn => { binders.push(fn); return ''; };
function bindView() { const b = binders; binders = []; b.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

/* ---------- الرئيسية ---------- */
VIEWS.home = () => {
  const m0 = today().slice(0, 7);
  const cur = mainCurrency();
  let inM = 0, outM = 0;
  const byMonth = new Map();
  for (const d of S.docs) {
    if (d.direction !== 'in' && d.direction !== 'out') continue;
    const dt = d.bill_month || d.doc_date; const a = docAmount(d);
    if (!dt || a == null) continue;
    const ym = dt.slice(0, 7);
    const r = byMonth.get(ym) || { in: 0, out: 0 }; r[d.direction] += +a; byMonth.set(ym, r);
    if (ym === m0) { if (d.direction === 'in') inM += +a; else outM += +a; }
  }
  const months = []; const now = new Date();
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
  const mx = Math.max(1, ...months.map(m => (byMonth.get(m) || { out: 0 }).out));
  const rev = S.docs.filter(d => d.needs_review).length;
  const recent = S.docs.slice(0, 5);
  return `
  <div class="hero">
    <div><div class="lbl">مصاريف ${MONTHS[now.getMonth()]}</div>
      <div class="total num">${fmtN(outM, cur)}<small>${CUR_AR[cur] || cur}</small></div>
      <div class="sub">الدخل هذا الشهر: <bdi class="num">${fmtN(inM, cur)}</bdi></div></div>
    ${typeof HERO_SVG !== 'undefined' ? HERO_SVG : ''}
    <div class="chips">
      <span class="chip">${S.docs.length} مستند</span>
      ${rev ? `<button class="chip" data-act="rev">${rev} تحتاج مراجعة</button>` : ''}
      <span class="chip">${S.units.length} وحدة</span>
    </div>
  </div>
  ${canEdit() ? `<div class="quick">
    <label class="btn primary">${I.cam}<span>صوّر مستند</span><input type="file" accept="image/*" capture="environment" data-up></label>
    <label class="btn">${I.img}<span>رفع عدة ملفات</span><input type="file" accept="image/*,application/pdf" multiple data-up></label>
  </div>` : ''}
  <button class="askcard c3d" data-nav="ask"><span class="ask-ic">✦</span><span class="r-main"><strong>اسأل دفترك</strong><span class="muted">«كم دفعت كهرباء على العمارة في 2025؟»</span></span></button>
  <div class="h-sec"><h2>التنبيهات</h2>${S.alerts.length ? `<span class="chip bad">${S.alerts.length}</span>` : ''}</div>
  ${alertsHtml()}
  <div class="h-sec"><h2>آخر 6 شهور</h2><span class="muted" style="font-size:13px">المصاريف</span></div>
  <div class="panel c3d"><div class="bars">${months.map(m => { const v = (byMonth.get(m) || { out: 0 }).out; return `<div class="bar-row"><span>${MONTHS[+m.slice(5) - 1]}</span><div class="bar"><i style="width:${Math.round(v / mx * 100)}%"></i></div><bdi class="num">${fmtN(v, cur)}</bdi></div>`; }).join('')}</div></div>
  ${recent.length ? `<div class="h-sec"><h2>آخر ما انرفع</h2><button class="btn ghost small" data-nav="docs">الكل</button></div>
  <div class="rows c3d">${recent.map(rowHtml).join('')}</div>` : emptyStart()}
  ${bind(bindRows)}${bind(bindUpInputs)}${bind(() => { const r = $('[data-act=rev]'); if (r) r.onclick = () => { S.f.review = true; go('docs'); }; })}${bind(bindAlerts)}`;
};
function emptyStart() {
  return `<div class="empty c3d"><strong>ابدأ بأول مستند</strong>صوّر فاتورة كهرباء أو عقد إيجار، والنظام يقرأه ويرتبه لك.
    <br><br>${canEdit() ? 'نصيحة: أضف عقاراتك ووحداتك مع أرقام حسابات الكهرباء، عشان الفواتير تنربط فيها تلقائياً.' : ''}</div>`;
}
function mainCurrency() {
  const c = {}; for (const d of S.docs) c[d.currency] = (c[d.currency] || 0) + 1;
  return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'OMR';
}
function alertsHtml() {
  if (!S.alerts.length) return `<div class="panel c3d muted" style="text-align:center">كل شي تمام، ما فيه تنبيهات ✓</div>`;
  const order = { rent_late: 0, lease_ending: 1, bill_spike: 2, dup_amount: 3, warranty_ending: 4, receipt_unlinked: 5 };
  const list = S.alerts.slice().sort((a, b) => (order[a.alert] ?? 9) - (order[b.alert] ?? 9) || String(a.ref_date).localeCompare(String(b.ref_date)));
  const cur = mainCurrency();
  return `<div class="alerts c3d">${list.slice(0, 14).map(a => {
    const where = a.unit_id ? unitName(a.unit_id) : '';
    let cls, ic, t, s;
    if (a.alert === 'rent_late') { cls = 'late'; ic = '!'; t = `إيجار متأخر: ${esc(a.label || 'مستأجر')}`; s = `${a.n} ${a.n === 1 ? 'شهر' : 'شهور'} · المتبقي ${bN(a.amount, cur)} · من ${bD(a.ref_date)}`; }
    else if (a.alert === 'lease_ending') { cls = 'ending'; ic = '⏳'; t = `عقد ينتهي بعد ${a.n} يوم`; s = `${esc(a.label || '')} · ينتهي ${bD(a.ref_date)}`; }
    else if (a.alert === 'bill_spike') { cls = 'spike'; ic = '↑'; t = `فاتورة أعلى بـ ${a.n}% من نفس الشهر السنة الماضية`; s = `حساب ${esc(a.label || '')} · ${monthName(a.ref_date)} · ${bN(a.amount, cur)} مقابل ${bN(a.other_amount, cur)}`; }
    else if (a.alert === 'dup_amount') { cls = 'spike'; ic = '×2'; t = `نفس المبلغ لنفس المورد مرتين`; s = `${esc(a.label || '')} · ${bN(a.amount, cur)} · الفرق ${a.n} يوم — تأكد إنك ما دفعت مرتين`; }
    else if (a.alert === 'warranty_ending') { cls = 'ending'; ic = '🛡'; t = `ضمان ينتهي بعد ${a.n} يوم`; s = `${esc(a.label || '')} · ينتهي ${bD(a.ref_date)}`; }
    else { cls = 'unlinked'; ic = '?'; t = 'سند غير مربوط'; s = `${esc(a.label || '')} · ${bN(a.amount, cur)} · ${bD(a.ref_date)} — ما لقينا الفاتورة أو العقد حقه`; }
    const canX = canEdit() && a.alert !== 'rent_late';
    return `<div class="aw"><button class="alert ${cls}" data-doc="${a.doc_id}" data-al="${a.alert}"><span class="dot">${ic}</span><span class="r-main"><span class="a-t">${t}</span><span class="a-s">${s}${where ? ' · ' + esc(where) : ''}</span></span></button>
      ${canX ? `<button class="a-x" data-dis="${a.alert}|${a.doc_id}" aria-label="إخفاء التنبيه" title="إخفاء">✕</button>` : ''}</div>`;
  }).join('')}</div>`;
}
function bindAlerts() {
  $$('.alert[data-doc]').forEach(b => b.onclick = () => {
    const a = S.alerts.find(x => x.doc_id === b.dataset.doc && x.alert === b.dataset.al);
    if (a && a.unit_id && (a.alert === 'rent_late' || a.alert === 'lease_ending')) go('unit', { unit: a.unit_id });
    else openDoc(b.dataset.doc);
  });
  $$('[data-dis]').forEach(b => b.onclick = async () => {
    const [alert, doc] = b.dataset.dis.split('|');
    const { error } = await sb.from('alert_dismissals').insert({ workspace_id: S.ws.id, alert, doc_id: doc });
    if (error && error.code !== '23505') return toast(errMsg(error));
    S.alerts = S.alerts.filter(x => !(x.alert === alert && x.doc_id === doc));
    toast('انخفى التنبيه'); render(true);
  });
}

/* ---------- صف مستند ---------- */
function rowHtml(d) {
  const amt = docAmount(d);
  const info = d.direction === 'none';
  const meta = [];
  const dt = d.kind === 'electricity' || d.kind === 'water' ? monthName(d.bill_month) : fmtD(d.doc_date || d.start_date);
  if (dt) meta.push('<bdi>' + esc(dt) + '</bdi>');
  if (d.unit_id) meta.push(esc(unitName(d.unit_id)));
  const tags = [];
  if (d.needs_review) tags.push('<span class="tag warn">مراجعة</span>');
  if (d.direction === 'in') tags.push('<span class="tag t">دخل</span>');
  if (d.source === 'qr') tags.push('<span class="tag t">QR</span>');
  if (d.warranty_until) { const left = Math.round((new Date(d.warranty_until) - new Date(today())) / 864e5); tags.push(left >= 0 ? `<span class="tag ${left <= 45 ? 'warn' : 't'}">ضمان ${left} يوم</span>` : '<span class="tag">ضمان منتهي</span>'); }
  const k = KIND[d.kind] ? d.kind : 'invoice';
  return `<button class="row" data-doc="${d.id}">${ico(GLYPH[k] ? k : 'invoice')}
    <span class="r-main"><span class="r-desc">${esc(d.description || KIND[d.kind])}</span>
    <span class="r-meta"><span class="tag t">${KIND[d.kind] || ''}</span>${meta.join(' · ')} ${tags.join(' ')}</span>
    ${d.link_note || d.link_issue ? `<span class="r-note">${esc(d.link_issue || d.link_note)}</span>` : ''}</span>
    <span class="r-amt"><span class="a ${info ? 'info' : ''} num">${amt == null ? '—' : fmtN(amt, d.currency)}</span><span class="c">${info ? DIR.none : (CUR_AR[d.currency] || d.currency)}</span></span></button>`;
}
function bindRows() { $$('.row[data-doc]').forEach(b => b.onclick = () => openDoc(b.dataset.doc)); }

/* ---------- المستندات ---------- */
VIEWS.docs = () => {
  const f = S.f;
  const q = toLatin(f.q).trim().toLowerCase();
  let list = S.docs.filter(d => (f.kind === 'all' || (f.kind === 'warr' ? !!d.warranty_until : d.kind === f.kind)) && (!f.review || d.needs_review) && (!f.unit || d.unit_id === f.unit));
  if (q) list = list.filter(d => [d.description, d.party, d.doc_no, d.account_no, d.contract_no, d.tenant, d.landlord, d.property_text, d.note, unitName(d.unit_id)]
    .some(x => x && toLatin(x).toLowerCase().includes(q)));
  if (f.kind === 'warr') list.sort((a, b) => String(a.warranty_until).localeCompare(String(b.warranty_until)));
  else list.sort((a, b) => String(b.bill_month || b.doc_date || b.start_date || b.created_at).localeCompare(String(a.bill_month || a.doc_date || a.start_date || a.created_at)));
  const shown = list.slice(0, 300);
  const groups = new Map();
  for (const d of shown) { const k = (d.bill_month || d.doc_date || d.start_date || d.created_at || '').slice(0, 7) || 'بدون تاريخ'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  const kinds = ['all', 'invoice', 'electricity', 'water', 'receipt', 'lease', 'lease_cancel', 'warr'];
  return `
  <div class="h-sec"><h1>المستندات</h1>${canEdit() ? `<button class="btn small" data-act="manual">${I.plus}إدخال يدوي</button>` : ''}</div>
  <div class="searchbar"><input class="input" type="search" id="q" placeholder="ابحث: رقم، اسم، حساب، مستأجر…" value="${esc(f.q)}"></div>
  <div class="filters-row">
    ${kinds.map(k => `<button class="chip" data-kind="${k}" aria-pressed="${f.kind === k}">${k === 'all' ? 'الكل' : k === 'warr' ? 'الضمانات' : KIND[k]}</button>`).join('')}
    <button class="chip warn" data-act="review" aria-pressed="${f.review}">تحتاج مراجعة</button>
    ${f.unit ? `<button class="chip" data-act="unitx" aria-pressed="true">${esc(unitName(f.unit))} ✕</button>` : ''}
  </div>
  <p class="meta">${list.length} مستند${list.length > shown.length ? ` (يظهر أول ${shown.length}، استخدم البحث)` : ''}</p>
  ${shown.length ? [...groups].map(([k, ds]) => `<div class="month-h"><h3>${/^\d{4}-\d{2}$/.test(k) ? monthName(k + '-01') : k}</h3><span>${ds.length}</span></div>
    <div class="rows c3d">${ds.map(rowHtml).join('')}</div>`).join('') : `<div class="empty c3d"><strong>ما فيه نتائج</strong>جرّب تغيّر البحث أو الفلتر.</div>`}
  ${bind(() => {
    bindRows();
    const qi = $('#q'); let t;
    qi.oninput = () => { clearTimeout(t); t = setTimeout(() => { S.f.q = qi.value; const pos = qi.selectionStart; render(true); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); }, 250); };
    $$('[data-kind]').forEach(b => b.onclick = () => { S.f.kind = b.dataset.kind; render(true); });
    $('[data-act=review]').onclick = () => { S.f.review = !S.f.review; render(true); };
    const ux = $('[data-act=unitx]'); if (ux) ux.onclick = () => { S.f.unit = ''; render(true); };
    const m = $('[data-act=manual]'); if (m) m.onclick = () => editDoc(null);
  })}`;
};

/* ---------- نافذة المستند ---------- */
const FD = {
  doc_no: ['رقم المستند', 'text'], doc_date: ['التاريخ', 'date'], bill_month: ['الشهر', 'month'], description: ['الوصف', 'text', 1],
  party: ['الجهة / البائع', 'text'], amount: ['المبلغ', 'num'], currency: ['العملة', 'cur'], vat_amount: ['ضريبة القيمة المضافة', 'num'],
  vat_no: ['الرقم الضريبي', 'text'], account_no: ['رقم الحساب', 'text'], total_payable: ['إجمالي المستحق بالفاتورة', 'num'],
  service: ['السند لـ', 'svc'], paid_amount: ['المبلغ المدفوع', 'num'], ref_no: ['رقم الفاتورة المدفوعة', 'text'],
  contract_no: ['رقم العقد', 'text'], landlord: ['المؤجر', 'text'], tenant: ['المستأجر', 'text'], property_text: ['العقار (كما في المستند)', 'text', 1],
  start_date: ['بداية العقد', 'date'], end_date: ['نهاية العقد', 'date'], monthly_rent: ['الإيجار الشهري', 'num'], cancel_date: ['تاريخ الإلغاء', 'date'],
  warranty_until: ['الضمان ساري حتى', 'date'], lease_role: ['أنا في هذا العقد', 'role']
};
const KF = {
  invoice: ['party', 'doc_no', 'doc_date', 'amount', 'currency', 'vat_amount', 'vat_no', 'warranty_until', 'description'],
  electricity: ['account_no', 'bill_month', 'doc_no', 'amount', 'total_payable', 'currency', 'party', 'property_text'],
  water: ['account_no', 'bill_month', 'doc_no', 'amount', 'total_payable', 'currency', 'party', 'property_text'],
  receipt: ['service', 'doc_no', 'doc_date', 'paid_amount', 'currency', 'ref_no', 'account_no', 'tenant', 'contract_no', 'bill_month', 'description'],
  lease: ['contract_no', 'tenant', 'landlord', 'property_text', 'start_date', 'end_date', 'monthly_rent', 'currency', 'account_no', 'lease_role'],
  lease_cancel: ['contract_no', 'tenant', 'landlord', 'cancel_date', 'start_date', 'end_date', 'monthly_rent', 'currency'],
  warranty: ['party', 'description', 'doc_date', 'warranty_until'], other: ['description', 'doc_date', 'amount', 'currency', 'party']
};
const NUMS = new Set(['amount', 'vat_amount', 'total_payable', 'paid_amount', 'monthly_rent']);

function unitOptions(sel) {
  return `<option value="">— بدون —</option>` + S.props.map(p => {
    const us = S.units.filter(u => u.property_id === p.id);
    return us.length ? `<optgroup label="${esc(p.name)}">${us.map(u => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
}
function fieldHtml(k, d, ro) {
  const [l, t, full] = FD[k]; const v = d[k];
  const dis = ro ? 'disabled' : '';
  let input;
  if (t === 'cur') input = `<select name="${k}" ${dis}>${Object.keys(CUR_AR).map(c => `<option ${c === (v || 'OMR') ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
  else if (t === 'svc') input = `<select name="${k}" ${dis}><option value="">—</option>${[['electricity', 'كهرباء'], ['water', 'ماء'], ['rent', 'إيجار'], ['other', 'أخرى']].map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${b}</option>`).join('')}</select>`;
  else if (t === 'role') input = `<select name="${k}" ${dis}><option value="">تلقائي</option><option value="landlord" ${v === 'landlord' ? 'selected' : ''}>المؤجر (الإيجار دخل لي)</option><option value="tenant" ${v === 'tenant' ? 'selected' : ''}>المستأجر (الإيجار مصروف علي)</option></select>`;
  else if (t === 'month') input = `<input name="${k}" type="month" value="${esc(v ? v.slice(0, 7) : '')}" ${dis}>`;
  else if (t === 'date') input = `<input name="${k}" type="date" value="${esc(v || '')}" ${dis}>`;
  else if (t === 'num') input = `<input name="${k}" inputmode="decimal" dir="ltr" value="${v == null ? '' : esc(v)}" ${dis}>`;
  else input = `<input name="${k}" value="${esc(v || '')}" ${['doc_no', 'account_no', 'contract_no', 'ref_no', 'vat_no'].includes(k) ? 'dir="ltr"' : ''} ${dis}>`;
  return `<div class="field ${full ? 'full' : ''}"><label>${l}</label>${input}</div>`;
}

async function openDoc(id) {
  const d = S.byId.get(id);
  if (!d) { toast('المستند غير موجود (يمكن انحذف)'); return; }
  editDoc(d);
}

function editDoc(d0, draft) {
  const isNew = !d0;
  const d = Object.assign({ kind: 'invoice', currency: mainCurrency(), direction: 'out', review_reasons: [] }, d0 || {}, draft || {});
  const ro = !canEdit();
  const kf = KF[d.kind] || KF.other;
  const reasons = (d0 && d0.review_reasons) || [];
  const linked = d0 && d0.linked_id ? S.byId.get(d0.linked_id) : null;
  const children = d0 ? S.docs.filter(x => x.linked_id === d0.id) : [];
  const el = sheet(`
    <div class="flex"><h2 class="grow">${isNew ? 'مستند جديد' : esc(d.description || KIND[d.kind])}</h2><button class="btn small ghost" data-x>إغلاق</button></div>
    ${d0 && d0.image_path ? `<div class="photo" id="ph">جاري تحميل الصورة…</div>` : ''}
    ${d0 && d0.needs_review ? `<div class="banner warn">يحتاج مراجعة: ${esc([...reasons, d0.link_issue].filter(Boolean).join(' · '))}</div>` : ''}
    ${d0 && d0.link_note ? `<div class="note">${esc(d0.link_note)}</div>` : ''}
    ${d0 && d0.note ? `<div class="note">${esc(d0.note)}</div>` : ''}
    ${linked ? `<button class="btn small" data-open="${linked.id}">مربوط بـ: ${esc(linked.description || KIND[linked.kind])}</button>` : ''}
    ${children.length ? `<div class="list-tight"><p class="meta">مستندات مربوطة بهذا:</p>${children.map(c => `<button class="btn small" data-open="${c.id}">${esc(c.description || KIND[c.kind])} · ${fmtN(docAmount(c), c.currency)}</button>`).join('')}</div>` : ''}
    <form id="df" class="fields">
      <div class="field"><label>النوع</label><select name="kind" ${ro ? 'disabled' : ''}>${Object.keys(KIND).map(k => `<option value="${k}" ${k === d.kind ? 'selected' : ''}>${KIND[k]}</option>`).join('')}</select></div>
      <div class="field"><label>الوحدة</label><select name="unit_id" ${ro ? 'disabled' : ''}>${unitOptions(d.unit_id)}</select></div>
      ${kf.map(k => fieldHtml(k, d, ro)).join('')}
      <div class="field"><label>يُحسب كـ</label><select name="direction" ${ro ? 'disabled' : ''}>${Object.keys(DIR).map(k => `<option value="${k}" ${k === d.direction ? 'selected' : ''}>${DIR[k]}</option>`).join('')}</select></div>
      <div class="field full"><label>ملاحظتك</label><textarea name="note" maxlength="500" ${ro ? 'disabled' : ''}>${esc(isNew ? '' : (d.note || ''))}</textarea></div>
      ${!ro && d0 && d0.needs_review ? `<label class="check full"><input type="checkbox" name="reviewed"> راجعت البيانات وهي صحيحة</label>` : ''}
    </form>
    ${!ro ? `<div class="actions-row"><button class="btn primary" data-save>${isNew ? 'حفظ' : 'حفظ التعديل'}</button>
      ${d0 && isOwner() ? `<button class="btn danger" data-del>حذف</button>` : ''}</div>` : ''}
    <p class="err" id="derr"></p>
    ${d0 ? `<p class="meta">المصدر: ${{ ai: 'قراءة ذكية', qr: 'رمز QR', manual: 'إدخال يدوي', import: 'استيراد' }[d0.source] || ''} · أُضيف ${fmtD((d0.created_at || '').slice(0, 10))}</p>` : ''}`);
  el.querySelector('[data-x]').onclick = closeSheet;
  $$('[data-open]', el).forEach(b => b.onclick = () => openDoc(b.dataset.open));
  if (d0 && d0.image_path) loadPhoto(d0.image_path, $('#ph', el));
  const form = $('#df', el);
  form.kind.onchange = () => { const cur = readForm(form, d); cur.kind = form.kind.value; editDoc(d0, cur); };
  const sv = el.querySelector('[data-save]');
  if (sv) sv.onclick = () => saveDoc(d0, readForm(form, d), sv);
  const del = el.querySelector('[data-del]');
  if (del) del.onclick = () => deleteDoc(d0);
}
function readForm(form, base) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    let v = el.type === 'checkbox' ? el.checked : el.value.trim();
    if (el.type === 'checkbox') { o[el.name] = v; continue; }
    if (NUMS.has(el.name)) { v = toLatin(v).replace(/[,٬\s]/g, '').replace('٫', '.'); v = v === '' ? null : (isFinite(+v) ? +v : base[el.name]); }
    else if (el.type === 'month') v = v ? v + '-01' : null;
    else if (v === '') v = null;
    o[el.name] = v;
  }
  return o;
}
const UPD = ['kind', 'direction', 'doc_no', 'doc_date', 'bill_month', 'description', 'party', 'amount', 'currency', 'vat_amount', 'vat_no', 'account_no',
  'total_payable', 'ref_no', 'service', 'paid_amount', 'contract_no', 'landlord', 'tenant', 'property_text', 'start_date', 'end_date', 'monthly_rent',
  'cancel_date', 'lease_role', 'warranty_until', 'unit_id', 'note'];
async function saveDoc(d0, v, btn) {
  const er = $('#derr'); er.textContent = '';
  const row = {};
  for (const k of UPD) if (k in v) row[k] = v[k];
  if (!row.currency) row.currency = 'OMR';
  if ('lease_role' in v) row.lease_role_manual = !!v.lease_role;
  if (d0) {
    for (const k of Object.keys(row)) if ((row[k] ?? null) === (d0[k] ?? null) || String(row[k] ?? '') === String(d0[k] ?? '')) delete row[k];
    if ('direction' in row) row.direction_manual = true;
    if ('unit_id' in row) row.link_manual = true;
    if (v.reviewed) row.reviewed = true;
    if (!Object.keys(row).length) { closeSheet(); return; }
  } else {
    row.workspace_id = S.ws.id; row.source = 'manual';
    if (v.direction && v.direction !== 'out') row.direction_manual = true;
  }
  if ('lease_role' in row && !row.lease_role) { delete row.lease_role; row.lease_role_manual = false; }
  btn.disabled = true;
  const q = d0 ? sb.from('documents').update(row).eq('id', d0.id).select(DOC_COLS).single()
               : sb.from('documents').insert(row).select(DOC_COLS).single();
  const { data, error } = await q;
  btn.disabled = false;
  if (error) { er.textContent = error.code === 'PT409' ? '⚠️ ' + error.message : errMsg(error); return; }
  upsertLocal(data);
  closeSheet(); toast('تم الحفظ ✓');
  reload();
}
function upsertLocal(d) {
  const i = S.docs.findIndex(x => x.id === d.id);
  if (i >= 0) S.docs[i] = d; else S.docs.unshift(d);
  S.byId.set(d.id, d);
  render(true);
}
async function deleteDoc(d) {
  if (!confirm('متأكد تبي تحذف هذا المستند؟ ما يمكن التراجع.')) return;
  const { error } = await sb.from('documents').delete().eq('id', d.id);
  if (error) { toast(errMsg(error)); return; }
  if (d.image_path) sb.storage.from('docs').remove([d.image_path]).catch(() => {});
  S.docs = S.docs.filter(x => x.id !== d.id); S.byId.delete(d.id);
  closeSheet(); toast('انحذف'); render(true); reload();
}
const photoCache = new Map();
async function loadPhoto(path, box) {
  if (!box) return;
  try {
    let url = photoCache.get(path);
    if (!url || url.exp < Date.now()) {
      const { data, error } = await sb.storage.from('docs').createSignedUrl(path, 900);
      if (error) throw error;
      url = { u: data.signedUrl, exp: Date.now() + 800e3 }; photoCache.set(path, url);
    }
    if (/\.pdf$/i.test(path)) box.innerHTML = `<a class="btn small" href="${esc(url.u)}" target="_blank" rel="noopener">افتح ملف PDF</a>`;
    else { box.innerHTML = `<img alt="صورة المستند" src="${esc(url.u)}">`; box.querySelector('img').onclick = () => box.classList.toggle('zoom'); }
  } catch (e) { box.textContent = 'تعذر تحميل الصورة'; }
}

/* ---------- الرفع ---------- */
VIEWS.upload = () => {
  if (!canEdit()) return `<div class="empty c3d"><strong>ما عندك صلاحية الرفع</strong>صلاحيتك في هذي المساحة: ${ROLE[S.role]}.</div>`;
  const lim = PLAN[S.ws.plan] || PLAN.free;
  const c = { ok: 0, dup: 0, bad: 0, rev: 0, wait: 0 };
  for (const q of S.queue) { if (q.st === 'ok') { c.ok++; if (q.rev) c.rev++; } else if (q.st === 'dup') c.dup++; else if (q.st === 'bad') c.bad++; else c.wait++; }
  return `
  <h1>رفع المستندات</h1>
  <label class="drop c3d">${ico('invoice', 'lg')}<strong>اختر صور أو ملفات PDF</strong>
    <span class="muted">تقدر تختار عشرات الملفات مرة وحدة. المكرر يترفض تلقائياً مع ذكر السبب.</span>
    <input type="file" accept="image/*,application/pdf" multiple data-up></label>
  <label class="btn primary">${I.cam}<span>صوّر الحين</span><input type="file" accept="image/*" capture="environment" data-up style="position:absolute;inset:0;opacity:0"></label>
  <div class="panel c3d usage"><div class="flex"><span class="grow">القراءات الذكية هذا الشهر</span><bdi class="num">${S.usage} / ${lim[1]}</bdi></div>
    <div class="progress"><i style="width:${Math.min(100, S.usage / lim[1] * 100)}%"></i></div>
    <p class="meta">الفواتير الإلكترونية اللي فيها رمز QR تنقرأ بدون ما تنحسب من رصيدك.</p></div>
  ${S.queue.length ? `<div class="q-sum">
      ${c.ok ? `<span class="chip ok">${c.ok} انحفظ</span>` : ''}${c.rev ? `<span class="chip warn">${c.rev} يحتاج مراجعة</span>` : ''}
      ${c.dup ? `<span class="chip dup">${c.dup} مكرر</span>` : ''}${c.bad ? `<span class="chip bad">${c.bad} تعذر</span>` : ''}${c.wait ? `<span class="chip">${c.wait} بالانتظار</span>` : ''}
      ${!S.qRunning ? '<button class="chip" data-act="qclear">مسح القائمة</button>' : ''}</div>
    <div class="rows c3d">${S.queue.map(qHtml).join('')}</div>` : ''}
  ${bind(bindUpInputs)}${bind(bindQueue)}`;
};
function qHtml(q) {
  return `<div class="q-item ${q.st}" data-q="${q.id}">
    ${q.thumb ? `<img src="${q.thumb}" alt="">` : `<img alt="">`}
    <div class="q-txt"><div class="q-name">${esc(q.title || q.name)}</div><div class="q-msg">${esc(q.msg)}</div>
    ${q.st === 'dup' && q.dupId ? `<div class="dupcard">${esc(q.dupMsg)} <button class="btn ghost small" data-open="${q.dupId}">افتح الموجود</button></div>` : ''}</div>
    ${q.st === 'ok' && q.docId ? `<button class="btn small" data-open="${q.docId}">${q.rev ? 'راجع' : 'افتح'}</button>` : ''}
    ${q.st === 'bad' && q.retry ? `<button class="btn small" data-retry="${q.id}">إعادة</button>` : ''}
  </div>`;
}
function bindQueue() {
  $$('[data-open]').forEach(b => b.onclick = () => openDoc(b.dataset.open));
  $$('[data-retry]').forEach(b => b.onclick = () => { const q = S.queue.find(x => x.id === b.dataset.retry); if (q) { q.st = 'wait'; q.msg = 'بالانتظار'; q.tries = 0; q.nextAt = 0; runQueue(); render(true); } });
  const cl = $('[data-act=qclear]'); if (cl) cl.onclick = () => { S.queue.forEach(q => { if (q.thumb) URL.revokeObjectURL(q.thumb); IDB.del('queue', q.id); }); S.queue = []; render(true); };
}
function bindUpInputs() {
  $$('input[data-up]').forEach(inp => inp.onchange = () => {
    const files = Array.from(inp.files || []); inp.value = '';
    if (!files.length) return;
    for (const f of files) {
      const q = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: S.ws.id, file: f, name: f.name || 'صورة', st: 'wait', msg: navigator.onLine ? 'بالانتظار' : 'بانتظار الإنترنت — بينرفع تلقائياً', tries: 0, thumb: f.type.startsWith('image/') ? URL.createObjectURL(f) : null };
      S.queue.push(q);
      IDB.put('queue', { id: q.id, docId: q.docId, ws: q.ws, name: q.name, type: f.type, blob: f, added: Date.now() });
    }
    if (S.view !== 'upload') go('upload'); else render(true);
    runQueue();
  });
}
function qUpdate(q, patch) {
  Object.assign(q, patch);
  const el = $(`[data-q="${q.id}"]`);
  if (el && S.view === 'upload') { el.outerHTML = qHtml(q); bindQueue(); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// يرجّع الملفات اللي ما انرفعت (انقفل التطبيق أو انقطع الإنترنت) ويكمل رفعها
async function restoreQueue(ws) {
  const items = (await IDB.all('queue')) || [];
  let n = 0;
  for (const it of items) {
    if (it.ws !== ws || S.queue.some(q => q.id === it.id)) continue;
    const file = new File([it.blob], it.name || 'file', { type: it.type || it.blob.type });
    S.queue.push({ id: it.id, docId: it.docId, ws, file, name: it.name, st: 'wait', msg: 'بالانتظار', tries: 0, thumb: (it.type || '').startsWith('image/') ? URL.createObjectURL(file) : null });
    n++;
  }
  if (n) { toast(`نكمل رفع ${n} ملف ما خلص من قبل`); runQueue(); }
}
async function runQueue() {
  if (S.qRunning || !S.ws) return;
  S.qRunning = true; renderTop();
  const ws = S.ws.id;
  const worker = async () => {
    for (;;) {
      if (!S.ws || S.ws.id !== ws) return;
      const waiting = S.queue.filter(x => x.st === 'wait' && x.ws === ws);
      if (!waiting.length) return;
      if (!navigator.onLine) { waiting.forEach(x => qUpdate(x, { msg: 'بانتظار الإنترنت — بينرفع تلقائياً' })); return; }
      const now = Date.now();
      // قاطع الدائرة: الخدمة فشلت عدة مرات ورا بعض، نوقف شوي بدل ما نضغط عليها
      if (S.cb.until > now) { await sleep(Math.min(S.cb.until - now, 60000)); continue; }
      const q = waiting.find(x => !x.nextAt || x.nextAt <= now);
      if (!q) { await sleep(Math.max(300, Math.min(...waiting.map(x => x.nextAt)) - now)); continue; }
      q.st = 'work';
      try {
        await processOne(q, ws);
        S.cb.fails = 0;
        if (q.st === 'ok' || q.st === 'dup') IDB.del('queue', q.id);
      } catch (e) {
        if (e.transient && q.tries < 4) {
          q.tries++; S.cb.fails++;
          if (S.cb.fails >= 3) { S.cb.until = Date.now() + 60000; S.cb.fails = 0; logEvent('warn', 'upload', 'breaker', errMsg(e)); }
          const wait = [5, 15, 45, 90][q.tries - 1] * 1000;
          qUpdate(q, { st: 'wait', nextAt: Date.now() + wait, msg: S.cb.until > Date.now() ? 'الخدمة مشغولة — بنكمل تلقائياً بعد دقيقة' : `تعذر مؤقتاً — بنعيد المحاولة بعد ${wait / 1000} ثانية` });
        } else {
          qUpdate(q, { st: 'bad', msg: errMsg(e), retry: !e.permanent });
          logEvent('error', 'upload', e.st || e.code || 'fail', errMsg(e), { tries: q.tries });
          if (e.permanent) IDB.del('queue', q.id);
        }
      }
    }
  };
  await Promise.all([worker(), worker()]);
  S.qRunning = false;
  await reload();
  const fresh = S.queue.filter(q => q.st === 'ok' && !q.told);
  fresh.forEach(q => { q.told = true; });
  const dups = S.queue.filter(q => q.st === 'dup' && !q.told);
  dups.forEach(q => { q.told = true; });
  if (fresh.length || dups.length) toast([fresh.length && `تم حفظ ${fresh.length} مستند`, dups.length && `${dups.length} مكرر ما انحفظ`].filter(Boolean).join(' · '));
}

async function sha256(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
}
function blobToB64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}
async function loadImage(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) {} }
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error('ما قدرنا نفتح الصورة (جرّب JPG أو PNG)')); img.src = URL.createObjectURL(file); });
}
async function prepFile(file) {
  const buf = await file.arrayBuffer();
  const hash = await sha256(buf);
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 5.5e6) throw new Error('ملف PDF كبير (الحد 5 ميجا)');
    return { hash, blob: file, type: 'application/pdf', ext: 'pdf', qr: null };
  }
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error('نوع الملف غير مدعوم');
  const img = await loadImage(file);
  const w0 = img.width, h0 = img.height, sc = Math.min(1, 1800 / Math.max(w0, h0));
  const cv = document.createElement('canvas'); cv.width = Math.round(w0 * sc); cv.height = Math.round(h0 * sc);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
  let qr = null;
  if (window.jsQR) {
    try {
      const id = cx.getImageData(0, 0, cv.width, cv.height);
      const r = window.jsQR(id.data, id.width, id.height, { inversionAttempts: 'dontInvert' });
      if (r && r.data) qr = r.data;
    } catch (e) {}
  }
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('تعذر تجهيز الصورة');
  return { hash, blob, type: 'image/jpeg', ext: 'jpg', qr };
}

async function processOne(q, ws) {
  qUpdate(q, { st: 'work', msg: 'تجهيز الملف…' });
  let p;
  try { p = await prepFile(q.file); } catch (e) { throw Object.assign(e, { permanent: true }); }
  const transient = (e, st) => Object.assign(e instanceof Error ? e : new Error(errMsg(e)), { st, transient: !st || st === 429 || st >= 500 || /fetch|network|timeout/i.test(String(e && e.message)) });
  // نفس الملف انرفع قبل؟ نوقف قبل ما نصرف قراءة
  const ex = await sb.from('doc_keys').select('document_id').eq('workspace_id', ws).eq('key', 'img|' + p.hash).maybeSingle();
  if (ex.error) throw transient(ex.error, 0);
  if (ex.data && ex.data.document_id === q.docId) return finishSaved(q, ex.data.document_id, false);
  if (ex.data) return qUpdate(q, { st: 'dup', msg: 'مكرر — ما انحفظ', dupMsg: 'نفس الصورة انرفعت قبل', dupId: ex.data.document_id });
  let doc = null, source = 'ai', extracted = null;
  const z = p.qr ? parseZatcaQr(p.qr) : null;
  if (z) { doc = z; source = 'qr'; extracted = { qr: p.qr.slice(0, 500) }; qUpdate(q, { msg: 'انقرأ رمز QR ✓' }); }
  else {
    qUpdate(q, { msg: 'جاري القراءة الذكية…' });
    const b64 = await blobToB64(p.blob);
    // المفتاح يمنع الخصم مرتين لو أعدنا نفس الملف (Idempotency)
    const { data, error } = await sb.functions.invoke('extract', { body: { workspace_id: ws, media_type: p.type, data: b64, key: 'img|' + p.hash } });
    if (error) {
      let m = 'تعذرت القراءة', st = 0;
      try { st = error.context.status; const j = await error.context.json(); m = j.error || m; } catch (e) { m = st ? errMsg(error) : 'ما فيه اتصال بالخادم'; }
      if (st === 402 || st === 403) S.queue.filter(x => x.st === 'wait').forEach(x => { x.st = 'bad'; x.msg = m; x.retry = true; });
      if (st === 422) throw Object.assign(new Error(m), { st, permanent: true });
      throw transient(new Error(m), st);
    }
    doc = data.doc; extracted = { model: data.model };
    S.usage++;
  }
  const id = q.docId || crypto.randomUUID();
  const path = `${ws}/${id}.${p.ext}`;
  const row = Object.assign({}, doc, { id, workspace_id: ws, img_hash: p.hash, image_path: path, source, extracted });
  delete row.needs_review;
  const ins = await sb.from('documents').insert(row).select(DOC_COLS).single();
  if (ins.error) {
    // المحاولة السابقة انحفظت بس الرد ما وصل: نفس المعرّف موجود = نجاح
    if ((ins.error.code === 'PT409' && ins.error.details === id) || ins.error.code === '23505') return finishSaved(q, id, false);
    if (ins.error.code === 'PT409') return qUpdate(q, { st: 'dup', title: doc.description, msg: 'مكرر — ما انحفظ', dupMsg: ins.error.message, dupId: ins.error.details || null });
    throw transient(ins.error, /^PT4|^42|^23|^22/.test(ins.error.code || '') ? 400 : 0);
  }
  const up = await sb.storage.from('docs').upload(path, p.blob, { contentType: p.type, upsert: false });
  let d = ins.data;
  if (up.error) {
    const r = await sb.from('documents').update({ image_path: null }).eq('id', id).select(DOC_COLS).single();
    if (r.data) d = r.data;
  }
  finishSaved(q, d, up.error);
}
async function finishSaved(q, d, upErr) {
  if (typeof d === 'string') {
    const r = await sb.from('documents').select(DOC_COLS).eq('id', d).maybeSingle();
    if (!r.data) return qUpdate(q, { st: 'ok', msg: 'انحفظ ✓', docId: d });
    d = r.data;
  }
  const up = { error: upErr };
  S.byId.set(d.id, d); if (!S.docs.some(x => x.id === d.id)) S.docs.unshift(d);
  const msg = [KIND[d.kind], d.unit_id ? 'انربط بـ ' + unitName(d.unit_id) : '', d.needs_review ? 'يحتاج مراجعة' : 'انحفظ ✓', up.error ? '(الصورة ما انرفعت)' : '']
    .filter(Boolean).join(' · ');
  qUpdate(q, { st: 'ok', title: d.description || q.name, msg, docId: d.id, rev: d.needs_review });
}

// رمز QR في الفواتير الإلكترونية (TLV بترميز Base64)
function parseZatcaQr(text) {
  let bytes;
  try { bytes = Uint8Array.from(atob(String(text).trim()), c => c.charCodeAt(0)); } catch (e) { return null; }
  const tags = {}; const dec = new TextDecoder(); let i = 0;
  while (i + 2 <= bytes.length) {
    const tag = bytes[i], len = bytes[i + 1];
    if (tag < 1 || tag > 9 || i + 2 + len > bytes.length) return null;
    if (tag <= 5) tags[tag] = dec.decode(bytes.slice(i + 2, i + 2 + len));
    i += 2 + len;
  }
  if (!tags[1] || !tags[2] || !tags[4] || !/^3\d{14}$/.test(tags[2])) return null;
  const num = s => { const n = parseFloat(toLatin(s).replace(/[^0-9.]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : null; };
  const dt = (tags[3] || '').slice(0, 10);
  const why = ['رقم الفاتورة غير موجود في رمز QR'];
  const okDate = /^\d{4}-\d{2}-\d{2}$/.test(dt);
  if (!okDate) why.unshift('التاريخ غير مقروء');
  return { kind: 'invoice', currency: 'SAR', party: tags[1].slice(0, 120), description: tags[1].slice(0, 160), vat_no: tags[2],
    doc_date: okDate ? dt : null, amount: num(tags[4]), vat_amount: tags[5] ? num(tags[5]) : null, review_reasons: why };
}

/* ---------- العقارات والوحدات ---------- */
// صافي الدخل: الإيجار والدخل ناقص المصاريف، لسنة معيّنة
function netOf(pred, year) {
  let inc = 0, exp = 0;
  for (const d of S.docs) {
    if ((d.direction !== 'in' && d.direction !== 'out') || !pred(d)) continue;
    const dt = d.bill_month || d.doc_date; const a = docAmount(d);
    if (!dt || a == null || (year !== 'all' && !dt.startsWith(year))) continue;
    if (d.direction === 'in') inc += +a; else exp += +a;
  }
  return { inc, exp, net: inc - exp };
}
function yearsList() {
  const ys = new Set([today().slice(0, 4)]);
  for (const d of S.docs) { const y = (d.bill_month || d.doc_date || '').slice(0, 4); if (/^\d{4}$/.test(y)) ys.add(y); }
  return [...ys].sort().reverse().slice(0, 8);
}
const yearChips = () => `<div class="filters-row">${yearsList().map(y => `<button class="chip" data-year="${y}" aria-pressed="${S.year === y}">${y}</button>`).join('')}<button class="chip" data-year="all" aria-pressed="${S.year === 'all'}">كل السنوات</button></div>`;
const bindYears = () => $$('[data-year]').forEach(b => b.onclick = () => { S.year = b.dataset.year; render(true); });
const netKpis = (n, cur) => `<div class="kpis">
    <div class="kpi c3d"><div class="v num">${fmtN(n.inc, cur)}</div><div class="l">الدخل</div></div>
    <div class="kpi c3d"><div class="v num">${fmtN(n.exp, cur)}</div><div class="l">المصاريف</div></div>
    <div class="kpi c3d"><div class="v num ${n.net < 0 ? 'neg' : 'pos'}">${fmtN(n.net, cur)}</div><div class="l">الصافي</div></div></div>`;
VIEWS.props = () => {
  if (!S.year) S.year = today().slice(0, 4);
  const cur = mainCurrency();
  const stats = id => {
    const us = S.units.filter(u => u.property_id === id).map(u => u.id);
    const late = S.alerts.filter(a => a.alert === 'rent_late' && us.includes(a.unit_id)).length;
    return { n: us.length, late, net: netOf(d => d.property_id === id, S.year) };
  };
  const all = S.props.map(p => ({ p, s: stats(p.id) }));
  const mx = Math.max(1, ...all.map(x => Math.abs(x.s.net.net)));
  return `
  <div class="h-sec"><h1>عقاراتي</h1>${canEdit() ? `<button class="btn small primary" data-act="addp">${I.plus}عقار جديد</button>` : ''}</div>
  ${S.props.length ? yearChips() : ''}
  ${S.props.length ? `<div class="cards">${all.map(({ p, s }) => `<button class="pcard c3d" data-prop="${p.id}">
      <span class="n">${esc(p.name)}</span><span class="s">${p.city ? esc(p.city) + ' · ' : ''}${s.n} وحدة ${s.late ? `<span class="tag warn">${s.late} متأخر</span>` : ''}</span>
      <span class="s">صافي ${S.year === 'all' ? 'كل السنوات' : S.year}: <bdi class="num ${s.net.net < 0 ? 'neg' : 'pos'}">${fmtN(s.net.net, cur)}</bdi></span></button>`).join('')}</div>
    ${all.length > 1 ? `<div class="h-sec"><h2>مقارنة العقارات</h2><span class="muted" style="font-size:13px">الصافي</span></div>
    <div class="panel c3d"><div class="bars">${all.sort((a, b) => b.s.net.net - a.s.net.net).map(({ p, s }) => `<div class="bar-row"><span>${esc(p.name)}</span><div class="bar ${s.net.net < 0 ? 'neg' : ''}"><i style="width:${Math.round(Math.abs(s.net.net) / mx * 100)}%"></i></div><bdi class="num">${fmtN(s.net.net, cur)}</bdi></div>`).join('')}</div></div>` : ''}`
    : `<div class="empty c3d"><strong>ما أضفت عقارات بعد</strong>أضف العمارة أو البيت، وبعدين الوحدات (شقق، محلات) مع رقم حساب الكهرباء والماء لكل وحدة.
      الفواتير والعقود اللي فيها نفس رقم الحساب تنربط فيها تلقائياً.</div>`}
  ${bind(() => {
    bindYears();
    $$('[data-prop]').forEach(b => b.onclick = () => go('prop', { prop: b.dataset.prop }));
    const a = $('[data-act=addp]'); if (a) a.onclick = () => editProp(null);
  })}`;
};
VIEWS.prop = () => {
  const p = S.props.find(x => x.id === S.propId);
  if (!p) return VIEWS.props();
  const us = S.units.filter(u => u.property_id === p.id);
  const y = today().slice(0, 4);
  if (!S.year) S.year = y;
  const cur0 = mainCurrency();
  return `
  <div class="crumbs"><button data-nav="props">عقاراتي</button><span>›</span><span>${esc(p.name)}</span></div>
  <div class="h-sec"><h1>${esc(p.name)}</h1>${canEdit() ? `<div class="flex"><button class="btn small" data-act="editp">تعديل</button><button class="btn small primary" data-act="addu">${I.plus}وحدة</button></div>` : ''}</div>
  ${p.notes ? `<p class="muted">${esc(p.notes)}</p>` : ''}
  ${yearChips()}
  ${netKpis(netOf(d => d.property_id === p.id, S.year), cur0)}
  ${us.length ? `<div class="cards">${us.map(u => {
      const un = netOf(d => d.unit_id === u.id, S.year);
      const lease = currentLease(u.id);
      const late = S.alerts.find(a => a.alert === 'rent_late' && a.unit_id === u.id);
      const bills = S.docs.filter(d => d.unit_id === u.id && (d.kind === 'electricity' || d.kind === 'water') && (d.bill_month || '').startsWith(y));
      const sum = bills.reduce((s, d) => s + (+d.amount || 0), 0);
      return `<button class="pcard c3d" data-unit="${u.id}"><span class="n">${esc(u.name)}</span>
        <span class="s">${lease ? 'المستأجر: ' + esc(lease.tenant || '—') : 'بدون عقد حالي'}${late ? ` <span class="tag warn">متأخر ${late.n}</span>` : ''}</span>
        <span class="s">فواتير ${y}: <bdi class="num">${fmtN(sum, mainCurrency())}</bdi>${u.utilities_paid_by === 'tenant' ? ' (على المستأجر)' : ''}</span>
        <span class="s">صافي الوحدة: <bdi class="num ${un.net < 0 ? 'neg' : 'pos'}">${fmtN(un.net, cur0)}</bdi></span></button>`;
    }).join('')}</div>` : `<div class="empty c3d"><strong>ما فيه وحدات</strong>أضف أول وحدة (شقة، محل، فيلا).</div>`}
  ${bind(() => {
    bindYears();
    $$('[data-unit]').forEach(b => b.onclick = () => go('unit', { unit: b.dataset.unit }));
    const e = $('[data-act=editp]'); if (e) e.onclick = () => editProp(p);
    const a = $('[data-act=addu]'); if (a) a.onclick = () => editUnit(null, p.id);
  })}`;
};
function currentLease(unitId) {
  const t = today();
  const ls = S.docs.filter(d => d.kind === 'lease' && d.unit_id === unitId)
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
  const cancelled = id => S.docs.some(c => c.kind === 'lease_cancel' && c.linked_id === id && c.cancel_date && c.cancel_date <= t);
  return ls.find(l => (!l.end_date || l.end_date >= t) && !cancelled(l.id)) || ls[0] || null;
}
VIEWS.unit = () => {
  const u = S.units.find(x => x.id === S.unitId);
  if (!u) return VIEWS.props();
  const p = S.props.find(x => x.id === u.property_id);
  const cur = mainCurrency();
  const lease = currentLease(u.id);
  const leases = S.docs.filter(d => d.kind === 'lease' && d.unit_id === u.id);
  const ids = new Set(leases.map(l => l.id));
  const bills = S.docs.filter(d => d.unit_id === u.id && (d.kind === 'electricity' || d.kind === 'water'))
    .sort((a, b) => String(b.bill_month || '').localeCompare(String(a.bill_month || '')));
  const other = S.docs.filter(d => (d.unit_id === u.id || ids.has(d.linked_id)) && !['electricity', 'water', 'lease'].includes(d.kind));
  const y = today().slice(0, 4);
  const sumY = k => bills.filter(d => d.kind === k && (d.bill_month || '').startsWith(y)).reduce((s, d) => s + (+d.amount || 0), 0);
  return `
  <div class="crumbs"><button data-nav="props">عقاراتي</button><span>›</span>${p ? `<button data-pp="${p.id}">${esc(p.name)}</button><span>›</span>` : ''}<span>${esc(u.name)}</span></div>
  <div class="h-sec"><h1>${esc(u.name)}</h1>${canEdit() ? '<button class="btn small" data-act="editu">تعديل الوحدة</button>' : ''}</div>
  <div class="kpis">
    <div class="kpi c3d"><div class="v num">${lease ? fmtN(lease.monthly_rent, cur) : '—'}</div><div class="l">الإيجار الشهري</div></div>
    <div class="kpi c3d"><div class="v num">${fmtN(sumY('electricity'), cur)}</div><div class="l">كهرباء ${y}</div></div>
    <div class="kpi c3d"><div class="v num">${fmtN(sumY('water'), cur)}</div><div class="l">ماء ${y}</div></div>
  </div>
  <div class="panel c3d"><div class="flex"><div class="grow"><strong>${lease ? 'العقد: ' + esc(lease.tenant || 'بدون اسم') : 'ما فيه عقد مربوط'}</strong>
    <div class="meta">${lease ? `رقم ${esc(lease.contract_no || '—')} · من ${fmtD(lease.start_date)} إلى ${fmtD(lease.end_date)}` : 'ارفع عقد الإيجار، وإذا فيه نفس رقم حساب الكهرباء بينربط تلقائياً. أو افتح العقد واختر الوحدة.'}</div>
    <div class="meta">حساب الكهرباء: <bdi>${esc(u.elec_account || '—')}</bdi> · الماء: <bdi>${esc(u.water_account || '—')}</bdi> · الفواتير على ${u.utilities_paid_by === 'tenant' ? 'المستأجر' : 'المالك'}</div></div>
    ${lease ? `<button class="btn small" data-open="${lease.id}">العقد</button>` : ''}</div></div>
  ${lease && lease.lease_role === 'landlord' ? `<div class="h-sec"><h2>جدول الإيجار</h2></div><div class="c3d table-wrap" id="sched"><div class="skeleton"></div></div>` : ''}
  <div class="h-sec"><h2>فواتير الكهرباء والماء</h2><button class="btn ghost small" data-act="alldocs">كل مستندات الوحدة</button></div>
  ${bills.length ? `<div class="rows c3d">${bills.slice(0, 24).map(rowHtml).join('')}</div>` : '<div class="panel c3d muted">ما فيه فواتير مربوطة بهذي الوحدة.</div>'}
  ${other.length ? `<div class="h-sec"><h2>سندات ومستندات أخرى</h2></div><div class="rows c3d">${other.slice(0, 30).map(rowHtml).join('')}</div>` : ''}
  ${bind(() => {
    bindRows();
    $$('[data-open]').forEach(b => b.onclick = () => openDoc(b.dataset.open));
    const pp = $('[data-pp]'); if (pp) pp.onclick = () => go('prop', { prop: pp.dataset.pp });
    const e = $('[data-act=editu]'); if (e) e.onclick = () => editUnit(u, u.property_id);
    $('[data-act=alldocs]').onclick = () => { S.f = { q: '', kind: 'all', review: false, unit: u.id }; go('docs'); };
    if (lease && lease.lease_role === 'landlord') loadSchedule(lease);
  })}`;
};
async function loadSchedule(lease) {
  const box = $('#sched'); if (!box) return;
  const { data, error } = await sb.from('rent_schedule').select('installment,due_date,paid_amount,status,monthly_rent').eq('lease_id', lease.id).order('installment');
  if (!$('#sched')) return;
  if (error) { box.innerHTML = `<p class="err" style="padding:12px">${esc(errMsg(error))}</p>`; return; }
  if (!data.length) { box.innerHTML = '<p class="muted" style="padding:12px">ما قدرنا نحسب الجدول: تأكد من تاريخ البداية والنهاية والإيجار الشهري في العقد.</p>'; return; }
  const ST = { paid: 'مدفوع', late: 'متأخر', partial: 'جزئي', upcoming: 'قادم', cancelled: 'ملغي' };
  const cur = lease.currency || 'OMR';
  const paid = data.reduce((s, r) => s + (+r.paid_amount || 0), 0);
  const late = data.filter(r => r.status === 'late');
  box.innerHTML = `<div style="padding:12px 12px 0" class="flex"><span class="chip ok">المدفوع ${fmtN(paid, cur)}</span>${late.length ? `<span class="chip bad">${late.length} متأخر · ${fmtN(late.reduce((s, r) => s + (r.monthly_rent - r.paid_amount), 0), cur)}</span>` : ''}</div>
    <table class="t"><thead><tr><th>#</th><th>الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الحالة</th></tr></thead><tbody>
    ${data.map(r => `<tr><td>${r.installment}</td><td>${fmtD(r.due_date)}</td><td class="num">${fmtN(r.monthly_rent, cur)}</td><td class="num">${fmtN(r.paid_amount, cur)}</td><td><span class="st ${r.status}">${ST[r.status]}</span></td></tr>`).join('')}
    </tbody></table>`;
}
function editProp(p) {
  const el = sheet(`<h2>${p ? 'تعديل العقار' : 'عقار جديد'}</h2>
    <form id="pf" class="fields">
      <div class="field full"><label>الاسم</label><input name="name" maxlength="80" required value="${esc(p ? p.name : '')}" placeholder="مثلاً: عمارة الخوض" autofocus></div>
      <div class="field"><label>المدينة</label><input name="city" maxlength="60" value="${esc(p ? p.city || '' : '')}"></div>
      <div class="field full"><label>ملاحظات</label><textarea name="notes" maxlength="500">${esc(p ? p.notes || '' : '')}</textarea></div>
    </form>
    <div class="actions-row"><button class="btn primary" data-s>حفظ</button>${p && isOwner() ? '<button class="btn danger" data-d>حذف العقار</button>' : ''}<button class="btn ghost" data-c>إلغاء</button></div><p class="err" id="perr"></p>`);
  el.querySelector('[data-c]').onclick = closeSheet;
  el.querySelector('[data-s]').onclick = async () => {
    const f = $('#pf'); const row = { name: f.name.value.trim(), city: f.city.value.trim() || null, notes: f.notes.value.trim() || null };
    if (!row.name) { $('#perr').textContent = 'اكتب اسم العقار'; return; }
    const r = p ? await sb.from('properties').update(row).eq('id', p.id).select().single()
                : await sb.from('properties').insert({ ...row, workspace_id: S.ws.id }).select().single();
    if (r.error) { $('#perr').textContent = errMsg(r.error); return; }
    closeSheet(); await reload(); go('prop', { prop: r.data.id });
  };
  const d = el.querySelector('[data-d]');
  if (d) d.onclick = async () => {
    if (!confirm('حذف العقار يحذف وحداته (المستندات ما تنحذف، بس تنفك من الوحدة). متأكد؟')) return;
    const { error } = await sb.from('properties').delete().eq('id', p.id);
    if (error) { $('#perr').textContent = errMsg(error); return; }
    closeSheet(); await reload(); go('props');
  };
}
function editUnit(u, propId) {
  const el = sheet(`<h2>${u ? 'تعديل الوحدة' : 'وحدة جديدة'}</h2>
    <form id="uf" class="fields">
      <div class="field full"><label>اسم / رقم الوحدة</label><input name="name" maxlength="60" required value="${esc(u ? u.name : '')}" placeholder="مثلاً: شقة 3" autofocus></div>
      <div class="field"><label>رقم حساب الكهرباء</label><input name="elec_account" dir="ltr" inputmode="numeric" maxlength="40" value="${esc(u ? u.elec_account || '' : '')}"></div>
      <div class="field"><label>رقم حساب الماء</label><input name="water_account" dir="ltr" inputmode="numeric" maxlength="40" value="${esc(u ? u.water_account || '' : '')}"></div>
      <div class="field full"><label>فواتير الكهرباء والماء على</label><select name="utilities_paid_by">
        <option value="owner" ${!u || u.utilities_paid_by === 'owner' ? 'selected' : ''}>المالك (تنحسب مصروف)</option>
        <option value="tenant" ${u && u.utilities_paid_by === 'tenant' ? 'selected' : ''}>المستأجر (للعلم فقط)</option></select></div>
      <div class="field full"><label>ملاحظات</label><textarea name="notes" maxlength="500">${esc(u ? u.notes || '' : '')}</textarea></div>
    </form>
    <p class="meta">الفواتير والعقود اللي فيها نفس رقم الحساب تنربط بهذي الوحدة تلقائياً، حتى القديمة.</p>
    <div class="actions-row"><button class="btn primary" data-s>حفظ</button>${u && isOwner() ? '<button class="btn danger" data-d>حذف</button>' : ''}<button class="btn ghost" data-c>إلغاء</button></div><p class="err" id="uerr"></p>`);
  el.querySelector('[data-c]').onclick = closeSheet;
  el.querySelector('[data-s]').onclick = async () => {
    const f = $('#uf');
    const row = { name: f.name.value.trim(), elec_account: toLatin(f.elec_account.value).trim() || null, water_account: toLatin(f.water_account.value).trim() || null,
      utilities_paid_by: f.utilities_paid_by.value, notes: f.notes.value.trim() || null };
    if (!row.name) { $('#uerr').textContent = 'اكتب اسم الوحدة'; return; }
    const r = u ? await sb.from('units').update(row).eq('id', u.id).select().single()
                : await sb.from('units').insert({ ...row, workspace_id: S.ws.id, property_id: propId }).select().single();
    if (r.error) { $('#uerr').textContent = errMsg(r.error); return; }
    closeSheet(); await reload(); go('unit', { unit: r.data.id });
  };
  const d = el.querySelector('[data-d]');
  if (d) d.onclick = async () => {
    if (!confirm('حذف الوحدة؟ المستندات تبقى بس تنفك من الوحدة.')) return;
    const { error } = await sb.from('units').delete().eq('id', u.id);
    if (error) { $('#uerr').textContent = errMsg(error); return; }
    closeSheet(); await reload(); go('prop', { prop: propId });
  };
}

/* ---------- اسأل دفترك ---------- */
const ASK_EX = ['كم صرفت على الكهرباء هذي السنة؟', 'مين متأخر بالإيجار؟', 'كم دخل الإيجار في 2025 لكل عقار؟', 'أكثر مورد صرفت عنده؟', 'أي ضمانات بتنتهي قريب؟'];
VIEWS.ask = () => {
  const lim = PLAN[S.ws.plan] || PLAN.free;
  return `
  <div class="h-sec"><h1>اسأل دفترك</h1>${S.chat.length ? '<button class="btn ghost small" data-act="askclr">محادثة جديدة</button>' : ''}</div>
  <p class="muted" style="margin-top:0">اسأل بالعربي عن فواتيرك وعقودك ومصاريفك. الأرقام تنحسب بدقة من مستنداتك، مع روابط للمستندات.</p>
  <div class="chat">
    ${S.chat.map((c, i) => `<div class="msg me">${esc(c.q)}</div>
      <div class="msg bot ${c.err ? 'err' : ''}">${c.pending ? '<span class="typing"><i></i><i></i><i></i></span>' : esc(c.a).replace(/\n/g, '<br>')}
        ${c.refs && c.refs.length ? `<div class="refs">${c.refs.map(id => S.byId.get(id)).filter(Boolean).slice(0, 6).map(d => `<button class="chip" data-open="${d.id}">${esc((d.description || KIND[d.kind]).slice(0, 40))} · <bdi class="num">${fmtN(docAmount(d), d.currency)}</bdi></button>`).join('')}</div>` : ''}</div>`).join('')}
  </div>
  ${!S.chat.length ? `<div class="filters-row wrap">${ASK_EX.map(q => `<button class="chip" data-ex="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
  <form id="askf" class="askbar c3d"><input class="input" id="askq" maxlength="500" placeholder="اكتب سؤالك…" autocomplete="off" ${!S.online ? 'disabled' : ''}>
    <button class="btn primary" type="submit" ${!S.online ? 'disabled' : ''}>اسأل</button></form>
  <p class="meta">كل سؤال ينحسب من رصيد القراءات (${S.usage} / ${lim[1]} هذا الشهر).${!S.online ? ' · يحتاج إنترنت' : ''}</p>
  ${bind(() => {
    $$('[data-open]').forEach(b => b.onclick = () => openDoc(b.dataset.open));
    $$('[data-ex]').forEach(b => b.onclick = () => askNow(b.dataset.ex));
    const c = $('[data-act=askclr]'); if (c) c.onclick = () => { S.chat = []; render(true); };
    $('#askf').onsubmit = e => { e.preventDefault(); const v = $('#askq').value.trim(); if (v) askNow(v); };
    const last = $('.chat .msg:last-child'); if (last) last.scrollIntoView({ block: 'nearest' });
  })}`;
};
async function askNow(q) {
  if (S.chat.some(c => c.pending)) return;
  const item = { q, pending: true };
  S.chat.push(item); render(true);
  const history = S.chat.filter(c => !c.pending && !c.err).slice(-3).map(c => ({ q: c.q, a: c.a }));
  const { data, error } = await sb.functions.invoke('ask', { body: { workspace_id: S.ws.id, question: q, history } });
  item.pending = false;
  if (error) {
    let m = 'تعذر الحصول على جواب، جرّب مرة ثانية';
    try { const j = await error.context.json(); m = j.error || m; } catch (e) {}
    item.a = m; item.err = true; logEvent('warn', 'ask', error.context && error.context.status, m);
  } else { item.a = data.answer; item.refs = data.refs || []; S.usage++; }
  if (S.view === 'ask') render(true);
}

/* ---------- التصدير للمحاسب ---------- */
VIEWS.export = () => {
  const years = [...new Set(S.docs.map(d => (d.bill_month || d.doc_date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  if (!years.length) years.push(today().slice(0, 4));
  return `
  <h1>تصدير للمحاسب</h1>
  <div class="panel c3d list-tight">
    <p style="margin:0">ملف Excel فيه: كل المستندات بتفاصيلها، ملخص شهري للدخل والمصاريف والضريبة، وجدول الإيجارات.</p>
    <div class="field"><label>السنة</label><select id="ey">${years.map(y => `<option>${y}</option>`).join('')}<option value="all">كل السنوات</option></select></div>
    <button class="btn primary" data-act="xlsx">${I.dl}تنزيل ملف Excel</button>
    <p class="meta">تقدر تدعو محاسبك بصلاحية «محاسب»: يشوف ويصدّر بدون ما يقدر يعدّل شي. من «المزيد» ← الأعضاء.</p>
  </div>
  ${bind(() => { $('[data-act=xlsx]').onclick = e => exportXlsx($('#ey').value, e.currentTarget); })}`;
};
async function exportXlsx(year, btn) {
  if (!window.XLSX) { toast('مكتبة Excel ما تحملت، حدّث الصفحة'); return; }
  btn.disabled = true;
  try {
    const inY = d => year === 'all' || (d.bill_month || d.doc_date || d.start_date || '').startsWith(year);
    const docs = S.docs.filter(inY).sort((a, b) => String(a.bill_month || a.doc_date || '').localeCompare(String(b.bill_month || b.doc_date || '')));
    const n = v => v == null ? null : +v;
    const rows = docs.map(d => ({
      'النوع': KIND[d.kind], 'يُحسب كـ': DIR[d.direction], 'التاريخ': d.doc_date || '', 'الشهر': d.bill_month ? d.bill_month.slice(0, 7) : '',
      'الوصف': d.description || '', 'الجهة': d.party || '', 'رقم المستند': d.doc_no || '', 'المبلغ': n(docAmount(d)), 'العملة': d.currency,
      'الضريبة': n(d.vat_amount), 'الرقم الضريبي': d.vat_no || '', 'رقم الحساب': d.account_no || '', 'رقم العقد': d.contract_no || '',
      'المستأجر': d.tenant || '', 'العقار / الوحدة': unitName(d.unit_id) || d.property_text || '', 'يحتاج مراجعة': d.needs_review ? 'نعم' : '', 'ملاحظة': d.note || ''
    }));
    const mon = new Map();
    for (const d of docs) {
      if (d.direction !== 'in' && d.direction !== 'out') continue;
      const dt = d.bill_month || d.doc_date; const a = docAmount(d); if (!dt || a == null) continue;
      const k = dt.slice(0, 7); const r = mon.get(k) || { in: 0, out: 0, vat: 0 };
      r[d.direction] += +a; if (d.direction === 'out' && d.vat_amount) r.vat += +d.vat_amount; mon.set(k, r);
    }
    const sum = [...mon].sort().map(([k, r]) => ({ 'الشهر': k, 'الدخل': +r.in.toFixed(3), 'المصاريف': +r.out.toFixed(3), 'الصافي': +(r.in - r.out).toFixed(3), 'ضريبة المشتريات': +r.vat.toFixed(3) }));
    const sch = await sb.from('rent_schedule').select('tenant,contract_no,unit_id,installment,due_date,monthly_rent,paid_amount,status').eq('workspace_id', S.ws.id).order('due_date');
    const ST = { paid: 'مدفوع', late: 'متأخر', partial: 'جزئي', upcoming: 'قادم', cancelled: 'ملغي' };
    const rent = (sch.data || []).filter(r => year === 'all' || r.due_date.startsWith(year)).map(r => ({
      'المستأجر': r.tenant || '', 'رقم العقد': r.contract_no || '', 'الوحدة': unitName(r.unit_id), 'القسط': r.installment, 'الاستحقاق': r.due_date,
      'الإيجار': n(r.monthly_rent), 'المدفوع': n(r.paid_amount), 'الحالة': ST[r.status] }));
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    const add = (data, name, empty) => { const sh = XLSX.utils.json_to_sheet(data.length ? data : [{ '': empty }]); XLSX.utils.book_append_sheet(wb, sh, name); };
    add(sum, 'الملخص الشهري', 'لا يوجد');
    add(rows, 'المستندات', 'لا يوجد');
    add(rent, 'الإيجارات', 'لا توجد عقود');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const url = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url; a.download = `daftar-${year === 'all' ? 'all' : year}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('تم تجهيز الملف ✓');
  } catch (e) { toast(errMsg(e)); }
  btn.disabled = false;
}

/* ---------- المزيد: الحساب والأعضاء ---------- */
async function loadMembers() {
  if (!S.ws) return;
  const ws = S.ws.id;
  const [m, i, w] = await Promise.all([
    sb.from('members').select('user_id,role,email,display_name,created_at').eq('workspace_id', ws).order('created_at'),
    isOwner() ? sb.from('invites').select('id,email,role,token,created_at,accepted_at').eq('workspace_id', ws).is('accepted_at', null).order('created_at') : Promise.resolve({ data: [] }),
    sb.from('workspaces').select('name,plan').eq('id', ws).maybeSingle()
  ]);
  if (!S.ws || S.ws.id !== ws) return;
  if (w.data) Object.assign(S.ws, w.data);
  S.members = m.data || []; S.invites = i.data || []; S.membersFor = ws;
  if (S.view === 'more') render(true);
}
async function loadMoreExtras() {
  const [s, w] = await Promise.all([sb.rpc('my_workspaces_summary'), sb.from('wa_links').select('phone,workspace_id,created_at')]);
  if (!s.error) S.wsSum = s.data;
  if (!w.error) S.waLinks = w.data;
  if (S.view === 'more') render(true);
}
VIEWS.more = () => {
  const plan = PLAN[S.ws.plan] || PLAN.free;
  const inviteUrl = t => location.origin + location.pathname + '#join=' + t;
  return `
  <h1>المزيد</h1>
  <div class="panel c3d list-tight">
    <div class="flex"><div class="grow"><strong>${esc(S.ws.name)}</strong><div class="meta">صلاحيتك: ${ROLE[S.role]} · الخطة: ${plan[0]} (${plan[1]} قراءة شهرياً، حتى ${plan[2]} مستخدم)</div></div>
      ${isOwner() ? '<button class="btn small" data-act="rename">تغيير الاسم</button>' : ''}</div>
    <div class="usage"><div class="flex"><span class="grow">القراءات هذا الشهر</span><bdi class="num">${S.usage} / ${plan[1]}</bdi></div><div class="progress"><i style="width:${Math.min(100, S.usage / plan[1] * 100)}%"></i></div></div>
  </div>
  <div class="h-sec"><h2>الأعضاء</h2></div>
  <div class="rows c3d">${(S.membersFor === S.ws.id ? S.members : []).map(m => `<div class="user-row"><span class="avatar">${esc((m.email || '?')[0].toUpperCase())}</span>
      <div class="grow"><div><bdi>${esc(m.display_name || m.email || '')}</bdi>${m.user_id === S.user.id ? ' <span class="tag t">أنت</span>' : ''}</div><div class="role">${ROLE[m.role]}</div></div>
      ${isOwner() && m.user_id !== S.user.id ? `<select class="input" style="width:auto;min-height:40px" data-role="${m.user_id}">${Object.keys(ROLE).map(r => `<option value="${r}" ${r === m.role ? 'selected' : ''}>${ROLE[r]}</option>`).join('')}</select>
        <button class="btn small danger" data-rm="${m.user_id}">إزالة</button>` : ''}</div>`).join('') || '<div class="skeleton"></div>'}</div>
  ${isOwner() && S.membersFor === S.ws.id ? `
  <div class="panel c3d list-tight"><strong>دعوة شخص</strong>
    <form id="invf" class="fields">
      <div class="field"><label>بريده الإلكتروني</label><input name="email" type="email" dir="ltr" required></div>
      <div class="field"><label>الصلاحية</label><select name="role">${['editor', 'viewer', 'accountant'].map(r => `<option value="${r}">${ROLE[r]} — ${ROLE_HINT[r]}</option>`).join('')}</select></div>
    </form>
    <button class="btn primary" data-act="invite">${I.users}إنشاء رابط دعوة</button>
    <p class="meta">خطتك تسمح بـ ${plan[2]} ${plan[2] === 1 ? 'مستخدم (أنت فقط). رقّي الخطة عشان تضيف عائلتك أو محاسبك.' : 'مستخدمين.'}</p>
    <p class="err" id="ierr"></p>
    ${S.invites.map(i => `<div class="list-tight" style="border-top:1px solid var(--line);padding-top:10px"><div class="flex"><span class="grow"><bdi>${esc(i.email)}</bdi> · ${ROLE[i.role]} · بانتظار القبول</span>
      <button class="btn small" data-share="${i.token}">مشاركة</button><button class="btn small ghost" data-unv="${i.id}">إلغاء</button></div>
      <div class="linkbox">${esc(inviteUrl(i.token))}</div></div>`).join('')}
  </div>` : ''}
  <div class="h-sec"><h2>${S.wss.some(w => w.plan === 'office') ? 'عملائي ومساحاتي' : 'مساحاتي'}</h2><button class="btn small" data-act="newws">${I.plus}مساحة جديدة</button></div>
  ${S.wss.some(w => w.plan === 'office') ? '<p class="meta" style="margin-top:0">خطة المكاتب: سوِّ مساحة لكل عميل، وادعه بصلاحية «محرر» عشان يرفع فواتيره من جواله. كل عميل منفصل عن الثاني.</p>' : ''}
  <div class="rows c3d">${S.wss.map(w => { const s = (S.wsSum || []).find(x => x.id === w.id); return `<button class="row" data-ws="${w.id}" style="min-height:56px"><span class="r-main"><span class="r-desc">${esc(w.name)}</span>
    <span class="r-meta">${ROLE[w.role]}${s ? ` · ${s.docs} مستند${s.review ? ` · <span class="tag warn">${s.review} مراجعة</span>` : ''}${s.alerts ? ` · <span class="tag warn">${s.alerts} تنبيه</span>` : ''}${s.last_at ? ` · آخر رفع ${fmtD(s.last_at.slice(0, 10))}` : ''}` : ''}</span></span>${w.id === S.ws.id ? '<span class="chip ok">مفتوحة</span>' : ''}</button>`; }).join('')}</div>
  ${canEdit() ? `<div class="h-sec"><h2>واتساب</h2></div>
  <div class="panel c3d list-tight">
    <p style="margin:0">أرسل صورة الفاتورة لرقم دفتر في واتساب، وتنحفظ هنا تلقائياً.</p>
    ${(S.waLinks || []).map(l => `<div class="flex"><span class="grow"><bdi dir="ltr">+${esc(l.phone)}</bdi> ← ${esc((S.wss.find(w => w.id === l.workspace_id) || {}).name || '')}</span><button class="btn small ghost" data-wax="${esc(l.phone)}">فك الربط</button></div>`).join('')}
    ${CFG.WA_NUMBER ? `<button class="btn" data-act="walink">ربط رقمي بهذي المساحة</button><div id="wabox"></div>` : '<p class="meta">قريباً: الرقم الرسمي لدفتر قيد التفعيل.</p>'}
  </div>` : ''}
  <div class="h-sec"><h2>بياناتك ملكك</h2></div>
  <div class="panel c3d list-tight">
    <div class="actions-row" style="margin:0"><button class="btn" data-act="backup">${I.dl}تنزيل نسخة كاملة</button><button class="btn" data-nav="export">${I.dl}Excel للمحاسب</button></div>
    <p class="meta">النسخة الكاملة ملف فيه كل المستندات والعقارات والوحدات. تقدر تنزّلها في أي وقت، حتى لو ألغيت الاشتراك.</p>
    <button class="btn small danger" data-act="delacc" style="align-self:flex-start">حذف حسابي نهائياً</button>
  </div>
  <div class="actions-row">
    <button class="btn" data-nav="export">${I.dl}تصدير للمحاسب</button>
    <button class="btn" data-act="theme">المظهر: ${({ light: 'فاتح', dark: 'داكن' })[lsGet('theme')] || 'تلقائي'}</button>
  </div>
  <div class="panel c3d"><div class="flex"><span class="grow"><bdi dir="ltr">${esc(S.user.email || '')}</bdi></span><button class="btn small danger" data-act="logout">تسجيل خروج</button></div></div>
  <p class="meta" style="text-align:center">دفتر 4.1 · بياناتك خاصة بمساحتك ومحمية · <a href="privacy.html">الخصوصية</a></p>
  ${bind(bindMore)}`;
};
function bindMore() {
  const a = s => $(`[data-act=${s}]`);
  a('logout').onclick = async () => { stopRealtime(); await sb.auth.signOut(); S.ws = null; lsSet('ws', null); IDB.clear('cache'); IDB.clear('queue'); S.queue = []; renderLogin(); };
  a('newws').onclick = () => renderOnboard(true);
  a('theme').onclick = () => { const t = lsGet('theme'); const n = !t ? 'light' : t === 'light' ? 'dark' : null; lsSet('theme', n); applyTheme(); render(true); };
  $$('[data-ws]').forEach(b => b.onclick = () => { if (b.dataset.ws !== S.ws.id) openWorkspace(b.dataset.ws); });
  const rn = a('rename');
  if (rn) rn.onclick = async () => {
    const name = (prompt('اسم المساحة', S.ws.name) || '').trim();
    if (!name || name === S.ws.name) return;
    const { error } = await sb.from('workspaces').update({ name: name.slice(0, 80) }).eq('id', S.ws.id);
    if (error) return toast(errMsg(error));
    S.ws.name = name.slice(0, 80); render(true);
  };
  $$('[data-role]').forEach(s => s.onchange = async () => {
    const { error } = await sb.from('members').update({ role: s.value }).eq('workspace_id', S.ws.id).eq('user_id', s.dataset.role);
    if (error) toast(errMsg(error)); else toast('تم تغيير الصلاحية');
    loadMembers();
  });
  $$('[data-rm]').forEach(b => b.onclick = async () => {
    if (!confirm('إزالة هذا العضو من المساحة؟')) return;
    const { error } = await sb.from('members').delete().eq('workspace_id', S.ws.id).eq('user_id', b.dataset.rm);
    if (error) toast(errMsg(error)); else toast('تمت الإزالة');
    loadMembers();
  });
  const inv = a('invite');
  if (inv) inv.onclick = async () => {
    const f = $('#invf'); const email = f.email.value.trim().toLowerCase(); $('#ierr').textContent = '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('#ierr').textContent = 'اكتب البريد بشكل صحيح'; return; }
    const plan = PLAN[S.ws.plan] || PLAN.free;
    if (S.members.length + S.invites.length >= plan[2]) { $('#ierr').textContent = `خطتك تسمح بـ ${plan[2]} مستخدم فقط`; return; }
    const { data, error } = await sb.from('invites').insert({ workspace_id: S.ws.id, email, role: f.role.value }).select('token').single();
    if (error) { $('#ierr').textContent = errMsg(error); return; }
    await loadMembers();
    shareInvite(data.token, email);
  };
  $$('[data-share]').forEach(b => b.onclick = () => shareInvite(b.dataset.share));
  const wl = a('walink');
  if (wl) wl.onclick = async () => {
    const { data, error } = await sb.rpc('wa_link_code', { p_ws: S.ws.id });
    if (error) return toast(errMsg(error));
    const num = String(CFG.WA_NUMBER).replace(/\D/g, '');
    $('#wabox').innerHTML = `<div class="banner">رمزك: <bdi class="num" style="font-size:22px;letter-spacing:4px">${esc(data)}</bdi><br>صالح 15 دقيقة. أرسله لرقم دفتر في واتساب.</div>
      <a class="btn primary" href="https://wa.me/${num}?text=${encodeURIComponent('ربط ' + data)}" target="_blank" rel="noopener">افتح واتساب وأرسل الرمز</a>`;
  };
  $$('[data-wax]').forEach(b => b.onclick = async () => {
    const { error } = await sb.from('wa_links').delete().eq('phone', b.dataset.wax);
    if (error) return toast(errMsg(error));
    toast('انفك الربط'); loadMoreExtras();
  });
  a('backup').onclick = e => downloadBackup(e.currentTarget);
  a('delacc').onclick = deleteAccount;
  $$('[data-unv]').forEach(b => b.onclick = async () => { await sb.from('invites').delete().eq('id', b.dataset.unv); loadMembers(); });
}
async function downloadBackup(btn) {
  btn.disabled = true;
  try {
    const out = { app: 'daftar', version: '4.1', exported_at: new Date().toISOString(), workspace: { id: S.ws.id, name: S.ws.name },
      properties: S.props, units: S.units, documents: S.docs };
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `daftar-backup-${today()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('تم تنزيل النسخة ✓');
  } catch (e) { toast(errMsg(e)); }
  btn.disabled = false;
}
async function deleteAccount() {
  const solo = [];
  for (const w of S.wss.filter(x => x.role === 'owner')) {
    const { data } = await sb.from('members').select('user_id').eq('workspace_id', w.id).eq('role', 'owner');
    if ((data || []).length <= 1) solo.push(w);
  }
  const v = prompt(`حذف الحساب نهائياً${solo.length ? `، ومعه ${solo.length === 1 ? 'مساحة' : 'مساحات'}: ${solo.map(w => w.name).join('، ')} بكل مستنداتها وصورها` : ''}.\nما يمكن التراجع. نزّل نسخة قبل إذا تحتاجها.\n\nاكتب كلمة: حذف`);
  if ((v || '').trim() !== 'حذف') return;
  toast('جاري الحذف…', 20000);
  try {
    for (const w of solo) {
      for (let i = 0; i < 50; i++) {
        const { data } = await sb.storage.from('docs').list(w.id, { limit: 1000 });
        if (!data || !data.length) break;
        await sb.storage.from('docs').remove(data.map(f => w.id + '/' + f.name));
      }
    }
    const { error } = await sb.rpc('delete_my_account');
    if (error) throw error;
    await IDB.clear('cache'); await IDB.clear('queue');
    await sb.auth.signOut().catch(() => {});
    S.ws = null; lsSet('ws', null);
    renderLogin(); toast('انحذف حسابك وبياناتك. شكراً لاستخدامك دفتر', 6000);
  } catch (e) { toast(errMsg(e)); }
}
async function shareInvite(token, email) {
  const url = location.origin + location.pathname + '#join=' + token;
  const text = `أدعوك لمساحة «${S.ws.name}» في تطبيق دفتر. افتح الرابط وسجّل دخولك${email ? ' ببريدك ' + email : ''}:\n${url}`;
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('انسخ رابط الدعوة، أرسله له بالواتساب'); } catch (e) { toast('انسخ الرابط من المربع'); }
}
function applyTheme() { const t = lsGet('theme'); if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }

applyTheme();
boot().catch(e => { console.error(e); $('#app').innerHTML = `<div class="setup c3d"><h1>تعذر التشغيل</h1><p>${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">إعادة المحاولة</button></div>`; });
})();

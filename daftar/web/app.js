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
const MONTHS = [T("يناير"), T("فبراير"), T("مارس"), T("أبريل"), T("مايو"), T("يونيو"), T("يوليو"), T("أغسطس"), T("سبتمبر"), T("أكتوبر"), T("نوفمبر"), T("ديسمبر")];
const KIND = { invoice: T("فاتورة"), electricity: T("كهرباء"), water: T("ماء"), receipt: T("سند / إيصال"), lease: T("عقد إيجار"), lease_cancel: T("إلغاء عقد"), warranty: T("ضمان"), other: T("أخرى") };
const ROLE = { owner: T("مالك"), editor: T("محرر"), viewer: T("مشاهد"), accountant: T("محاسب") };
const ROLE_HINT = { editor: T("يرفع ويعدّل"), viewer: T("يشوف بس"), accountant: T("يشوف ويصدّر للمحاسبة") };
// الخدمات: كل مستخدم يختار اللي تناسبه، ويقدر يضيف خدمات خاصة باسمه
const SERVICES = {
  invoices: { name: T("الفواتير والمشتريات"), hint: T("فواتير المحلات والمصاريف اليومية"), ico: 'invoice', kinds: ['invoice', 'other'] },
  utilities: { name: T("الكهرباء والماء"), hint: T("فواتير الخدمات الشهرية لكل حساب"), ico: 'electricity', kinds: ['electricity', 'water'] },
  rentals: { name: T("العقارات والإيجارات"), hint: T("العقود والمستأجرين والإيجار المتأخر"), ico: 'lease', kinds: ['lease', 'lease_cancel'] },
  receipts: { name: T("السندات والإيصالات"), hint: T("سندات القبض والصرف"), ico: 'receipt', kinds: ['receipt'] },
  warranties: { name: T("الضمانات"), hint: T("تنبيه قبل ما ينتهي ضمان أي جهاز"), ico: 'warranty', kinds: ['warranty'] }
};
const KIND_SVC = {}; for (const [k, v] of Object.entries(SERVICES)) for (const x of v.kinds) KIND_SVC[x] = k;
const CAT_IDEAS = [T("صيانة"), T("سيارات"), T("مدارس"), T("علاج"), T("اشتراكات"), T("سفر"), T("مقاولات"), T("رواتب")];
// صلاحيات الموظفين
const PERMS = [
  ['upload', T("يرفع مستندات"), T("يصوّر ويرفع ويدخل الفواتير")],
  ['edit', T("يعدّل كل المستندات"), T("يعدّل ويراجع اللي رفعه غيره")],
  ['delete', T("يحذف"), T("حذف المستندات وصورها")],
  ['props', T("يدير العقارات"), T("إضافة وتعديل العقارات والوحدات")],
  ['export', T("يصدّر التقارير"), T("تنزيل Excel للمحاسب")]
];
const PRESETS = {
  entry: [T("مدخل بيانات"), { upload: true, edit: false, delete: false, props: false, export: false }],
  accountant: [T("محاسب"), { upload: false, edit: false, delete: false, props: false, export: true }],
  manager: [T("مدير"), { upload: true, edit: true, delete: true, props: true, export: true }],
  viewer: [T("مشاهد"), { upload: false, edit: false, delete: false, props: false, export: false }]
};
const ROLE_P = { editor: ['upload', 'edit', 'props', 'export'], accountant: ['export'], viewer: [] };
const PLANS = window.DAFTAR_PLANS || [];
const PLAN = Object.fromEntries(PLANS.map(p => [p.id, [T(p.name), p.scans, p.users, p.price]]));
if (!PLAN.free) Object.assign(PLAN, { free: [T("مجانية"), 30, 1, 0], basic: [T("أساسية"), 300, 3], pro: [T("احترافية"), 2000, 10], office: [T("مكاتب"), 10000, 25] });
const FAQ = window.DAFTAR_FAQ || [];
// أثناء التجربة المجانية تشتغل المساحة كأنها احترافية
const trialDays = w => w && w.plan === 'free' && w.trial_until ? Math.ceil((new Date(w.trial_until) - Date.now()) / 864e5) : 0;
const effPlan = w => trialDays(w) > 0 ? 'pro' : (w && w.plan) || 'free';
const DIR = { out: T("مصروف"), in: T("دخل"), none: T("للعلم فقط") };
const CUR_AR = { OMR: T("ر.ع"), SAR: T("ر.س"), AED: T("د.إ"), BHD: T("د.ب"), KWD: T("د.ك"), QAR: T("ر.ق"), USD: '$', EUR: '€', GBP: '£', INR: '₹', PKR: 'Rs', EGP: 'E£', JOD: 'JD', MAD: 'MAD', TRY: '₺', IDR: 'Rp', MYR: 'RM', PHP: '₱', CNY: '¥', JPY: '¥', KRW: '₩', NGN: '₦', KES: 'KSh', ZAR: 'R', BRL: 'R$', MXN: 'MX$', CAD: 'C$', AUD: 'A$', CHF: 'CHF', RUB: '₽', BDT: '৳' };
// العملة الافتراضية حسب بلد الجوال (الشخص يقدر يغيّرها لكل مستند)
const REGION_CUR = { OM: 'OMR', SA: 'SAR', AE: 'AED', BH: 'BHD', KW: 'KWD', QA: 'QAR', US: 'USD', GB: 'GBP', IN: 'INR', PK: 'PKR', EG: 'EGP', JO: 'JOD', MA: 'MAD', TR: 'TRY', ID: 'IDR', MY: 'MYR', PH: 'PHP', CN: 'CNY', JP: 'JPY', KR: 'KRW', NG: 'NGN', KE: 'KES', ZA: 'ZAR', BR: 'BRL', MX: 'MXN', CA: 'CAD', AU: 'AUD', CH: 'CHF', RU: 'RUB', BD: 'BDT', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', IE: 'EUR', PT: 'EUR', FI: 'EUR', GR: 'EUR' };
const DEF_CUR = (() => { let saved = null; try { saved = localStorage.getItem('kaydly.cur'); } catch (e) {} if (saved && CUR_AR[saved]) return saved;
  for (const l of navigator.languages || [navigator.language || '']) { const m = /[-_]([A-Z]{2})$/i.exec(l); if (m && REGION_CUR[m[1].toUpperCase()]) return REGION_CUR[m[1].toUpperCase()]; }
  return (window.KAYDLY_LANG || 'ar') === 'ar' ? 'OMR' : 'USD'; })();
const DEC = c => (c === 'OMR' || c === 'BHD' || c === 'KWD' || c === 'JOD') ? 3 : (c === 'JPY' || c === 'KRW' || c === 'IDR') ? 0 : 2;
// 5.3.6: مقارنة المبالغ بأصغر وحدة في العملة (بيسة/فلس/هللة/ين) بدل تساهل ثابت 0.011 لكل العملات.
//   105.010 و105.000 ريال عماني = فرق 10 بيسات = تعارض (كان يختفي). نحول لعدد صحيح عشان أخطاء الكسور العشرية ما تأثر
const minorU = (v, c) => { const k = Math.pow(10, c ? DEC(c) : 3), x = Math.abs(+v) * k; return Math.sign(+v) * Math.round(x + 1e-9 * Math.max(1, x)); };
const amtDiff = (a, b, c) => minorU(a, c) !== minorU(b, c);
const fmtN = (n, cur = DEF_CUR) => (n == null || n === '' || !isFinite(+n)) ? '—'
  : (+n).toLocaleString('en-US', { minimumFractionDigits: DEC(cur), maximumFractionDigits: DEC(cur) });
const fmtD = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
// التاريخ الهجري جنب الميلادي (اختياري من الإعدادات، ومفعّل تلقائياً للسعودية)
const HIJRI = (() => { let v = null; try { v = localStorage.getItem('kaydly.hijri'); } catch (e) {} return v == null ? DEF_CUR === 'SAR' : v === '1'; })();
let hijriFmt = null;
try { hijriFmt = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }); } catch (e) {}
const fmtH = d => { if (!d || !hijriFmt || !/^\d{4}-\d{2}-\d{2}/.test(d)) return ''; try { return hijriFmt.format(new Date(d.slice(0, 10) + 'T12:00:00Z')).replace(/\s*هـ\s*/, '') + ' ' + T("هـ"); } catch (e) { return ''; } };
// أرقام وتواريخ معزولة عشان ما يتلخبط ترتيبها داخل النص العربي
const bN = (n, cur) => `<bdi class="num">${fmtN(n, cur)}</bdi>`;
const bD = d => d ? `<bdi class="num">${fmtD(d)}</bdi>${HIJRI && fmtH(d) ? ` <small class="hijri"><bdi class="num">${fmtH(d)}</bdi></small>` : ''}` : '';
// مفاتيح الدول لربط الواتساب: واتساب يرسل الرقم دولياً (مثل 9665xxxxxxxx)، فلازم نحفظه بنفس الشكل
const WA_CC = [['968', '🇴🇲'], ['966', '🇸🇦'], ['971', '🇦🇪'], ['974', '🇶🇦'], ['973', '🇧🇭'], ['965', '🇰🇼'], ['20', '🇪🇬'], ['962', '🇯🇴'], ['964', '🇮🇶'], ['212', '🇲🇦'], ['91', '🇮🇳'], ['92', '🇵🇰'], ['44', '🇬🇧'], ['1', '🇺🇸']];
const WA_HINT = { 968: '9xxxxxxx', 966: '05xxxxxxxx', 971: '05xxxxxxxx', 974: '3xxxxxxx', 973: '3xxxxxxx', 965: '5xxxxxxx', 20: '01xxxxxxxxx', 962: '07xxxxxxxx' };
const waDefCC = () => ({ OMR: '968', SAR: '966', AED: '971', QAR: '974', BHD: '973', KWD: '965', EGP: '20', JOD: '962', INR: '91', PKR: '92', GBP: '44', USD: '1', MAD: '212' })[DEF_CUR] || '968';
// يحوّل أي طريقة كتابة (05..، 5..، +966..، 00966..، أرقام عربية) لرقم دولي بدون +
function waNorm(raw, cc) {
  const t = toLatin(String(raw || '')).trim();
  let d = t.replace(/\D/g, '');
  if (/^\+/.test(t) || /^00/.test(d)) d = d.replace(/^00/, '');
  else { d = d.replace(/^0+/, ''); if (!(d.startsWith(cc) && d.length >= cc.length + 8)) d = cc + d; }
  return d.length >= 10 && d.length <= 15 ? d : null;
}
// السعر بعملة البلد لو متوفرة (الخليج ومصر والأردن)، وإلا بالدولار
const planPrice = p => { const [v, c] = (window.DAFTAR_PRICE || (x => [x.price, 'USD']))(p, DEF_CUR); return { v, c, txt: c === 'USD' ? '$' + fmtN(v, 'USD') : fmtN(v, c) + ' ' + (CUR_AR[c] || c) }; };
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
  receipt: '<rect x="2.5" y="6" width="19" height="12" rx="3" fill="#fff"/><circle cx="12" cy="12" r="3" fill="#11908A"/><path d="M5.5 9.5h1M17.5 14.5h1" stroke="#11908A" stroke-width="1.8" stroke-linecap="round"/>',
  warranty: '<path d="M12 2.5 20 5.5v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" fill="#fff"/><path d="m8.5 12 2.5 2.5 4.5-5" stroke="#C2410C" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  custom: '<path d="M3 12.5V4a1 1 0 0 1 1-1h8.5L21 11.5 12.5 20z" fill="#fff"/><circle cx="8" cy="8" r="1.8" fill="#C026D3"/>',
  live: '<circle cx="12" cy="12" r="9" fill="#fff"/><path d="M12 7v5l3.5 2" stroke="#2563EB" stroke-width="2" fill="none" stroke-linecap="round"/>'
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
I.live = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>';
I.users = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>';

/* ================= الحالة ================= */
const S = {
  session: null, user: null, wss: [], ws: null, role: null,
  docs: [], byId: new Map(), props: [], units: [], alerts: [], usage: 0, members: [], invites: [],
  view: 'home', propId: null, unitId: null, membersFor: null,
  f: { q: '', kind: 'all', review: false, unit: '' },
  queue: [], qRunning: false, loading: false, online: navigator.onLine, chan: null,
  chat: [], wsSum: null, waLinks: null, year: null, cb: { fails: 0, until: 0 },
  cats: [], activity: [], fresh: new Set(), perms: null, v42: true, v53: true, upCat: '',
  // يزيد مع كل خروج أو تبديل مستخدم: أي طلب قديم يرجع بعدها ينهمل
  epoch: 0
};
// الصلاحيات: المالك كل شي، والموظف حسب اللي حدده المالك (أو حسب دوره إذا ما تحدد)
const can = p => S.role === 'owner' || (S.perms && typeof S.perms[p] === 'boolean' ? S.perms[p] : (ROLE_P[S.role] || []).includes(p));
const canEdit = () => can('upload') || can('edit');
const svcList = () => S.ws && Array.isArray(S.ws.services) ? S.ws.services : Object.keys(SERVICES);
const svcOn = k => svcList().includes(k);
const docSvc = d => d.category_id ? 'c:' + d.category_id : (KIND_SVC[d.kind] || 'invoices');
const catName = id => (S.cats.find(c => c.id === id) || {}).name || '';
const relTime = t => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 6e4);
  if (m < 1) return T("الحين"); if (m < 60) return T("قبل {n} د", { n: m });
  const h = Math.round(m / 60); if (h < 24) return T("قبل {n} س", { n: h });
  if (h < 48) return T("أمس"); return fmtD(new Date(t).toISOString().slice(0, 10));
};
const missingCol = e => e && (e.code === '42703' || e.code === 'PGRST204' || e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || e.code === 'PGRST205' || /column|does not exist|schema cache/i.test(e.message || ''));
const APP_VER = '5.3.6';
const isOwner = () => S.role === 'owner';
const unitName = id => { const u = S.units.find(x => x.id === id); if (!u) return ''; const p = S.props.find(x => x.id === u.property_id); return (p ? p.name + ' – ' : '') + u.name; };
const docAmount = d => d.kind === 'receipt' ? d.paid_amount : d.amount;
// الإشعار الدائن (مرتجع من المورد): ينقص المصاريف والضريبة، مو دخل نقدي
const isCredit = d => d.kind === 'invoice' && d.doc_subtype === 'credit_note';
// العملة مخمّنة (مو مكتوبة في المستند): ما يدخل أي مجموع لين يأكدها المستخدم
const curOk = d => d.currency_confirmed !== false;
// 5.3.5: قاعدة واحدة لكل المجاميع (الرئيسية، التقارير، العقار والوحدة، الضريبة، Excel، CSV، المساعد):
// السند المربوط بفاتورة أو فاتورة خدمة (أو بمستند ما تقدر تشوفه) = «دفعة» تسدد مستند انحسب، ما تنحسب مصروف مرة ثانية.
// سند الإيجار المربوط بعقد، والسند غير المربوط = ينحسب. نفس قاعدة المساعد (functions/ask)
const linkedKind = d => d.linked_id ? ((S.byId.get(d.linked_id) || {}).kind || 'hidden') : null;
const isPayment = d => d.kind === 'receipt' && !!d.linked_id && linkedKind(d) !== 'lease';
// المبلغ اللي يدخل المجاميع، بعملة مستنده. المرتجع بالسالب
const money = d => {
  if (!curOk(d) || (d.direction !== 'in' && d.direction !== 'out') || isPayment(d)) return null;
  const a = docAmount(d); if (a == null || a === '' || !isFinite(+a)) return null;
  return isCredit(d) ? -Math.abs(+a) : +a;
};
const addTo = (m, c, v) => { m[c] = (m[c] || 0) + v; return m; };
const curSort = m => { const mc = mainCurrency(); return Object.keys(m).sort((a, b) => a === mc ? -1 : b === mc ? 1 : a.localeCompare(b)); };
// «100.000 ر.ع · 20.00 $»: كل عملة لحالها، ما نجمعها أبداً
const fmtCurs = (m, zero) => { const ks = curSort(m).filter(c => Math.abs(m[c]) > 0.0005);
  return ks.length ? ks.map(c => `<bdi class="num" data-c="${c}">${fmtN(m[c], c)} <small>${CUR_AR[c] || c}</small></bdi>`).join(' · ') : (zero ?? `<bdi class="num">0</bdi>`); };

const sb = (CFG.SUPABASE_URL && window.supabase)
  ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

/* ================= التخزين المحلي (IndexedDB) =================
   - cache: آخر نسخة من بيانات كل مساحة، تفتح فوراً وبعدها تتحدث من الخادم (Caching)
   - queue: ملفات الرفع، تبقى حتى لو انقفل التطبيق أو انقطع الإنترنت (Message queue) */
const mkIDB = (name, upgrade) => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('no idb'));
    // الإصدار 1 دائماً: نسخة 5.2 تفتح «daftar» بالإصدار 1، فما نرفعه عشان التراجع يبقى يشتغل
    let fixed = false;
    const go = () => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => upgrade(r.result);
      r.onsuccess = () => {
        const db = r.result;
        // 5.3.6: قاعدة موجودة بالإصدار 1 بس بدون ولا مخزن (انقطاع وقت الإنشاء): ما فيها بيانات، فنحذفها ونرجع ننشئها
        //   (بدون كذا الطابور ما يشتغل أبداً والملفات القديمة تبقى عالقة). قاعدة فيها أي مخزن ما نلمسها
        if (!fixed && db.objectStoreNames.length === 0) {
          fixed = true; db.close();
          const d = indexedDB.deleteDatabase(name); d.onsuccess = go; d.onerror = () => rej(d.error); d.onblocked = () => rej(new Error('idb blocked'));
          return;
        }
        db.onversionchange = () => { db.close(); dbp = null; }; db.onclose = () => { dbp = null; }; res(db);
      };
      r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('idb blocked'));
    };
    go();
  }).catch(e => { dbp = null; throw e; })); // 5.3.5: فشل الفتح ما ينحفظ للأبد، المرة الجاية نحاول من جديد
  // 5.3.5: strict = نرمي الخطأ (حفظ/حذف/قراءة الطابور). بدونه نرجع undefined مثل قبل (الكاش ما يضر لو فشل)
  const tx = async (store, mode, fn, strict) => {
    try {
      const db = await open();
      return await new Promise((res, rej) => { const t = db.transaction(store, mode); const s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error || (r && r.error) || new Error('idb tx')); t.onabort = () => rej(t.error || new Error('idb abort')); });
    } catch (e) { if (strict) throw e; return undefined; }
  };
  const api = strict => ({
    get: (s, k) => tx(s, 'readonly', st => st.get(k), strict),
    put: (s, v, k) => tx(s, 'readwrite', st => k === undefined ? st.put(v) : st.put(v, k), strict),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k), strict),
    all: s => tx(s, 'readonly', st => st.getAll(), strict),
    keys: s => tx(s, 'readonly', st => st.getAllKeys(), strict),
    clear: s => tx(s, 'readwrite', st => st.clear(), strict)
  });
  return Object.assign(api(false), { strict: api(true) });
};
const IDB = mkIDB('daftar', db => { if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache'); if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' }); });
// 5.3.4: طابور الرفع في قاعدة منفصلة ما تقراها نسخة 5.2 (اللي ما تعرف صاحب الملف وترفعه باسم أي أحد داخل).
// items = ملفات معلقة لصاحبها (uid). quarantine = ملفات من نسخة قديمة بدون صاحب معروف: ما تنعرض ولا تنرفع
const QDB = mkIDB('daftar-queue', db => { if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' }); if (!db.objectStoreNames.contains('quarantine')) db.createObjectStore('quarantine', { keyPath: 'id' }); });
// 5.3.5: ملفات خلص رفعها (أو نقلها): نتذكر معرّفاتها عشان لو نسختها القديمة ما انحذفت ما ترجع تنرفع مرة ثانية
const qDone = {
  get: () => { try { return new Set(JSON.parse(localStorage.getItem('dq-done') || '[]')); } catch (e) { return new Set(); } },
  add: id => { try { const a = [...qDone.get()].filter(x => x !== id); a.push(id); localStorage.setItem('dq-done', JSON.stringify(a.slice(-500))); } catch (e) {} }
};
// ننقل الطابور القديم (daftar/queue): اللي له صاحب للطابور الجديد، واللي بدون صاحب للحجر مع بصمته (SHA-256)
// 5.3.5: المصدر ما ينحذف إلا بعد ما نحفظ النسخة الجديدة ونرجع نقراها ونتأكد منها (المعرّف، الصاحب، المساحة، docId، الحجم، البصمة).
//   أي فشل (امتلاء التخزين، فتح، قراءة، حفظ) = الملف القديم يبقى مكانه ونحاول المرة الجاية. فشل حذف المصدر = يبقى نسختين،
//   والنسخة الجديدة هي اللي تنرفع (والقديمة تنحذف المرة الجاية بعد التحقق). تبويبين: قفل navigator.locks لو موجود
let qMigrated = null;
const blobHash = async b => { try { return await sha256(await b.arrayBuffer()); } catch (e) { return null; } };
const sameItem = async (a, b, ha) => !!b && b.id === a.id && (b.uid || null) === (a.uid || null) && b.ws === a.ws && (b.docId || null) === (a.docId || null)
  && !!b.blob && b.blob.size === a.blob.size && ha != null && (await blobHash(b.blob)) === ha;
const migrateOnce = async () => {
  const res = { moved: 0, kept: 0, errors: [] };
  let old;
  try { old = (await IDB.strict.all('queue')) || []; } catch (e) { res.errors.push('read:' + (e && e.name)); return res; }
  const done = qDone.get();
  for (const it of old) {
    try {
      if (!it || !it.id) continue;
      if (!it.blob) { await IDB.strict.del('queue', it.id); continue; } // ما فيه ملف نخسره
      const store = it.uid ? 'items' : 'quarantine';
      const ha = await blobHash(it.blob);
      if (ha == null) { res.kept++; res.errors.push('hash'); continue; }
      if (it.uid && done.has(it.id)) { await IDB.strict.del('queue', it.id); res.moved++; continue; } // انرفع من قبل من الطابور الجديد
      let cur = await QDB.strict.get(store, it.id);
      if (!cur) { await QDB.strict.put(store, it.uid ? it : Object.assign({}, it, { hash: ha, movedAt: Date.now() })); cur = await QDB.strict.get(store, it.id); }
      if (!(await sameItem(it, cur, ha))) { res.kept++; res.errors.push('verify'); continue; }
      await IDB.strict.del('queue', it.id);
      res.moved++;
    } catch (e) { res.kept++; res.errors.push((e && e.name) || 'err'); }
  }
  if (res.errors.length) logEvent('warn', 'queue', 'migrate', res.errors.slice(0, 5).join(','), { kept: res.kept });
  return res;
};
const migrateQueue = () => qMigrated || (qMigrated = (async () => {
  try { return navigator.locks && navigator.locks.request ? await navigator.locks.request('daftar-queue-migrate', migrateOnce) : await migrateOnce(); }
  catch (e) { return { moved: 0, kept: 0, errors: [String(e && e.name)] }; }
})().finally(() => { qMigrated = null; }));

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
  if (!e) return T("صار خطأ");
  if (!navigator.onLine) return T("ما فيه إنترنت");
  const m = e.message || String(e);
  if (/JWT|token is expired|not authenticated/i.test(m)) return T("انتهت الجلسة، سجّل دخولك مرة ثانية");
  if (/Failed to fetch|NetworkError/i.test(m)) return T("تعذر الاتصال بالخادم");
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
// 5.3.6 (P0.6-13، سبب N12): النسخة الجديدة تتثبت وتطلب skipWaiting، بس Chrome أحياناً يرجّع يشغّل عامل الخدمة القديم
//   لطلب وصل من الصفحة في نفس لحظة إيقافه، فتبقى الجديدة «waiting» لين تنفتح صفحة من جديد (انقاس: تبقى أكثر من 90 ثانية).
//   وإعادة فتح الصفحة نفسها في هاللحظة ممكن تعلق (انقاس في Chromium: الطلب ما يرجع لدقيقتين). فما نعيد فتح الصفحة:
//   نفتح صفحة صغيرة فاضية (sw-nudge.html، بدون أي سكربت) داخل إطار مخفي. فتحها يخلي المتصفح يكمل تبديل النسخة،
//   والصفحة اللي يشتغل عليها المستخدم ما تتغير ولا يضيع منها شي (الصفحة الحالية أصلاً من الشبكة بالنسخة الجديدة).
//   مرة كل 20 ثانية بالكثير، وبس إذا فيه نسخة منتظرة أكثر من 3 ثواني
function swWatch(r) {
  let since = 0, last = 0;
  setInterval(() => {
    if (!r.waiting || !navigator.serviceWorker.controller) { since = 0; return; }
    if (!since) since = Date.now();
    if (Date.now() - since < 3000 || Date.now() - last < 20000) return;
    last = Date.now();
    const f = document.createElement('iframe');
    f.hidden = true; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1; f.src = 'sw-nudge.html?t=' + last;
    document.body.appendChild(f); setTimeout(() => f.remove(), 15000);
  }, 1000);
}
async function boot() {
  const sv = location.hash.match(/^#(upload|ask)$/);
  if (sv) { S.startView = sv[1]; history.replaceState(null, '', location.pathname); }
  const j = location.hash.match(/join=([a-f0-9]{32})/i);
  if (j) { lsSet('join', j[1]); history.replaceState(null, '', location.pathname); }
  if (!sb) return renderSetup();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').then(r => { S.swReg = r; r.update().catch(() => {}); swWatch(r); }).catch(() => {});
  window.addEventListener('online', () => { S.online = true; if (S.swReg) S.swReg.update().catch(() => {}); renderTop(); reload(); if (myQ().some(q => q.st === 'wait')) runQueue(); });
  window.addEventListener('offline', () => { S.online = false; renderTop(); });
  // رابط الدخول من البريد: يدعم الشكلين (#access_token أو ?code / ?token_hash)
  const qs = new URLSearchParams(location.search);
  let linkErr = '';
  if (qs.get('token_hash')) {
    const { error } = await sb.auth.verifyOtp({ token_hash: qs.get('token_hash'), type: qs.get('type') || 'email' });
    if (error) linkErr = T("الرابط انتهت صلاحيته أو استُخدم، اطلب رسالة جديدة");
    history.replaceState(null, '', location.pathname);
  } else if (qs.get('code')) {
    const { error } = await sb.auth.exchangeCodeForSession(qs.get('code'));
    if (error) linkErr = T("الرابط انفتح في متصفح غير اللي طلبت منه الدخول. اكتب بريدك هنا واطلب رسالة جديدة، وافتحها بنفس المتصفح.");
    history.replaceState(null, '', location.pathname);
  }
  const fromLink = /access_token=/.test(location.hash);
  const { data } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((ev, session) => {
    // خروج أو انتهاء الجلسة (من هالتبويب أو تبويب ثاني): نمسح كل شي معروض ونوقف التحديثات
    if (ev === 'SIGNED_OUT' || !session) {
      if (S.user) { const expired = !S.loggingOut; endSession(); renderLogin(); if (expired) toast(T("انتهت الجلسة، سجّل دخولك مرة ثانية"), 5000); }
      return;
    }
    // 5.3.6 (R3): تجديد رمز كان شغال وقت الخروج وخلص بعده: المكتبة ترجّع تحفظ جلسة اللي طلع. ما نعتمدها ونشيلها من الجهاز
    if (!S.user && ev === 'TOKEN_REFRESHED' && S.outUid && session.user && session.user.id === S.outUid) { dropLocalSession().catch(() => {}); return; }
    if (ev === 'SIGNED_IN' && session.user) S.outUid = null;
    // مستخدم ثاني دخل على نفس الجهاز: ما نخلي بيانات الأول تبين له
    if (S.user && session.user.id !== S.user.id) {
      endSession(); S.session = session; S.user = session.user; setTimeout(afterLogin, 0); return;
    }
    S.session = session; S.user = session.user;
  });
  if (/access_token=|error_description=/.test(location.hash)) {
    const m = decodeURIComponent((location.hash.match(/error_description=([^&]+)/) || [])[1] || '').replace(/\+/g, ' ');
    history.replaceState(null, '', location.pathname);
    if (m && !data.session) linkErr = T("الرابط انتهت صلاحيته أو استُخدم، اطلب رسالة جديدة");
  }
  if (data.session) {
    S.session = data.session; S.user = data.session.user;
    if (fromLink || qs.get('code') || qs.get('token_hash')) toast(T("تم تسجيل دخولك ✓"));
    await afterLogin();
  } else { renderLogin(); if (linkErr) $('#lerr').textContent = linkErr; }
}

// إنهاء جلسة المستخدم الحالي على هالجهاز. wipe = نمسح نسخته المحفوظة من البيانات (خروج صريح).
// الملفات المعلقة ما تنحذف: محفوظة باسم صاحبها وترجع له بس لما يدخل هو
function endSession(opts = {}) {
  const uid = S.user && S.user.id;
  S.epoch++;
  stopRealtime(); clearTimeout(rtT);
  try { closeSheet(); } catch (e) {}
  for (const q of S.queue) if (q.thumb) URL.revokeObjectURL(q.thumb);
  Object.assign(S, { session: null, user: null, wss: [], ws: null, role: null, perms: null, docs: [], byId: new Map(), props: [], units: [], alerts: [],
    usage: 0, members: [], invites: [], chat: [], wsSum: null, waLinks: null, cats: [], activity: [], queue: [], qRunning: false, loadErr: null,
    view: 'home', propId: null, unitId: null, membersFor: null, startView: null, expY: null, vat: null, waCode: null,
    admin: null, isAdmin: false, qzN: 0, offlineCache: false, cachedAt: null });
  lsSet('ws', null);
  if (opts.wipe && uid) { lsSet('wss:' + uid, null); return wipeUserData(uid, opts.dropQueue); }
  return Promise.resolve();
}
async function wipeUserData(uid, dropQueue) {
  for (const k of (await IDB.keys('cache')) || []) if (String(k).endsWith(':' + uid)) await IDB.del('cache', k);
  if (dropQueue) for (const it of (await QDB.all('items')) || []) if (it.uid === uid) await QDB.del('items', it.id);
}
// مكتبة الدخول ما تشيل الجلسة من الجهاز لو الخادم رد بخطأ (500 أو بدون إنترنت)، حتى مع scope local (تتصل بالخادم بعد)
async function dropLocalSession() {
  try { sb.auth.stopAutoRefresh && sb.auth.stopAutoRefresh(); } catch (e) {}
  try { if (typeof sb.auth._removeSession === 'function') await sb.auth._removeSession(); } catch (e) {}
  try { const k = sb.auth.storageKey; if (k) for (const x of [k, k + '-code-verifier', k + '-user']) localStorage.removeItem(x); } catch (e) {}
}
// 5.3.6: مين صاحب الجلسة المحفوظة في الجهاز الحين (عشان ما نشيل جلسة مستخدم دخل بعد ما بدأ خروج اللي قبله)
const storedUid = () => { try { const v = JSON.parse(localStorage.getItem(sb.auth.storageKey) || 'null'); return (v && v.user && v.user.id) || null; } catch (e) { return null; } };
// 5.3.6: نبلغ الخادم بالخروج برمز الجلسة القديمة نفسها، بدون مكتبة الدخول (المكتبة بعد ما يرد الخادم تمسح «الجلسة الحالية»، ولو
//   مستخدم ثاني دخل خلال الانتظار كانت تمسح جلسته هو).
// 5.3.6 (مراجعة مستقلة R2): لو رمز الدخول منتهي (أو قرّب) نجدده أول برمز التجديد (بدون ما نحفظه في الجهاز)، عشان الخادم يلغي فعلاً.
//   للخروج من هالجهاز: 401/403/404 أو رمز تجديد مرفوض = الجلسة أصلاً منتهية = نجاح.
//   للخروج من كل الأجهزة: النجاح بس لو الخادم قبل الطلب برمز صالح (قبل: الرمز المنتهي ينرفض 403 وكنا نعتبره نجاح، فتطلع رسالة نجاح كاذبة)
const jwtExp = (t) => { try { return JSON.parse(atob(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch (e) { return 0; } };
async function revokeOnServer(tok, scope) {
  scope = scope || 'local';
  const global = scope === 'global';
  let access = tok && tok.access;
  if (!access && !(tok && tok.refresh)) return { error: new Error('no token') };
  try {
    if ((!access || jwtExp(access) < Date.now() + 30000) && tok.refresh) {
      const r = await fetch(`${CFG.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: CFG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: tok.refresh }) });
      if (r.ok) { const j = await r.json().catch(() => ({})); if (j.access_token) access = j.access_token; tok.refresh = j.refresh_token || tok.refresh; }
      else if ([400, 401, 403].includes(r.status)) return global ? { error: new Error('session already ended') } : { error: null };
      else return { error: new Error('refresh HTTP ' + r.status) };
    }
    const r = await fetch(`${CFG.SUPABASE_URL}/auth/v1/logout?scope=${encodeURIComponent(scope)}`, { method: 'POST', headers: { apikey: CFG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + access } });
    if (r.ok) return { error: null };
    if ([401, 403, 404].includes(r.status)) return global ? { error: new Error('HTTP ' + r.status) } : { error: null };
    return { error: new Error('HTTP ' + r.status) };
  } catch (e) { return { error: e }; }
}
// 5.3.6: الخادم قال الجلسة منتهية: نشيلها من الجهاز بس لو للحين جلسة نفس المستخدم (حدث «خرجت» يرجّع شاشة الدخول)
function expireLocal(uid) { if (uid && storedUid() === uid) dropLocalSession().catch(() => {}); }
let signOutBusy = null;
async function signOutHere(scope, dropQueue) {
  // 5.3.6 (R7): طلب «كل الأجهزة» وقت خروج عادي شغال: بعد ما يخلص نطلب الإلغاء الكامل برمز نفس الجلسة، ما نرجع نتيجة الخروج العادي
  if (signOutBusy) {
    const b = signOutBusy;
    if (scope !== 'global' || b.scope === 'global') return b.p;
    return b.p.then(async () => { const out = await revokeOnServer(b.tok, 'global'); if (out.error) toast(T("طلعت من هالجهاز، بس ما قدرنا نطلّعك من الأجهزة الثانية الحين"), 6000); return !out.error; });
  }
  const tok = { access: S.session && S.session.access_token, refresh: S.session && S.session.refresh_token };
  signOutBusy = { scope: scope || 'local', tok, p: null };
  return (signOutBusy.p = (async () => {
    const uid = S.user && S.user.id;
    // 5.3.6 (R3): أي «تجديد رمز» يوصل بعد الخروج لنفس المستخدم ما يرجّع جلسته (onAuthStateChange يشيله)
    S.outUid = uid;
    S.loggingOut = true;
    // 5.3.6: نشيل الجلسة المحفوظة من الجهاز فوراً وبدون انتظار (لو المستخدم سكّر أو حدّث الصفحة وقت الخروج ما ترجع)،
    //   بس لو هي جلسة نفس المستخدم. وتحت نعيدها مرة ثانية بعد ما يخلص أي تجديد رمز كان شغال
    if (uid && storedUid() === uid) { try { sb.auth.stopAutoRefresh && sb.auth.stopAutoRefresh(); const k = sb.auth.storageKey; for (const x of [k, k + '-code-verifier', k + '-user']) localStorage.removeItem(x); } catch (e) {} }
    // 5.3.5: نوقف كل شي محلي فوراً (رقم الجلسة يتغير، التحديثات والطابور يوقفون، والشاشة تنمسح) قبل ما ننتظر الخادم
    await endSession();
    renderLogin();
    if (uid) { lsSet('wss:' + uid, null); try { await wipeUserData(uid, dropQueue); } catch (e) { console.error(e); } }
    // 5.3.6: لو فيه تجديد رمز شغال لهالمستخدم، ننتظره يخلص (عشان ما يرجع يحفظ جلسته بعد ما نشيلها)، وبعدين نشيل الجلسة من الجهاز
    //   قبل ما نكلم الخادم. ونشيلها بس إذا للحين جلسته هو (مو جلسة واحد دخل بعده)
    try { await Promise.race([sb.auth.getSession(), new Promise(r => setTimeout(r, 3000))]); } catch (e) {}
    if (!storedUid() || storedUid() === uid) await dropLocalSession();
    S.loggingOut = false;
    const out = await revokeOnServer(tok, scope);
    if (out.error && scope === 'global') toast(T("طلعت من هالجهاز، بس ما قدرنا نطلّعك من الأجهزة الثانية الحين"), 6000);
    // 5.3.5: شاشة الدخول انعرضت فوق قبل الانتظار. ما نرسمها مرة ثانية لو المستخدم بدا يكتب فيها (كان البريد المكتوب ينمسح)
    if (!S.user && !$('#loginForm')) renderLogin();
    return !out.error;
  })().finally(() => { signOutBusy = null; }));
}
// العضوية انشالت (أو المساحة انحذفت): نمسح نسختها من الجهاز وما نعرض بياناتها
async function workspaceGone(ws) {
  const uid = S.user && S.user.id;
  await IDB.del('cache', cacheKey(ws));
  S.wss = S.wss.filter(w => w.id !== ws);
  if (uid) lsSet('wss:' + uid, JSON.stringify(S.wss));
  if (S.ws && S.ws.id === ws) {
    stopRealtime();
    Object.assign(S, { ws: null, docs: [], byId: new Map(), props: [], units: [], alerts: [], activity: [], cats: [], members: [], invites: [], chat: [] });
    // 5.3.5: ولا ملف من المساحة اللي انسحبت ينعرض (اسمه أو صورته). الملفات المعلقة تبقى على الجهاز لصاحبها
    pruneQueue();
    try { closeSheet(); } catch (e) {}
    toast(T("ما عاد عندك صلاحية على هالمساحة، وانشالت بياناتها من هالجهاز"), 6000);
    if (S.wss.length) await openWorkspace(S.wss[0].id); else renderOnboard();
  }
}

function renderSetup() {
  $('#app').innerHTML = `<div class="setup c3d"><h1>Bills Center</h1><p>${T("التطبيق جاهز، بس ما تم ربطه بالخادم بعد.")}</p>
    <p class="muted">${T("املأ رابط المشروع والمفتاح العام في ملف")} <bdi>config.js</bdi>.</p></div>`;
}

function renderLogin(step = 'email', email = '') {
  const join = lsGet('join');
  $('#app').innerHTML = `<div class="login"><form class="login-card c3d" id="loginForm" novalidate>
    <img src="icons/icon-192.png" alt="" width="72" height="72" style="border-radius:20px">
    <h1>Bills Center</h1><p class="tagline">${T("نظام إدارة الفواتير")}</p>
    <p class="muted" style="margin:0">${join ? T("وصلتك دعوة للانضمام. سجّل دخولك بنفس البريد اللي وصلته الدعوة.") : T("فواتيرك وعقود الإيجار في مكان واحد، مرتبة حسب كل عقار.")}</p>
    ${step === 'email' ? `
      <div class="field" style="width:100%"><label for="em">${T("بريدك الإلكتروني")}</label>
        <input id="em" type="email" inputmode="email" autocomplete="email" dir="ltr" required value="${esc(email)}" autofocus></div>
      <button class="btn primary" style="width:100%" type="submit">${T("أرسل لي رمز الدخول")}</button>
      <p class="meta">${T("بنرسل لك رمز من 6 أرقام على بريدك. ما تحتاج كلمة مرور.")}${window.DAFTAR_TRIAL_DAYS ? `<br><strong>${T("أول {n} يوم مجاناً بكل الميزات.", { n: window.DAFTAR_TRIAL_DAYS })}</strong>` : ''}</p>`
    : `
      <p style="margin:0">${T("أرسلنا رسالة إلى")} <bdi dir="ltr">${esc(email)}</bdi></p>
      <div class="banner" style="margin:0;text-align:start">${T("افتح الرسالة واضغط الرابط اللي فيها (مثل «Confirm email address» أو «Log In»). بيفتح لك Bills Center وأنت داخل مباشرة.")}<br>
        ${T("إذا كانت الرسالة فيها رمز من 6 أرقام، اكتبه هنا.")}</div>
      <p class="meta" style="margin:0">${T("ما وصلت؟ شيّك على البريد غير المهم (Junk / Spam).")}</p>
      <div class="field" style="width:100%"><label for="code">${T("رمز الدخول")}</label>
        <input id="code" class="code-in" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></div>
      <button class="btn primary" style="width:100%" type="submit">${T("دخول")}</button>
      <button class="btn ghost small" type="button" id="back">${T("غيّر البريد أو أعد الإرسال")}</button>`}
    <p class="err" id="lerr"></p>
    <p class="meta login-links"><a href="about.html">${T("وش هو Bills Center؟")}</a> · <a href="about.html#pricing">${T("الأسعار")}</a> · <a href="about.html#faq">${T("أسئلة شائعة")}</a> · <a href="privacy.html">${T("الخصوصية")}</a> · <a href="#" data-act="lang">🌐 ${esc(T.names[T.lang()] || T.lang())}</a></p></form></div>`;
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
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new Error(T("اكتب البريد بشكل صحيح"));
        const { error } = await sb.auth.signInWithOtp({ email: em, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error.status === 429 ? new Error(T("انتظر شوي قبل ما تطلب رمز جديد")) : error;
        renderLogin('code', em);
      } else {
        const code = $('#code').value;
        if (code.length !== 6) throw new Error(T("الرمز 6 أرقام"));
        const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
        if (error) throw new Error(T("الرمز غير صحيح أو انتهت صلاحيته"));
        S.session = data.session; S.user = data.user;
        try { sb.auth.startAutoRefresh && sb.auth.startAutoRefresh(); } catch (e) {}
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
    else { lsSet('ws', data); toast(T("تم انضمامك للمساحة ✓")); }
  }
  S.wssFailed = false;
  await loadWorkspaces();
  if (!S.wss.length && S.wssFailed) { $('#app').innerHTML = `<div class="login"><div class="login-card c3d"><h1>${T("ما فيه اتصال")}</h1><p class="muted">${T("افتح التطبيق مرة وحدة وأنت متصل عشان يشتغل بدون إنترنت بعدين.")}</p><button class="btn primary" id="retry">${T("حاول مرة ثانية")}</button></div></div>`; $('#retry').onclick = () => location.reload(); return; }
  if (!S.wss.length) return renderOnboard();
  const want = lsGet('ws');
  await openWorkspace((S.wss.find(w => w.id === want) || S.wss[0]).id);
  if (S.startView && (S.startView !== 'upload' || can('upload'))) { go(S.startView); S.startView = null; }
}

async function loadWorkspaces() {
  const q = v42 => Promise.all([
    sb.from('workspaces').select('*').order('created_at'),
    sb.from('members').select('workspace_id,role' + (v42 ? ',perms' : '')).eq('user_id', S.user.id)
  ]);
  const ep = S.epoch;
  let [w, m] = await q(true);
  if (ep !== S.epoch) return;
  if (missingCol(w.error) || missingCol(m.error)) { S.v42 = false; [w, m] = await q(false); }
  const wsKey = 'wss:' + S.user.id;
  if (w.error || m.error) {
    // 5.3.5: رفض من الخادم (401/403/42501/JWT) مو انقطاع: ما نفتح المساحات المحفوظة
    const er = w.error || m.error, netish = !navigator.onLine || /Failed to fetch|NetworkError|network|timeout|Load failed/i.test(String(er.message || ''));
    if (!netish) { toast(errMsg(er)); S.wss = []; S.wssFailed = true; if (/JWT|jwt|PGRST30/.test(String(er.message || er.code || '')) || er.code === 'PGRST301') expireLocal(S.user && S.user.id); return; }
    // بدون إنترنت: نفتح المساحات المحفوظة في الجهاز بدل ما نطلب إنشاء مساحة جديدة
    let saved = null; try { saved = JSON.parse(lsGet(wsKey) || 'null'); } catch (e) {}
    if (Array.isArray(saved) && saved.length) { S.wss = saved; S.online = false; return; }
    toast(errMsg(w.error || m.error)); S.wss = []; S.wssFailed = true; return;
  }
  const mine = new Map(m.data.map(x => [x.workspace_id, x]));
  S.wss = w.data.filter(x => mine.has(x.id)).map(x => ({ ...x, role: mine.get(x.id).role, perms: mine.get(x.id).perms || null }));
  lsSet(wsKey, JSON.stringify(S.wss));
  // مساحة انشالت عضويتها (أو انحذفت): نسختها المحفوظة لهالمستخدم تنحذف من الجهاز
  const keep = new Set(S.wss.map(x => cacheKey(x.id))), uid = S.user.id;
  for (const k of (await IDB.keys('cache')) || []) if (String(k).endsWith(':' + uid) && !keep.has(k)) IDB.del('cache', k);
  if (lsGet('ws') && !S.wss.some(x => x.id === lsGet('ws'))) lsSet('ws', null);
}

function renderOnboard(again = false) {
  $('#app').innerHTML = `<div class="login"><form class="login-card c3d" id="ob">
    <div class="steps" aria-label="${T("الخطوة 1 من")} 2"><i class="on"></i><i></i></div>
    <h1>${again ? T("مساحة جديدة") : T("أهلاً فيك 👋")}</h1>
    <p class="muted" style="margin:0">${again ? T("كل مساحة لها مستنداتها وأعضاؤها الخاصين.") : T("خلنا نسوي مساحتك الخاصة. محد يشوفها غيرك إلا اللي تدعوهم.")}</p>
    <div class="field" style="width:100%"><label for="wsn">${T("اسم المساحة")}</label>
      <input id="wsn" maxlength="80" placeholder="${T("مثلاً: عقارات العائلة")}" autofocus required></div>
    <button class="btn primary" style="width:100%" type="submit">${T("ابدأ")}</button>
    ${again ? `<button class="btn ghost small" type="button" id="obc">${T("رجوع")}</button>` : `<button class="btn ghost small" type="button" id="obo">${T("تسجيل خروج")}</button>`}
    <p class="err" id="oberr"></p></form></div>`;
  if (again) $('#obc').onclick = () => render();
  else $('#obo').onclick = () => signOutHere();
  $('#ob').onsubmit = async e => {
    e.preventDefault();
    const name = $('#wsn').value.trim();
    if (!name) return;
    const { data, error } = await sb.rpc('create_workspace', { p_name: name });
    if (error) { $('#oberr').textContent = errMsg(error); return; }
    renderServicesSetup(data, name);
  };
}

/* اختيار الخدمات: أول ما يسجل المستخدم يختار اللي تناسبه، ويضيف خدماته الخاصة */
function svcPicker(sel, cats) {
  return `<div class="svc-grid">${Object.entries(SERVICES).map(([k, v]) => `<button type="button" class="svc-card c3d" data-svc="${k}" aria-pressed="${sel.includes(k)}">
      ${ico(v.ico)}<span class="svc-txt"><strong>${v.name}</strong><span>${v.hint}</span></span><span class="tick" aria-hidden="true">✓</span></button>`).join('')}</div>
    <div class="h-sec" style="margin:6px 0 0"><h2 style="font-size:16px">${T("خدمة خاصة فيك؟")}</h2></div>
    <div class="addcat"><input class="input" id="catn" maxlength="40" placeholder="${T("اكتب اسمها، مثل: صيانة")}"><button type="button" class="btn" data-act="catadd">${I.plus}${T("إضافة")}</button></div>
    <div class="filters-row wrap" id="catl">${cats.map(c => `<button type="button" class="chip on" data-catrm="${esc(c)}">${esc(c)} ✕</button>`).join('')}
      ${CAT_IDEAS.filter(x => !cats.includes(x)).slice(0, 6).map(x => `<button type="button" class="chip ghost" data-idea="${esc(x)}">+ ${esc(x)}</button>`).join('')}</div>`;
}
function bindSvcPicker(st, redraw) {
  $$('[data-svc]').forEach(b => b.onclick = () => { const k = b.dataset.svc; st.sel = st.sel.includes(k) ? st.sel.filter(x => x !== k) : [...st.sel, k]; b.setAttribute('aria-pressed', st.sel.includes(k)); });
  const add = name => { name = (name || '').trim().slice(0, 40); if (name && !st.cats.includes(name)) st.cats.push(name); redraw(); const i = $('#catn'); if (i) i.focus(); };
  $('[data-act=catadd]').onclick = () => add($('#catn').value);
  $('#catn').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(e.target.value); } };
  $$('[data-idea]').forEach(b => b.onclick = () => add(b.dataset.idea));
  $$('[data-catrm]').forEach(b => b.onclick = () => { st.cats = st.cats.filter(x => x !== b.dataset.catrm); redraw(); });
}
function renderServicesSetup(wsId, wsName) {
  const st = { sel: ['invoices', 'utilities'], cats: [] };
  const draw = () => {
    $('#app').innerHTML = `<div class="login"><form class="login-card c3d wide" id="svf">
      <div class="steps" aria-label="${T("الخطوة 2 من")} 2"><i class="on"></i><i class="on"></i></div>
      <h1>${T("وش تبغى ترتّب في")} «${esc(wsName)}»؟</h1>
      <p class="muted" style="margin:0">${T("اختر الخدمات اللي تناسبك، والباقي نخفيه عنك. تقدر تغيّرها أي وقت من الإعدادات.")}</p>
      ${svcPicker(st.sel, st.cats)}
      <button class="btn primary" style="width:100%" type="submit">${T("يلا نبدأ")}</button>
      <p class="err" id="sverr"></p></form></div>`;
    bindSvcPicker(st, draw);
    $('#svf').onsubmit = async e => {
      e.preventDefault();
      if (!st.sel.length && !st.cats.length) { $('#sverr').textContent = T("اختر خدمة وحدة على الأقل"); return; }
      const btn = e.submitter || $('#svf button[type=submit]'); btn.disabled = true;
      const r = await sb.rpc('set_services', { p_ws: wsId, p_services: st.sel });
      // 5.3.5: وحدة وحدة بنفس ترتيب المستخدم (الإضافة دفعة وحدة تعطيها نفس الوقت، فيتلخبط ترتيب أزرار الخدمات)
      if (!r.error) for (const name of st.cats) await sb.from('categories').insert({ workspace_id: wsId, name });
      await loadWorkspaces();
      await openWorkspace(wsId);
      toast(T("مساحتك جاهزة ✓ صوّر أول فاتورة"));
    };
  };
  draw();
}

/* ================= تحميل البيانات ================= */
const DOC_COLS = 'id,workspace_id,img_hash,kind,direction,direction_manual,doc_no,doc_date,bill_month,description,party,amount,currency,vat_amount,vat_no,' +
  'account_no,consumer_no,total_payable,ref_no,service,paid_amount,contract_no,landlord,tenant,property_text,start_date,end_date,monthly_rent,months,' +
  'cancel_date,lease_role,warranty_until,property_id,unit_id,linked_id,link_note,link_issue,review_reasons,reviewed,needs_review,note,image_path,source,created_at,updated_at,created_by';
// قبل تحديث قاعدة البيانات لنسخة 4.2 ما فيه عمود الخدمة؛ نشتغل بدونه
const V53_COLS = ['net_amount', 'balance_due', 'due_date', 'doc_subtype', 'currency_confirmed', 'rounding_amount', 'prepaid_ref', 'pay_role'];
// 5.3.4: أعمدة تنقرا بس (ما تنرسل في الحفظ): وقت الإضافة الأصلي للمستند المسترجع من نسخة، عشان تاريخه في التقارير يبقى الأصلي
const V53_READ = ['orig_created_at'];
const docCols = () => (S.v42 ? DOC_COLS + ',category_id' : DOC_COLS) + (S.v53 ? ',' + V53_COLS.concat(V53_READ).join(',') : '');
// قبل تحديث قاعدة البيانات 5.3 نشيل الحقول الجديدة من الحفظ
const dropV53 = row => { if (!S.v53) for (const k of V53_COLS) delete row[k]; return row; };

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
  stopRealtime(); clearTimeout(rtT);
  S.ws = w; S.role = w.role; S.perms = w.perms || null; lsSet('ws', id);
  pruneQueue(); S.qzN = 0; S.waCode = null;
  S.view = 'home'; S.propId = null; S.unitId = null;
  S.docs = []; S.byId = new Map(); S.props = []; S.units = []; S.alerts = []; S.chat = []; S.wsSum = null; S.cats = []; S.activity = []; S.upCat = '';
  // نعرض آخر نسخة محفوظة في الجهاز فوراً، وبعدها نحدّث من الخادم
  const ep = S.epoch;
  let c = await IDB.get('cache', cacheKey(id));
  if (ep !== S.epoch) return;
  // 5.3.4: ما نعرض النسخة المحفوظة قبل ما نتأكد من الصلاحية:
  //  - متصل: نسأل الخادم عن العضوية والصلاحيات أول. انشالت = نمسح. تغيرت (حتى لو انقصت بدون ما تنشال العضوية) = ما نعرض القديم
  //  - رد الخادم برفض أو انتهاء الجلسة = مو «بدون إنترنت»: ما نعرض شي محفوظ
  //  - بدون اتصال فعلاً: نعرض النسخة المحفوظة بس إذا آخر تحقق من الصلاحية خلال 14 يوم، ومعها تنبيه
  if (c) {
    const v = await verifyMember(id);
    if (ep !== S.epoch || !S.ws || S.ws.id !== id) return;
    if (v.gone) return workspaceGone(id);
    if (v.denied) { c = null; await IDB.del('cache', cacheKey(id)); }
    else if (v.ok) { if (c.permsKey !== permsKey(v.role, v.perms)) { c = null; await IDB.del('cache', cacheKey(id)); } S.role = v.role; S.perms = v.perms; S.ws.role = v.role; S.ws.perms = v.perms; S.offlineCache = false; }
    else if (!c.verifiedAt || Date.now() - c.verifiedAt > OFFLINE_MAX) c = null;
    else S.offlineCache = true;
    if (ep !== S.epoch || !S.ws || S.ws.id !== id) return;
  }
  if (c && S.ws && S.ws.id === id) {
    S.docs = c.docs || []; S.byId = new Map(S.docs.map(d => [d.id, d])); S.props = c.props || []; S.units = c.units || [];
    S.alerts = c.alerts || []; S.usage = c.usage || 0; S.cachedAt = c.at; S.cats = c.cats || []; S.activity = c.activity || [];
  }
  render();
  // 5.3.5: الطابور يرجع بعد ما الخادم يأكد العضوية (أو لو ما فيه إنترنت أصلاً). رفض = ما نرجّعه
  const offline0 = !navigator.onLine;
  if (offline0) restoreQueue(id);
  loadMembers();
  await reload();
  if (ep !== S.epoch || !S.ws || S.ws.id !== id) return;
  if (!offline0 && S.denied !== id) restoreQueue(id);
  startRealtime();
}
const cacheKey = id => 'ws:' + id + ':' + (S.user ? S.user.id : '');
const OFFLINE_MAX = 14 * 864e5;
const permsKey = (role, perms) => JSON.stringify([role || '', perms || null]);
// العضوية من الخادم: ok (مع الدور والصلاحيات) / gone (انشالت) / denied (رفض أو جلسة منتهية) / offline (ما قدرنا نوصل)
async function verifyMember(ws) {
  const uid = S.user && S.user.id;
  if (!navigator.onLine) return { offline: true };
  let r; try { r = await sb.from('members').select('role' + (S.v42 ? ',perms' : '')).eq('workspace_id', ws).eq('user_id', uid).maybeSingle(); } catch (e) { return { offline: true }; }
  if (r.error) {
    const m = String(r.error.message || '');
    if (/Failed to fetch|NetworkError|network|timeout/i.test(m) || !r.status) return { offline: true };
    return { denied: true, error: r.error };
  }
  if (!r.data) return { gone: true };
  return { ok: true, role: r.data.role, perms: r.data.perms || null };
}

let reloadP = null, reloadAgain = false;
async function reload() {
  if (!S.ws) return;
  if (reloadP) { reloadAgain = true; return reloadP; }
  S.loading = true; renderTop();
  const ws = S.ws.id, ep = S.epoch, uid = S.user && S.user.id;
  let gone = false;
  reloadP = (async () => {
    try {
      // العضوية والصلاحيات من الخادم كل مرة: لو انشالت ما نعرض النسخة المحفوظة
      const mine = await sb.from('members').select('role' + (S.v42 ? ',perms' : '')).eq('workspace_id', ws).eq('user_id', uid).maybeSingle();
      if (ep !== S.epoch) return;
      if (!mine.error && !mine.data) { gone = true; return; }
      if (mine.data && S.ws && S.ws.id === ws) {
        const changed = permsKey(S.role, S.perms) !== permsKey(mine.data.role, mine.data.perms || null);
        S.role = mine.data.role; S.perms = mine.data.perms || null; S.ws.role = S.role; S.ws.perms = S.perms;
        // الصلاحية تغيرت: ما نخلي البيانات القديمة معروضة ولا محفوظة لين توصل البيانات الجديدة
        if (changed) { S.docs = []; S.byId = new Map(); S.activity = []; S.alerts = []; await IDB.del('cache', cacheKey(ws)); if (ep !== S.epoch) return; render(true); }
      }
      if (mine.error && !/Failed to fetch|NetworkError|network|timeout/i.test(String(mine.error.message || ''))) throw Object.assign(mine.error, { status: mine.error.status || mine.status });
      if (!mine.error) { S.offlineCache = false; if (S.denied === ws) S.denied = null; }
      const verified = !mine.error && !!mine.data; // 5.3.5: verifiedAt يتحدث بس بعد تحقق ناجح من العضوية
      const month = today().slice(0, 7) + '-01';
      const getDocs = () => fetchAll(() => sb.from('documents').select(docCols()).eq('workspace_id', ws).order('created_at', { ascending: false }).order('id'));
      const extra = S.v42 ? Promise.all([
        sb.from('categories').select('id,name,icon,keywords,created_at').eq('workspace_id', ws).order('created_at').order('id'),
        sb.from('activity').select('*').eq('workspace_id', ws).order('at', { ascending: false }).limit(60)
      ]) : Promise.resolve([{ data: [] }, { data: [] }]);
      const [docs, props, units, alerts, usage, [cats, act]] = await Promise.all([
        getDocs().catch(async e => { if (S.v53 && missingCol(e)) { S.v53 = false; return getDocs(); } throw e; })
          .catch(async e => { if (S.v42 && missingCol(e)) { S.v42 = false; return getDocs(); } throw e; }),
        sb.from('properties').select('*').eq('workspace_id', ws).order('name'),
        sb.from('units').select('*').eq('workspace_id', ws).order('name'),
        sb.from('alerts').select('*').eq('workspace_id', ws),
        sb.from('usage_monthly').select('scans').eq('workspace_id', ws).eq('month', month).maybeSingle(),
        extra
      ]);
      for (const r of [props, units, usage]) if (r.error) throw r.error;
      if (ep !== S.epoch || !S.ws || S.ws.id !== ws) return;
      S.docs = docs; S.byId = new Map(docs.map(d => [d.id, d]));
      S.props = props.data; S.units = units.data; S.alerts = alerts.error ? S.alerts : alerts.data;
      S.usage = usage.data ? usage.data.scans : 0;
      if (!cats.error) S.cats = cats.data || [];
      if (!act.error) S.activity = act.data || [];
      S.cachedAt = Date.now(); S.loadErr = alerts.error ? T("التنبيهات ما تحملت") + ': ' + errMsg(alerts.error) : null;
      const prevC = verified ? null : await IDB.get('cache', cacheKey(ws));
      if (ep !== S.epoch || !S.ws || S.ws.id !== ws) return;
      IDB.put('cache', { at: S.cachedAt, verifiedAt: verified ? Date.now() : (prevC && prevC.verifiedAt) || 0, permsKey: permsKey(S.role, S.perms), docs: S.docs, props: S.props, units: S.units, alerts: S.alerts, usage: S.usage, cats: S.cats, activity: S.activity }, cacheKey(ws));
    } catch (e) {
      // ما نعرض أرقام ناقصة كأنها كاملة: نبين إن التحميل فشل
      if (ep !== S.epoch) return;
      // الجلسة انتهت ورفض الخادم: نطلّع المستخدم بدل ما نعرض بيانات قديمة
      if (e && (e.status === 401 || e.code === 'PGRST301' || /jwt|JWT/.test(e.message || ''))) { expireLocal(S.user && S.user.id); return; }
      // رفض صلاحية من الخادم (مو انقطاع): ما نخلي نسخة محفوظة معروضة
      // 5.3.5: كل بيانات العرض تنمسح (المستندات والعقارات والوحدات والتنبيهات والخدمات والأعضاء والمحادثة)
      if (e && (e.status === 403 || e.code === '42501')) { S.denied = ws; Object.assign(S, { docs: [], byId: new Map(), activity: [], props: [], units: [], alerts: [], cats: [], members: [], invites: [], chat: [], wsSum: null }); await IDB.del('cache', cacheKey(ws)); }
      S.loadErr = errMsg(e);
      if (navigator.onLine) { toast(errMsg(e)); logEvent('error', 'reload', e.code, errMsg(e)); }
    }
  })();
  await reloadP;
  reloadP = null; S.loading = false;
  if (ep !== S.epoch) return;
  if (gone) { reloadAgain = false; return workspaceGone(ws); }
  if (reloadAgain) { reloadAgain = false; return reload(); }
  render(true);
}

let rtT;
function startRealtime() {
  stopRealtime();
  const id = S.ws.id;
  const bump = () => { if (!S.ws || S.ws.id !== id) return; clearTimeout(rtT); rtT = setTimeout(() => { if (!S.qRunning && S.ws && S.ws.id === id) reload(); }, 900); };
  try {
    S.chan = sb.channel('ws-' + id);
    for (const t of ['documents', 'properties', 'units', 'categories'])
      S.chan.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: 'workspace_id=eq.' + id }, bump);
    // كل حركة جديدة تظهر مباشرة في اللوحة عند كل الأعضاء
    S.chan.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity', filter: 'workspace_id=eq.' + id }, p => {
      const a = p.new; if (!a || !S.ws || S.ws.id !== id || a.workspace_id !== id || S.activity.some(x => x.id === a.id)) return;
      S.activity.unshift(a); S.activity = S.activity.slice(0, 100); S.fresh.add(a.id);
      if (a.actor !== S.user.id && a.entity === 'document') toast(`${a.actor_name || T("عضو")} ${actVerb(a)}: ${a.title || ''}`);
      if (S.view === 'home' || S.view === 'live') render(true);
      setTimeout(() => S.fresh.delete(a.id), 4000);
    });
    S.chan.subscribe();
  } catch (e) { S.chan = null; }
}
setInterval(() => { if (S.ws && (S.view === 'home' || S.view === 'live') && !$('#sheet') && document.visibilityState === 'visible') render(true); }, 60000);
function stopRealtime() { if (S.chan) { try { sb.removeChannel(S.chan); } catch (e) {} S.chan = null; } }

/* ================= الهيكل ================= */
function render(keep) {
  if (!S.ws) return;
  if (!$('#main')) {
    $('#app').innerHTML = `<div class="shell">
      <header class="topbar" id="top"></header>
      <main id="main"></main>
      <nav class="nav c3d" id="nav" aria-label="${T("التنقل")}"></nav></div>`;
  }
  renderTop(); renderNav();
  const y = keep ? window.scrollY : 0;
  const v = VIEWS[S.view] || VIEWS.home;
  // نحفظ اللي كتبه المستخدم لو انعادت الشاشة وهو يكتب (تحديث من الخادم)
  const typed = keep ? $$('#main input[id]:not([type=file]):not([type=checkbox]):not([type=radio])').filter(i => i.value).map(i => [i.id, i.value, document.activeElement === i]) : [];
  // 5.3.6: الحقل اللي المستخدم واقف فيه يرجع له التركيز حتى لو فاضي (قبل: لو انعادت الشاشة بعد ما ضغط على الحقل وقبل أول حرف،
  //   التركيز يضيع والحروف اللي يكتبها بعدها ما تنكتب في أي مكان)
  const ae = document.activeElement, focusId = keep && ae && ae.id && ae.closest && ae.closest('#main') && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) ? ae.id : null;
  const lerr = S.loadErr ? `<div class="panel c3d err-banner" role="alert"><strong>${S.cachedAt ? T("البيانات المعروضة من آخر تحديث، والتحديث الجديد فشل") : T("ما قدرنا نحمّل بياناتك — الأرقام هنا مو كاملة")}</strong>
    <div class="meta">${esc(S.loadErr)}</div><button class="btn small" data-act="reload">${T("حاول مرة ثانية")}</button></div>` : '';
  const offb = S.offlineCache ? `<div class="banner warn" data-offcache>${T("بدون اتصال: هذي نسخة محفوظة في الجهاز، وصلاحياتك ما تأكدنا منها من الخادم من")} ${S.cachedAt ? new Date(S.cachedAt).toLocaleDateString() : ''}</div>` : '';
  $('#main').innerHTML = `<section class="view ${keep ? '' : 'enter'}">${lerr}${offb}${v()}</section>`;
  const rl = $('[data-act=reload]'); if (rl) rl.onclick = () => reload();
  for (const [id, val, foc] of typed) { const i = document.getElementById(id); if (i && !i.value) { i.value = val; if (foc) i.focus(); } }
  if (focusId && document.activeElement !== document.getElementById(focusId)) { const i = document.getElementById(focusId); if (i) i.focus(); }
  bindView();
  if (keep) window.scrollTo(0, y); else window.scrollTo(0, 0);
}
function renderTop() {
  const t = $('#top'); if (!t || !S.ws) return;
  const initial = (S.user.email || '?').trim()[0].toUpperCase();
  const st = !S.online ? 'off' : (S.loading || S.qRunning) ? 'busy' : '';
  t.innerHTML = `<div class="brandmark"><img src="icons/icon-192.png" alt=""><div><div>Bills Center</div><div class="wsname">${esc(S.ws.name)}</div></div></div>
    <span class="sp"></span>
    <span class="sync ${st}"><i></i><span>${!S.online ? T("بدون إنترنت") : st ? T("جاري التحديث") : T("محدّث")}</span></span>
    <button class="avatar" data-nav="more" aria-label="${T("الحساب")}">${esc(initial)}</button>`;
}
function renderNav() {
  const n = $('#nav'); if (!n) return;
  const rev = S.docs.filter(d => d.needs_review).length;
  const b = (v, ic, l, badge) => `<button data-nav="${v}" ${S.view === v ? 'aria-current="page"' : ''}>${ic}<span>${l}</span>${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
  n.innerHTML = b('home', I.home, T("الرئيسية")) + b('docs', I.docs, T("المستندات"), rev || '') +
    (can('upload') ? `<button class="fab" data-nav="upload" aria-label="${T("رفع مستندات")}">${I.cam}</button>` : b('export', I.dl, T("تصدير"))) +
    (svcOn('rentals') ? b('props', I.build, T("عقاراتي")) : b('live', I.live, T("الحركات"))) + b('more', I.more, T("الإعدادات"));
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
  // كل عملة لحالها: 100 ريال و20 دولار ما يصيرون 120
  const inM = {}, outM = {};
  const byMonth = new Map();
  for (const d of S.docs) {
    const a = money(d); const dt = docDay(d);
    if (a == null || !dt) continue;
    const ym = dt.slice(0, 7), c = d.currency || DEF_CUR;
    if (d.direction === 'out') addTo(byMonth.get(ym) || (byMonth.set(ym, {}), byMonth.get(ym)), c, a);
    if (ym === m0) addTo(d.direction === 'in' ? inM : outM, c, a);
  }
  const months = []; const now = new Date();
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
  const chartCurs = curSort(Object.assign({ [cur]: 0 }, ...months.map(m => byMonth.get(m) || {})));
  const unconf = S.docs.filter(d => !curOk(d)).length;
  const heroTot = m => { const ks = curSort(m).filter(c => Math.abs(m[c]) > 0.0005); if (!ks.length) ks.push(cur);
    return ks.map(c => `<div class="total num${ks.length > 1 ? ' multi' : ''}" data-cur="${c}">${fmtN(m[c] || 0, c)}<small>${CUR_AR[c] || c}</small></div>`).join(''); };
  const rev = S.docs.filter(d => d.needs_review).length;
  const recent = S.docs.slice(0, 5);
  const me = (S.members.find(m => m.user_id === S.user.id) || {}).display_name || '';
  const hr = new Date().getHours();
  return `
  <p class="greet">${hr < 12 ? T("صباح الخير") : T("مساء الخير")}${me ? '، ' + esc(me) : ''} 👋</p>
  <div class="hero">
    <div><div class="lbl">${T("مصاريف")} ${MONTHS[now.getMonth()]}</div>
      <div data-hero-out>${heroTot(outM)}</div>
      <div class="sub" data-hero-in>${T("الدخل هذا الشهر")}: ${fmtCurs(inM, `<bdi class="num">${fmtN(0, cur)}</bdi>`)}</div></div>
    ${typeof HERO_SVG !== 'undefined' ? HERO_SVG : ''}
    <div class="chips">
      <span class="chip">${S.docs.length} ${T("مستند")}</span>
      ${rev ? `<button class="chip" data-act="rev">${rev} ${T("تحتاج مراجعة")}</button>` : ''}
      ${unconf ? `<button class="chip" data-act="rev" data-unconf>${unconf} ${T("عملتها غير مؤكدة (ما دخلت المجاميع)")}</button>` : ''}
      <span class="chip">${S.units.length} ${T("وحدة")}</span>
    </div>
  </div>
  ${can('upload') ? `<div class="quick">
    <label class="btn primary">${I.cam}<span>${T("صوّر مستند")}</span><input type="file" accept="image/*" capture="environment" data-up></label>
    <label class="btn">${I.img}<span>${T("رفع عدة ملفات")}</span><input type="file" accept="image/*,application/pdf,.xml,text/xml,application/xml" multiple data-up></label>
  </div>` : ''}
  <button class="askcard c3d" data-nav="ask"><span class="ask-ic">✦</span><span class="r-main"><strong>${T("اسأل")} Bills Center</strong><span class="muted">${T("«كم دفعت كهرباء على العمارة في 2025؟»")}</span></span></button>
  <div class="h-sec"><h2>${T("خدماتك")}</h2>${isOwner() ? `<button class="btn ghost small" data-act="svcedit">${T("تعديل")}</button>` : ''}</div>
  ${tilesHtml(m0)}
  <div class="h-sec"><h2>${T("التنبيهات")}</h2>${S.alerts.length ? `<span class="chip bad">${S.alerts.length}</span>` : ''}</div>
  ${alertsHtml()}
  ${S.v42 ? `<div class="h-sec"><h2><span class="live-dot" aria-hidden="true"></span>${T("مباشر")}</h2><button class="btn ghost small" data-nav="live">${T("كل الحركات")}</button></div>
  ${S.activity.length ? `<div class="rows c3d feed">${S.activity.slice(0, 6).map(actHtml).join('')}</div>` : `<div class="empty c3d small">${T("أي فاتورة تنضاف أو تتعدل من أي عضو أو من الواتساب، بتظهر هنا لحظتها.")}</div>`}` : ''}
  <div class="h-sec"><h2>${T("آخر 6 شهور")}</h2><span class="muted" style="font-size:13px">${T("المصاريف")}</span></div>
  ${chartCurs.map(c => { const mx = Math.max(1, ...months.map(m => (byMonth.get(m) || {})[c] || 0));
    return `<div class="panel c3d" data-chart-cur="${c}">${chartCurs.length > 1 ? `<p class="meta">${CUR_AR[c] || c}</p>` : ''}<div class="bars">${months.map(m => { const v = (byMonth.get(m) || {})[c] || 0; return `<div class="bar-row"><span>${MONTHS[+m.slice(5) - 1]}</span><div class="bar"><i style="width:${Math.max(0, Math.round(v / mx * 100))}%"></i></div><bdi class="num">${fmtN(v, c)}</bdi></div>`; }).join('')}</div></div>`; }).join('')}
  ${recent.length && !S.v42 ? `<div class="h-sec"><h2>${T("آخر ما انرفع")}</h2><button class="btn ghost small" data-nav="docs">${T("الكل")}</button></div>
  <div class="rows c3d">${recent.map(rowHtml).join('')}</div>` : S.docs.length ? '' : emptyStart()}
  ${bind(bindRows)}${bind(bindUpInputs)}${bind(bindTiles)}${bind(() => { $$('[data-act=rev]').forEach(r => r.onclick = () => { S.f.review = true; go('docs'); }); })}${bind(bindAlerts)}`;
};
function emptyStart() {
  return `<div class="empty c3d"><strong>${T("ابدأ بأول مستند")}</strong>${T("صوّر فاتورة كهرباء أو عقد إيجار، والنظام يقرأه ويرتبه لك.")}
    <br><br>${canEdit() ? T("نصيحة: أضف عقاراتك ووحداتك مع أرقام حسابات الكهرباء، عشان الفواتير تنربط فيها تلقائياً.") : ''}</div>`;
}
function mainCurrency() {
  const c = {}; for (const d of S.docs) c[d.currency] = (c[d.currency] || 0) + 1;
  return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || DEF_CUR;
}
function alertsHtml() {
  if (!S.alerts.length) return `<div class="panel c3d muted" style="text-align:center">${T("كل شي تمام، ما فيه تنبيهات")} ✓</div>`;
  const order = { rent_late: 0, lease_ending: 1, bill_spike: 2, dup_amount: 3, warranty_ending: 4, receipt_unlinked: 5 };
  const list = S.alerts.slice().sort((a, b) => (order[a.alert] ?? 9) - (order[b.alert] ?? 9) || String(a.ref_date).localeCompare(String(b.ref_date)));
  return `<div class="alerts c3d">${list.slice(0, 14).map(a => {
    const cur = a.currency || mainCurrency(); const bN = (v, c) => `<bdi class="num">${fmtN(v, c)} <small>${CUR_AR[c] || c}</small></bdi>`;
    const where = a.unit_id ? unitName(a.unit_id) : '';
    let cls, ic, t, s;
    if (a.alert === 'rent_late') { cls = 'late'; ic = '!'; t = `${T("إيجار متأخر")}: ${esc(a.label || T("مستأجر"))}`; s = `${a.n} ${a.n === 1 ? T("شهر") : T("شهور")} · ${T("المتبقي")} ${bN(a.amount, cur)} · ${T("من")} ${bD(a.ref_date)}`; }
    else if (a.alert === 'lease_ending') { cls = 'ending'; ic = '⏳'; t = `${T("عقد ينتهي بعد")} ${a.n} ${T("يوم")}`; s = `${esc(a.label || '')} · ${T("ينتهي")} ${bD(a.ref_date)}`; }
    else if (a.alert === 'bill_spike') { cls = 'spike'; ic = '↑'; t = `${T("فاتورة أعلى بـ")} ${a.n}% ${T("من نفس الشهر السنة الماضية")}`; s = `${T("حساب")} ${esc(a.label || '')} · ${monthName(a.ref_date)} · ${bN(a.amount, cur)} ${T("مقابل")} ${bN(a.other_amount, cur)}`; }
    else if (a.alert === 'dup_amount') { cls = 'spike'; ic = '×2'; t = `${T("نفس المبلغ لنفس المورد مرتين")}`; s = `${esc(a.label || '')} · ${bN(a.amount, cur)} · ${T("الفرق")} ${a.n} ${T("يوم — تأكد إنك ما دفعت مرتين")}`; }
    else if (a.alert === 'warranty_ending') { cls = 'ending'; ic = '🛡'; t = `${T("ضمان ينتهي بعد")} ${a.n} ${T("يوم")}`; s = `${esc(a.label || '')} · ${T("ينتهي")} ${bD(a.ref_date)}`; }
    else { cls = 'unlinked'; ic = '?'; t = T("سند غير مربوط"); s = `${esc(a.label || '')} · ${bN(a.amount, cur)} · ${bD(a.ref_date)} — ${T("ما لقينا الفاتورة أو العقد حقه")}`; }
    const canX = canEdit() && a.alert !== 'rent_late';
    return `<div class="aw"><button class="alert ${cls}" data-doc="${a.doc_id}" data-al="${a.alert}"><span class="dot">${ic}</span><span class="r-main"><span class="a-t">${t}</span><span class="a-s">${s}${where ? ' · ' + esc(where) : ''}</span></span></button>
      ${canX ? `<button class="a-x" data-dis="${a.alert}|${a.doc_id}" aria-label="${T("إخفاء التنبيه")}" title="${T("إخفاء")}">✕</button>` : ''}</div>`;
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
    toast(T("انخفى التنبيه")); render(true);
  });
}

/* ---------- صف مستند ---------- */
function rowHtml(d) {
  const amt = docAmount(d);
  const info = d.direction === 'none';
  const meta = [];
  const dt = d.kind === 'electricity' || d.kind === 'water' ? monthName(d.bill_month) : fmtD(d.doc_date || d.start_date);
  const hd = HIJRI && d.kind !== 'electricity' && d.kind !== 'water' ? fmtH(d.doc_date || d.start_date) : '';
  if (dt) meta.push('<bdi>' + esc(dt) + '</bdi>' + (hd ? ` <small class="hijri"><bdi>${esc(hd)}</bdi></small>` : ''));
  if (d.unit_id) meta.push(esc(unitName(d.unit_id)));
  const tags = [];
  if (d.needs_review) tags.push(`<span class="tag warn">${T("مراجعة")}</span>`);
  if (!curOk(d)) tags.push(`<span class="tag warn">${T("عملة غير مؤكدة")}</span>`);
  if (isCredit(d)) tags.push(`<span class="tag">${T("مرتجع")}</span>`);
  if (d.direction === 'in') tags.push(`<span class="tag t">${T("دخل")}</span>`);
  if (d.source === 'qr') tags.push('<span class="tag t">QR</span>');
  if (d.source === 'xml') tags.push('<span class="tag t">XML</span>');
  if (d.warranty_until) { const left = Math.round((new Date(d.warranty_until) - new Date(today())) / 864e5); tags.push(left >= 0 ? `<span class="tag ${left <= 45 ? 'warn' : 't'}">${T("ضمان")} ${left} ${T("يوم")}</span>` : `<span class="tag">${T("ضمان منتهي")}</span>`); }
  const k = KIND[d.kind] ? d.kind : 'invoice';
  return `<button class="row" data-doc="${d.id}">${ico(GLYPH[k] ? k : 'invoice')}
    <span class="r-main"><span class="r-desc">${esc(d.description || KIND[d.kind])}</span>
    <span class="r-meta"><span class="tag t">${KIND[d.kind] || ''}</span>${meta.join(' · ')} ${tags.join(' ')}</span>
    ${d.link_note || d.link_issue ? `<span class="r-note">${esc(d.link_issue || d.link_note)}</span>` : ''}</span>
    <span class="r-amt"><span class="a ${info ? 'info' : ''} num">${amt == null ? '—' : fmtN(isCredit(d) ? -Math.abs(+amt) : amt, d.currency)}</span><span class="c">${info ? DIR.none : (CUR_AR[d.currency] || d.currency)}</span></span></button>`;
}
function bindRows() { $$('.row[data-doc]').forEach(b => b.onclick = () => openDoc(b.dataset.doc)); }

/* ---------- لوحة الخدمات والحركات المباشرة ---------- */
function svcTiles() {
  const t = svcList().filter(k => SERVICES[k]).map(k => ({ key: 'svc:' + k, name: SERVICES[k].name, ico: SERVICES[k].ico, test: d => !d.category_id && KIND_SVC[d.kind] === k }));
  for (const c of S.cats) t.push({ key: 'cat:' + c.id, name: c.name, ico: 'custom', test: d => d.category_id === c.id });
  return t;
}
function tilesHtml(m0) {
  const tiles = svcTiles();
  return `<div class="tiles">${tiles.map(t => {
    let n = 0, all = 0; const sum = {};
    for (const d of S.docs) {
      if (!t.test(d)) continue; all++;
      const dt = docDay(d).slice(0, 7);
      if (dt === m0) { n++; const a = money(d); if (a != null && d.direction === 'out') addTo(sum, d.currency || DEF_CUR, a); }
    }
    const has = Object.values(sum).some(v => Math.abs(v) > 0.0005);
    return `<button class="tile c3d" data-tile="${t.key}">${ico(t.ico)}<span class="t-name">${esc(t.name)}</span>
      <span class="t-num num">${has ? fmtCurs(sum) : all}</span><span class="t-sub">${has ? `${n} ${T("هذا الشهر")}` : T("مستند")}</span></button>`;
  }).join('')}${isOwner() || can('edit') ? `<button class="tile add c3d" data-act="svcedit"><span class="plus">${I.plus}</span><span class="t-name">${T("أضف خدمة")}</span></button>` : ''}</div>`;
}
function bindTiles() {
  $$('[data-tile]').forEach(b => b.onclick = () => { S.f.kind = b.dataset.tile; S.f.review = false; go('docs'); });
  $$('[data-act=svcedit]').forEach(b => b.onclick = () => openServices());
}
const VIA = { whatsapp: T("واتساب"), scan: T("قراءة ذكية"), app: '' };
function actVerb(a) {
  if (a.action === 'join') return T("انضم للمساحة");
  if (a.entity === 'property') return T("أضاف عقار");
  if (a.entity === 'unit') return T("أضاف وحدة");
  return ({ add: T("أضاف"), edit: T("عدّل"), review: T("راجع"), delete: T("حذف") })[a.action] + ' ' + (KIND[a.kind] || T("مستند"));
}
function actHtml(a) {
  const who = a.actor && a.actor === S.user.id ? T("أنت") : (a.actor_name || (a.via === 'whatsapp' ? T("واتساب") : T("عضو")));
  const k = a.entity === 'document' ? (GLYPH[a.kind] ? a.kind : 'invoice') : a.entity === 'member' ? 'live' : 'lease';
  const open = a.entity === 'document' && a.action !== 'delete' && S.byId.has(a.ref);
  return `<${open ? `button data-doc="${a.ref}"` : 'div'} class="row act ${S.fresh.has(a.id) ? 'fresh' : ''} ${a.action === 'delete' ? 'del' : ''}">${ico(k)}
    <span class="r-main"><span class="r-desc"><strong>${esc(who)}</strong> ${esc(actVerb(a))}</span>
    <span class="r-meta">${a.title && a.action !== 'join' ? `<bdi>${esc(a.title)}</bdi> · ` : ''}${a.category_id && catName(a.category_id) ? `<span class="tag t">${esc(catName(a.category_id))}</span> ` : ''}${VIA[a.via] ? `<span class="tag ${a.via === 'whatsapp' ? 'wa' : 't'}">${VIA[a.via]}</span> ` : ''}<span>${relTime(a.at)}</span></span></span>
    ${a.amount != null ? `<span class="r-amt"><span class="a num">${fmtN(a.amount, a.currency || DEF_CUR)}</span><span class="c">${CUR_AR[a.currency] || a.currency || ''}</span></span>` : ''}</${open ? 'button' : 'div'}>`;
}
VIEWS.live = () => {
  const groups = new Map();
  for (const a of S.activity) { const k = new Date(a.at).toISOString().slice(0, 10); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
  const t = today();
  return `<div class="h-sec"><h1><span class="live-dot" aria-hidden="true"></span>${T("الحركات")}</h1></div>
  <p class="meta" style="margin-top:0">${T("كل اللي يصير في المساحة لحظة بلحظة: مين أضاف، مين عدّل، وش وصل من الواتساب.")}</p>
  ${S.activity.length ? [...groups].map(([k, as]) => `<div class="month-h"><h3>${k === t ? T("اليوم") : bD(k)}</h3><span>${as.length}</span></div>
    <div class="rows c3d feed">${as.map(actHtml).join('')}</div>`).join('') : `<div class="empty c3d"><strong>${T("ما فيه حركات بعد")}</strong>${T("أول ما تنضاف فاتورة بتظهر هنا.")}</div>`}
  ${bind(bindRows)}`;
};

/* ---------- إعدادات الخدمات ---------- */
function openServices() {
  const own = isOwner();
  const el = sheet(`<div class="flex"><h2 class="grow">${T("خدماتك")}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    <p class="meta" style="margin-top:0">${own ? T("شغّل الخدمات اللي تحتاجها. اللي تطفيها تختفي من الشاشات (المستندات تبقى محفوظة).") : T("الخدمات يغيرها مالك المساحة.")}</p>
    <div class="list-tight">${Object.entries(SERVICES).map(([k, v]) => `<label class="switch-row">${ico(v.ico)}<span class="grow"><strong>${v.name}</strong><span class="meta">${v.hint}</span></span>
      <input type="checkbox" class="switch" data-svct="${k}" ${svcOn(k) ? 'checked' : ''} ${own && S.v42 ? '' : 'disabled'}></label>`).join('')}</div>
    <div class="h-sec" style="margin-top:8px"><h2>${T("خدماتك الخاصة")}</h2></div>
    <p class="meta" style="margin-top:0">${T("أي فاتورة فيها اسم الخدمة أو كلمة من كلماتها تنضاف لها تلقائياً، حتى اللي توصل من الواتساب (اكتب اسم الخدمة مع الصورة).")}</p>
    <div class="rows c3d">${S.cats.map(c => `<div class="user-row">${ico('custom')}<div class="grow"><div><strong>${esc(c.name)}</strong></div>
      <div class="meta">${(c.keywords || []).length ? (T("كلمات:") + " ") + c.keywords.map(esc).join('، ') : T("بدون كلمات إضافية")}</div></div>
      ${can('edit') ? `<button class="btn small" data-catkw="${c.id}">${T("كلمات")}</button>` : ''}${own ? `<button class="btn small danger" data-catdel="${c.id}">${T("حذف")}</button>` : ''}</div>`).join('') || `<div class="empty small">${T("ما أضفت خدمة خاصة بعد.")}</div>`}</div>
    ${can('edit') && S.v42 ? `<div class="addcat"><input class="input" id="catn2" maxlength="40" placeholder="${T("اسم خدمة جديدة، مثل: سيارات")}"><button class="btn primary" data-act="catadd2">${I.plus}${T("إضافة")}</button></div>
    <div class="filters-row wrap">${CAT_IDEAS.filter(x => !S.cats.some(c => c.name === x)).map(x => `<button class="chip ghost" data-idea2="${esc(x)}">+ ${esc(x)}</button>`).join('')}</div>` : ''}
    ${S.v42 ? '' : `<div class="banner warn">${T("هذي الميزة تحتاج تحديث قاعدة البيانات (نسخة 4.2).")}</div>`}
    <p class="err" id="sverr2"></p>`);
  el.querySelector('[data-x]').onclick = closeSheet;
  $$('[data-svct]', el).forEach(c => c.onchange = async () => {
    const on = $$('[data-svct]', el).filter(x => x.checked).map(x => x.dataset.svct);
    const { data, error } = await sb.rpc('set_services', { p_ws: S.ws.id, p_services: on });
    if (error) { c.checked = !c.checked; return toast(errMsg(error)); }
    S.ws.services = data; const w = S.wss.find(x => x.id === S.ws.id); if (w) w.services = data;
    toast(T("تم ✓")); render(true);
  });
  const addCat = async name => {
    name = (name || '').trim().slice(0, 40); if (!name) return;
    const { data, error } = await sb.from('categories').insert({ workspace_id: S.ws.id, name }).select('id,name,icon,keywords,created_at').single();
    if (error) { $('#sverr2').textContent = error.code === '23505' ? T("هذي الخدمة موجودة") : errMsg(error); return; }
    S.cats.push(data); toast(`${T("انضافت")} «${name}» ✓`); render(true); openServices();
  };
  const a2 = $('[data-act=catadd2]', el);
  if (a2) { a2.onclick = () => addCat($('#catn2').value); $('#catn2').onkeydown = e => { if (e.key === 'Enter') addCat(e.target.value); }; }
  $$('[data-idea2]', el).forEach(b => b.onclick = () => addCat(b.dataset.idea2));
  $$('[data-catdel]', el).forEach(b => b.onclick = async () => {
    const c = S.cats.find(x => x.id === b.dataset.catdel);
    if (!confirm(`${T("حذف خدمة")} «${c.name}»${T("؟ المستندات تبقى، بس ترجع لخدمتها الأصلية.")}`)) return;
    const { error } = await sb.from('categories').delete().eq('id', c.id);
    if (error) return toast(errMsg(error));
    S.cats = S.cats.filter(x => x.id !== c.id); S.docs.forEach(d => { if (d.category_id === c.id) d.category_id = null; });
    render(true); openServices();
  });
  $$('[data-catkw]', el).forEach(b => b.onclick = async () => {
    const c = S.cats.find(x => x.id === b.dataset.catkw);
    const v = prompt(`${T("كلمات")} «${c.name}» (${T("افصل بينها بفاصلة). أي فاتورة فيها وحدة منها تنضاف للخدمة تلقائياً")}:`, (c.keywords || []).join('، '));
    if (v == null) return;
    const kw = v.split(/[,،\n]/).map(x => x.trim()).filter(Boolean).slice(0, 20);
    const { error } = await sb.from('categories').update({ keywords: kw }).eq('id', c.id);
    if (error) return toast(errMsg(error));
    c.keywords = kw; openServices();
  });
}

/* ---------- المستندات ---------- */
VIEWS.docs = () => {
  const f = S.f;
  const q = toLatin(f.q).trim().toLowerCase();
  const tile = svcTiles().find(t => t.key === f.kind);
  let list = S.docs.filter(d => (f.kind === 'all' || (tile ? tile.test(d) : f.kind === 'warr' ? !!d.warranty_until : d.kind === f.kind)) && (!f.review || d.needs_review) && (!f.unit || d.unit_id === f.unit));
  if (q) list = list.filter(d => [d.description, d.party, d.doc_no, d.account_no, d.contract_no, d.tenant, d.landlord, d.property_text, d.note, unitName(d.unit_id)]
    .some(x => x && toLatin(x).toLowerCase().includes(q)));
  if (f.kind === 'warr') list.sort((a, b) => String(a.warranty_until).localeCompare(String(b.warranty_until)));
  else list.sort((a, b) => docDay(b).localeCompare(docDay(a)) || String(b.created_at).localeCompare(String(a.created_at)));
  const shown = list.slice(0, 300);
  const groups = new Map();
  for (const d of shown) { const k = docDay(d).slice(0, 7) || T("بدون تاريخ"); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  const kinds = ['all', ...['invoice', 'electricity', 'water', 'receipt', 'lease', 'lease_cancel'].filter(k => svcOn(KIND_SVC[k]) || S.docs.some(d => d.kind === k))];
  if (svcOn('warranties') || S.docs.some(d => d.warranty_until)) kinds.push('warr');
  return `
  <div class="h-sec"><h1>${T("المستندات")}</h1>${can('upload') ? `<button class="btn small" data-act="manual">${I.plus}${T("إدخال يدوي")}</button>` : ''}</div>
  <div class="searchbar"><input class="input" type="search" id="q" placeholder="${T("ابحث: رقم، اسم، حساب، مستأجر…")}" value="${esc(f.q)}"></div>
  <div class="filters-row">
    ${kinds.map(k => `<button class="chip" data-kind="${k}" aria-pressed="${f.kind === k}">${k === 'all' ? T("الكل") : k === 'warr' ? T("الضمانات") : KIND[k]}</button>`).join('')}
    ${S.cats.map(c => `<button class="chip cat" data-kind="cat:${c.id}" aria-pressed="${f.kind === 'cat:' + c.id}">${esc(c.name)}</button>`).join('')}
    ${f.kind.startsWith('svc:') && tile ? `<button class="chip" data-kind="${f.kind}" aria-pressed="true">${esc(tile.name)}</button>` : ''}
    <button class="chip warn" data-act="review" aria-pressed="${f.review}">${T("تحتاج مراجعة")}</button>
    ${f.unit ? `<button class="chip" data-act="unitx" aria-pressed="true">${esc(unitName(f.unit))} ✕</button>` : ''}
  </div>
  <p class="meta">${list.length} ${T("مستند")}${list.length > shown.length ? ` (${T("يظهر أول")} ${shown.length}${T("، استخدم البحث)")}` : ''}</p>
  ${shown.length ? [...groups].map(([k, ds]) => `<div class="month-h"><h3>${/^\d{4}-\d{2}$/.test(k) ? monthName(k + '-01') : k}</h3><span>${ds.length}</span></div>
    <div class="rows c3d">${ds.map(rowHtml).join('')}</div>`).join('') : `<div class="empty c3d"><strong>${T("ما فيه نتائج")}</strong>${T("جرّب تغيّر البحث أو الفلتر.")}</div>`}
  ${bind(() => {
    bindRows();
    const qi = $('#q'); let t;
    qi.oninput = () => { clearTimeout(t); t = setTimeout(() => { S.f.q = qi.value; const pos = qi.selectionStart; render(true); const n = $('#q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250); }; // 5.3.6: لو المستخدم انتقل لشاشة ثانية خلال ربع ثانية، ما فيه خانة بحث
    $$('[data-kind]').forEach(b => b.onclick = () => { S.f.kind = b.dataset.kind; render(true); });
    $('[data-act=review]').onclick = () => { S.f.review = !S.f.review; render(true); };
    const ux = $('[data-act=unitx]'); if (ux) ux.onclick = () => { S.f.unit = ''; render(true); };
    const m = $('[data-act=manual]'); if (m) m.onclick = () => editDoc(null);
  })}`;
};

/* ---------- نافذة المستند ---------- */
const FD = {
  doc_no: [T("رقم المستند"), 'text'], doc_date: [T("التاريخ"), 'date'], bill_month: [T("الشهر"), 'month'], description: [T("الوصف"), 'text', 1],
  party: [T("الجهة / البائع"), 'text'], amount: [T("المبلغ"), 'num'], currency: [T("العملة"), 'cur'], vat_amount: [T("ضريبة القيمة المضافة"), 'num'],
  vat_no: [T("الرقم الضريبي"), 'text'], account_no: [T("رقم الحساب"), 'text'], total_payable: [T("إجمالي المستحق بالفاتورة"), 'num'],
  service: [T("السند لـ"), 'svc'], paid_amount: [T("المبلغ المدفوع"), 'num'], ref_no: [T("رقم الفاتورة المدفوعة"), 'text'],
  contract_no: [T("رقم العقد"), 'text'], landlord: [T("المؤجر"), 'text'], tenant: [T("المستأجر"), 'text'], property_text: [T("العقار (كما في المستند)"), 'text', 1],
  start_date: [T("بداية العقد"), 'date'], end_date: [T("نهاية العقد"), 'date'], monthly_rent: [T("الإيجار الشهري"), 'num'], cancel_date: [T("تاريخ الإلغاء"), 'date'],
  warranty_until: [T("الضمان ساري حتى"), 'date'], lease_role: [T("أنا في هذا العقد"), 'role'],
  net_amount: [T("المبلغ قبل الضريبة"), 'num'], balance_due: [T("المتبقي"), 'num'], due_date: [T("تاريخ الاستحقاق"), 'date'],
  doc_subtype: [T("نوع الفاتورة"), 'sub'], inv_paid: [T("المدفوع مقدماً"), 'num'],
  rounding_amount: [T("التقريب"), 'num'], prepaid_ref: [T("مرجع الدفعة المقدمة"), 'text']
};
const KF = {
  invoice: ['party', 'doc_no', 'doc_date', 'doc_subtype', 'net_amount', 'vat_amount', 'amount', 'currency', 'vat_no', 'inv_paid', 'prepaid_ref', 'rounding_amount', 'balance_due', 'due_date', 'warranty_until', 'description'],
  electricity: ['account_no', 'bill_month', 'doc_no', 'amount', 'total_payable', 'currency', 'party', 'property_text'],
  water: ['account_no', 'bill_month', 'doc_no', 'amount', 'total_payable', 'currency', 'party', 'property_text'],
  receipt: ['service', 'doc_no', 'doc_date', 'paid_amount', 'currency', 'ref_no', 'account_no', 'tenant', 'contract_no', 'bill_month', 'description'],
  lease: ['contract_no', 'tenant', 'landlord', 'property_text', 'start_date', 'end_date', 'monthly_rent', 'currency', 'account_no', 'lease_role'],
  lease_cancel: ['contract_no', 'tenant', 'landlord', 'cancel_date', 'start_date', 'end_date', 'monthly_rent', 'currency'],
  warranty: ['party', 'description', 'doc_date', 'warranty_until'], other: ['description', 'doc_date', 'amount', 'currency', 'party']
};
const MAXLEN = { doc_no: 60, description: 200, party: 120, vat_no: 30, account_no: 40, consumer_no: 40, ref_no: 60, contract_no: 40, landlord: 120, tenant: 120, property_text: 160, prepaid_ref: 60 };
const NUMS = new Set(['amount', 'vat_amount', 'total_payable', 'paid_amount', 'monthly_rent', 'net_amount', 'balance_due', 'inv_paid', 'rounding_amount']);
const SUBTYPE = { invoice: T("فاتورة"), credit_note: T("إشعار دائن (مرتجع)"), debit_note: T("إشعار مدين"), receipt: T("إيصال دفع") };

function unitOptions(sel) {
  return `<option value="">— ${T("بدون")} —</option>` + S.props.map(p => {
    const us = S.units.filter(u => u.property_id === p.id);
    return us.length ? `<optgroup label="${esc(p.name)}">${us.map(u => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
}
function fieldHtml(k, d, ro) {
  if (!S.v53 && (V53_COLS.includes(k) || k === 'inv_paid')) return '';
  const [l, t, full] = FD[k]; const v = k === 'inv_paid' ? d.paid_amount : d[k];
  const dis = ro ? 'disabled' : '';
  let input;
  if (t === 'cur') input = `<select name="${k}" ${dis}>${Object.keys(CUR_AR).map(c => `<option ${c === (v || DEF_CUR) ? 'selected' : ''}>${c}</option>`).join('')}</select>`
    + (S.v53 && !curOk(d) ? `<label class="check warnbox"><input type="checkbox" name="currency_confirmed" ${dis}> ${T("العملة مو مكتوبة في المستند. تأكد منها وعلّم هنا، وبعدها يدخل المجاميع")}</label>` : '');
  else if (t === 'svc') input = `<select name="${k}" ${dis}><option value="">—</option>${[['electricity', T("كهرباء")], ['water', T("ماء")], ['rent', T("إيجار")], ['other', T("أخرى")]].map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${b}</option>`).join('')}</select>`;
  else if (t === 'sub') input = `<select name="${k}" ${dis}>${Object.entries(SUBTYPE).map(([a, b]) => `<option value="${a}" ${a === (v || 'invoice') ? 'selected' : ''}>${b}</option>`).join('')}</select>`;
  else if (t === 'role') input = `<select name="${k}" ${dis}><option value="">${T("تلقائي")}</option><option value="landlord" ${v === 'landlord' ? 'selected' : ''}>${T("المؤجر (الإيجار دخل لي)")}</option><option value="tenant" ${v === 'tenant' ? 'selected' : ''}>${T("المستأجر (الإيجار مصروف علي)")}</option></select>`;
  else if (t === 'month') input = `<input name="${k}" type="month" value="${esc(v ? v.slice(0, 7) : '')}" ${dis}>`;
  else if (t === 'date') input = `<input name="${k}" type="date" value="${esc(v || '')}" ${dis}>`;
  else if (t === 'num') input = `<input name="${k}" inputmode="decimal" dir="ltr" value="${v == null ? '' : esc(v)}" ${dis}>`;
  else input = `<input name="${k}" value="${esc(v || '')}" ${['doc_no', 'account_no', 'contract_no', 'ref_no', 'vat_no'].includes(k) ? 'dir="ltr"' : ''} ${dis}>`;
  return `<div class="field ${full ? 'full' : ''}"><label>${l}</label>${input}</div>`;
}

async function openDoc(id) {
  const d = S.byId.get(id);
  if (!d) { toast(T("المستند غير موجود (يمكن انحذف)")); return; }
  editDoc(d);
}

function editDoc(d0, draft) {
  const isNew = !d0;
  const d = Object.assign({ kind: 'invoice', currency: mainCurrency(), direction: 'out', review_reasons: [] }, d0 || {}, draft || {});
  // الموظف اللي صلاحيته رفع فقط يعدّل اللي رفعه هو
  const ro = isNew ? !can('upload') : !(can('edit') || (can('upload') && d0.created_by === S.user.id));
  const kf = KF[d.kind] || KF.other;
  const reasons = (d0 && d0.review_reasons) || [];
  const linked = d0 && d0.linked_id ? S.byId.get(d0.linked_id) : null;
  const children = d0 ? S.docs.filter(x => x.linked_id === d0.id) : [];
  const el = sheet(`
    <div class="flex"><h2 class="grow">${isNew ? T("مستند جديد") : esc(d.description || KIND[d.kind])}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    ${d0 && d0.image_path ? `<div class="photo" id="ph">${T("جاري تحميل الصورة…")}</div>` : ''}
    ${d0 && d0.needs_review ? `<div class="banner warn">${T("يحتاج مراجعة")}: ${esc([...reasons, d0.link_issue].filter(Boolean).join(' · '))}</div>` : ''}
    ${d0 && d0.link_note ? `<div class="note">${esc(d0.link_note)}</div>` : ''}
    ${d0 && d0.note ? `<div class="note">${esc(d0.note)}</div>` : ''}
    ${linked ? `<button class="btn small" data-open="${linked.id}">${T("مربوط بـ")}: ${esc(linked.description || KIND[linked.kind])}</button>` : ''}
    ${payRoleBox(d0, linked, ro)}
    ${children.length ? `<div class="list-tight"><p class="meta">${T("مستندات مربوطة بهذا")}:</p>${children.map(c => `<button class="btn small" data-open="${c.id}">${esc(c.description || KIND[c.kind])} · ${fmtN(docAmount(c), c.currency)}</button>`).join('')}</div>` : ''}
    <form id="df" class="fields">
      <div class="field"><label>${T("النوع")}</label><select name="kind" ${ro ? 'disabled' : ''}>${Object.keys(KIND).map(k => `<option value="${k}" ${k === d.kind ? 'selected' : ''}>${KIND[k]}</option>`).join('')}</select></div>
      ${svcOn('rentals') || d.unit_id ? `<div class="field"><label>${T("الوحدة")}</label><select name="unit_id" ${ro ? 'disabled' : ''}>${unitOptions(d.unit_id)}</select></div>` : ''}
      ${S.cats.length ? `<div class="field"><label>${T("الخدمة")}</label><select name="category_id" ${ro ? 'disabled' : ''}><option value="">${esc((SERVICES[KIND_SVC[d.kind]] || {}).name || T("تلقائي"))}</option>${S.cats.map(c => `<option value="${c.id}" ${c.id === d.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>` : ''}
      ${kf.map(k => fieldHtml(k, d, ro)).join('')}
      <div class="field"><label>${T("يُحسب كـ")}</label><select name="direction" ${ro ? 'disabled' : ''}>${Object.keys(DIR).map(k => `<option value="${k}" ${k === d.direction ? 'selected' : ''}>${DIR[k]}</option>`).join('')}</select></div>
      <div class="field full"><label>${T("ملاحظتك")}</label><textarea name="note" maxlength="500" ${ro ? 'disabled' : ''}>${esc(isNew ? '' : (d.note || ''))}</textarea></div>
      ${!ro && d0 && d0.needs_review ? `<label class="check full"><input type="checkbox" name="reviewed"> ${T("راجعت البيانات وهي صحيحة")}</label>` : ''}
    </form>
    ${!ro ? `<div class="actions-row"><button class="btn primary" data-save>${isNew ? T("حفظ") : T("حفظ التعديل")}</button>
      ${d0 && can('delete') ? `<button class="btn danger" data-del>${T("حذف")}</button>` : ''}</div>` : ''}
    <p class="err" id="derr"></p>
    ${d0 ? `<p class="meta">${T("المصدر")}: ${{ ai: T("قراءة ذكية"), qr: T("رمز QR"), xml: T("ملف فاتورة إلكترونية XML"), manual: T("إدخال يدوي"), import: T("استيراد") }[d0.source] || ''} · ${T("أُضيف")} ${fmtD((d0.created_at || '').slice(0, 10))}</p>` : ''}`);
  el.querySelector('[data-x]').onclick = closeSheet;
  $$('[data-open]', el).forEach(b => b.onclick = () => openDoc(b.dataset.open));
  $$('[data-payrole]', el).forEach(b => b.onclick = () => setPayRole(d0, b.dataset.payrole, b));
  if (d0 && d0.image_path) loadPhoto(d0.image_path, $('#ph', el));
  const form = $('#df', el);
  // 5.3.5: نفس حدود الطول في قاعدة البيانات (قبل: النص الطويل يرجّع خطأ تقني بالإنجليزي من الخادم)
  for (const [k, n] of Object.entries(MAXLEN)) if (form[k] && form[k].maxLength < 0) form[k].maxLength = n;
  form.kind.onchange = () => { const cur = readForm(form, d); delete cur.__bad; cur.kind = form.kind.value; editDoc(d0, cur); };
  const sv = el.querySelector('[data-save]');
  if (sv) sv.onclick = () => saveDoc(d0, readForm(form, d), sv);
  const del = el.querySelector('[data-del]');
  if (del) del.onclick = () => deleteDoc(d0);
}
// سند مربوط بفاتورة فيها «مدفوع مقدماً» (مكتوب، أو مستنتج من المستحق المكتوب): المستخدم يحدد إذا هو نفس الدفعة أو دفعة مستقلة (ما نحكم من التاريخ)
function payRoleBox(d0, inv, ro) {
  if (!S.v53 || !d0 || d0.kind !== 'receipt' || !inv || inv.kind !== 'invoice') return '';
  const w = writtenPaid(inv); if (!(w.v > EPS(inv.currency))) return '';
  const pref = normRef(inv.prepaid_ref), refHit = !!pref && normRef(d0.doc_no) === pref;
  const auto = !d0.pay_role && refHit;
  const cur = d0.pay_role || (auto ? 'prepaid' : '');
  const role = receiptRole(d0, inv);
  const lbl = { prepaid: T("نفس المدفوع مقدماً (ما ينجمع)"), extra: T("دفعة مستقلة (تنجمع)"), extra_ref: T("دفعة مستقلة (قرار مؤكد رغم إن الرقم نفس المرجع)") };
  const conflict = role === 'role_ref' ? ' · ' + T("رقم السند نفس مرجع الدفعة المقدمة، فاختيار «مستقلة» يحتاج تأكيد") : '';
  const more = (role === 'same' && w.v != null && +d0.paid_amount - w.v > EPS(inv.currency)) ? ' · ' + T("مبلغ السند أكبر من المدفوع المكتوب، الفرق") + ' ' + fmtN(+d0.paid_amount - w.v, inv.currency) + ' ' + T("غير مؤكد") : '';
  return `<div class="banner ${cur && !conflict ? '' : 'warn'}" data-payrolebox="${cur}" data-payconflict="${role === 'role_ref' ? 'role_ref' : more ? 'same_more' : ''}">${w.src === 'balance' ? T("الفاتورة فيها مستحق مكتوب، يعني المدفوع قبل") : T("الفاتورة فيها مدفوع مقدماً")} ${fmtN(w.v, inv.currency)}. ${cur ? T("هذا السند") + ': ' + lbl[cur] + (auto ? ' · ' + T("رقمه نفس مرجع الدفعة") : '') : T("هذا السند هو نفس الدفعة أو دفعة ثانية؟ لين تحدد، ما ينحسب مدفوع مثبت.")}${conflict}${more}
    ${ro ? '' : `<div class="flex" style="margin-top:6px"><button class="btn small" data-payrole="prepaid">${lbl.prepaid}</button><button class="btn small" data-payrole="${refHit ? 'extra_ref' : 'extra'}">${lbl.extra}</button></div>`}</div>`;
}
async function setPayRole(d0, role, btn) {
  // دفعة مستقلة ورقمها نفس مرجع الدفعة المقدمة: قرار صريح بتأكيد، وينحفظ كقرار مختلف (extra_ref) عشان يبين إنه مقصود
  if (role === 'extra_ref' && !confirm(T("رقم هذا السند نفس مرجع الدفعة المقدمة في الفاتورة. متأكد إنه دفعة ثانية مستقلة وتنجمع فوق المدفوع؟"))) return;
  btn.disabled = true;
  const { data, error } = await sb.from('documents').update({ pay_role: role }).eq('id', d0.id).select(docCols()).single();
  btn.disabled = false;
  if (error) { toast(errMsg(error)); return; }
  upsertLocal(data); closeSheet(); toast(T("تم الحفظ ✓")); render();
}
function readForm(form, base) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    let v = el.type === 'checkbox' ? el.checked : el.value.trim();
    if (el.type === 'checkbox') { o[el.name] = v; continue; }
    if (NUMS.has(el.name)) {
      v = toLatin(v).replace(/[,٬\s]/g, '').replace('٫', '.');
      // 5.3.5: رقم غلط (مثل abc) ما ينحفظ بصمت كفراغ: نعلّم الحقل ونرفض الحفظ برسالة
      if (v !== '' && !isFinite(+v)) { (o.__bad || (o.__bad = [])).push(el); v = base[el.name] ?? null; } else v = v === '' ? null : +v;
    }
    else if (el.type === 'month') v = v ? v + '-01' : null;
    else if (v === '') v = null;
    o[el.name] = v;
  }
  // المدفوع مقدماً في الفاتورة ينحفظ في عمود المبلغ المدفوع
  if ('inv_paid' in o) { o.paid_amount = o.inv_paid; delete o.inv_paid; }
  return o;
}
const UPD = ['kind', 'direction', 'doc_no', 'doc_date', 'bill_month', 'description', 'party', 'amount', 'currency', 'vat_amount', 'vat_no', 'account_no',
  'total_payable', 'ref_no', 'service', 'paid_amount', 'contract_no', 'landlord', 'tenant', 'property_text', 'start_date', 'end_date', 'monthly_rent',
  'cancel_date', 'lease_role', 'warranty_until', 'unit_id', 'note', 'category_id', ...V53_COLS];
async function saveDoc(d0, v, btn) {
  const er = $('#derr'); er.textContent = '';
  if (v.__bad) {
    const lab = v.__bad.map(e => { const l = e.closest('.field') && e.closest('.field').querySelector('label'); return l ? l.textContent.trim() : e.name; });
    er.textContent = T("رقم غير صحيح في") + ': ' + lab.join('، '); v.__bad[0].focus(); return;
  }
  const row = {};
  for (const k of UPD) if (k in v && (k !== 'category_id' || S.v42)) row[k] = v[k];
  if (!row.currency) row.currency = DEF_CUR;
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
  dropV53(row);
  btn.disabled = true;
  const q = d0 ? sb.from('documents').update(row).eq('id', d0.id).select(docCols()).single()
               : sb.from('documents').insert(row).select(docCols()).single();
  const { data, error } = await q;
  btn.disabled = false;
  if (error) { er.textContent = error.code === 'PT409' ? '⚠️ ' + error.message : errMsg(error); return; }
  upsertLocal(data);
  closeSheet(); toast(T("تم الحفظ ✓"));
  reload();
}
function upsertLocal(d) {
  const i = S.docs.findIndex(x => x.id === d.id);
  if (i >= 0) S.docs[i] = d; else S.docs.unshift(d);
  S.byId.set(d.id, d);
  render(true);
}
async function deleteDoc(d) {
  if (!confirm(T("متأكد تبي تحذف هذا المستند؟ ما يمكن التراجع."))) return;
  const { error } = await sb.from('documents').delete().eq('id', d.id);
  if (error) { toast(errMsg(error)); return; }
  if (d.image_path) sb.storage.from('docs').remove([d.image_path]).catch(() => {});
  S.docs = S.docs.filter(x => x.id !== d.id); S.byId.delete(d.id);
  closeSheet(); toast(T("انحذف")); render(true); reload();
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
    if (/\.xml$/i.test(path)) box.innerHTML = `<a class="btn small" href="${esc(url.u)}" target="_blank" rel="noopener" download>${T("نزّل ملف الفاتورة الإلكترونية")} XML</a>`;
    else if (/\.pdf$/i.test(path)) box.innerHTML = `<a class="btn small" href="${esc(url.u)}" target="_blank" rel="noopener">${T("افتح ملف")} PDF</a>`;
    else { box.innerHTML = `<img alt="${T("صورة المستند")}" src="${esc(url.u)}">`; box.querySelector('img').onclick = () => box.classList.toggle('zoom'); }
  } catch (e) { box.textContent = T("تعذر تحميل الصورة"); }
}

/* ---------- الرفع ---------- */
VIEWS.upload = () => {
  if (!can('upload')) return `<div class="empty c3d"><strong>${T("ما عندك صلاحية الرفع")}</strong>${T("اطلب من مالك المساحة يعطيك صلاحية «يرفع مستندات».")}</div>`;
  const lim = PLAN[effPlan(S.ws)] || PLAN.free;
  const c = { ok: 0, dup: 0, bad: 0, rev: 0, wait: 0 };
  const Q = myQ();
  for (const q of Q) { if (q.st === 'ok') { c.ok++; if (q.rev) c.rev++; } else if (q.st === 'dup') c.dup++; else if (q.st === 'bad') c.bad++; else c.wait++; }
  return `
  <h1>${T("رفع المستندات")}</h1>
  ${S.qzN ? `<div class="banner warn" data-qz="${S.qzN}">${S.qzN} ${T("ملف معلق من نسخة قديمة على هالجهاز وما نعرف صاحبه، فما بيظهر ولا بينرفع لأي حساب. إذا الملف لك، اختره من جديد (نفس الصورة أو الملف) ونكمّل رفعه بنفس هويته بدون تكرار.")}
    <div class="flex" style="margin-top:6px"><button class="btn small" data-act="qzdel">${T("احذفها من الجهاز")}</button></div></div>` : ''}
  ${S.cats.length ? `<div class="panel c3d list-tight"><strong>${T("تحت أي خدمة؟")}</strong><div class="filters-row wrap">
    <button class="chip" data-upcat="" aria-pressed="${!S.upCat}">${T("تلقائي حسب النوع")}</button>
    ${S.cats.map(c => `<button class="chip cat" data-upcat="${c.id}" aria-pressed="${S.upCat === c.id}">${esc(c.name)}</button>`).join('')}</div></div>` : ''}
  <label class="drop c3d">${ico('invoice', 'lg')}<strong>${T("اختر صور أو ملفات")} PDF / XML</strong>
    <span class="muted">${T("تقدر تختار عشرات الملفات مرة وحدة. المكرر يترفض تلقائياً مع ذكر السبب.")}</span>
    <input type="file" accept="image/*,application/pdf,.xml,text/xml,application/xml" multiple data-up></label>
  <label class="btn primary">${I.cam}<span>${T("صوّر الحين")}</span><input type="file" accept="image/*" capture="environment" data-up style="position:absolute;inset:0;opacity:0"></label>
  <div class="panel c3d usage"><div class="flex"><span class="grow">${T("القراءات الذكية هذا الشهر")}</span><bdi class="num">${S.usage} / ${lim[1]}</bdi></div>
    <div class="progress"><i style="width:${Math.min(100, S.usage / lim[1] * 100)}%"></i></div>
    <p class="meta">${T("الفواتير الإلكترونية اللي فيها رمز QR، وملفات الفاتورة الإلكترونية XML، تنقرأ بدون ما تنحسب من رصيدك، والملف الأصلي ينحفظ جنب المستند.")}</p></div>
  ${Q.length ? `<div class="q-sum">
      ${c.ok ? `<span class="chip ok">${c.ok} ${T("انحفظ")}</span>` : ''}${c.rev ? `<span class="chip warn">${c.rev} ${T("يحتاج مراجعة")}</span>` : ''}
      ${c.dup ? `<span class="chip dup">${c.dup} ${T("مكرر")}</span>` : ''}${c.bad ? `<span class="chip bad">${c.bad} ${T("تعذر")}</span>` : ''}${c.wait ? `<span class="chip">${c.wait} ${T("بالانتظار")}</span>` : ''}
      ${!S.qRunning ? `<button class="chip" data-act="qclear">${T("مسح القائمة")}</button>` : ''}</div>
    <div class="rows c3d">${Q.map(qHtml).join('')}</div>` : ''}
  ${bind(bindUpInputs)}${bind(bindQueue)}${bind(() => $$('[data-upcat]').forEach(b => b.onclick = () => { S.upCat = b.dataset.upcat; render(true); }))}`;
};
function qHtml(q) {
  return `<div class="q-item ${q.st}" data-q="${q.id}">
    ${q.thumb ? `<img src="${q.thumb}" alt="">` : `<img alt="">`}
    <div class="q-txt"><div class="q-name">${esc(q.title || q.name)}</div><div class="q-msg">${esc(q.msg)}</div>
    ${q.st === 'dup' && q.dupId ? `<div class="dupcard">${esc(q.dupMsg)} <button class="btn ghost small" data-open="${q.dupId}">${T("افتح الموجود")}</button></div>` : ''}</div>
    ${q.st === 'ok' && q.docId ? `<button class="btn small" data-open="${q.docId}">${q.rev ? T("راجع") : T("افتح")}</button>` : ''}
    ${q.st === 'bad' && q.retry ? `<button class="btn small" data-retry="${q.id}">${T("إعادة")}</button>` : ''}
  </div>`;
}
function bindQueue() {
  $$('[data-open]').forEach(b => b.onclick = () => openDoc(b.dataset.open));
  $$('[data-retry]').forEach(b => b.onclick = () => { const q = myQ().find(x => x.id === b.dataset.retry); if (q) { q.st = 'wait'; q.msg = T("بالانتظار"); q.tries = 0; q.nextAt = 0; runQueue(); render(true); } });
  const cl = $('[data-act=qclear]'); if (cl) cl.onclick = () => { const mine = myQ(); mine.forEach(q => {
    if (q.thumb) URL.revokeObjectURL(q.thumb); QDB.del('items', q.id);
    // ملف ما كمل: لو أصله انرفع بدون سجل، نشيله (بعد التأكد إن ما فيه سجل يستخدمه)
    if (q.st !== 'ok' && q.st !== 'dup' && q.docId && q.ws) for (const ext of ['jpg', 'png', 'webp', 'pdf', 'xml']) cleanupOrphan(q.docId, `${q.ws}/${q.docId}.${ext}`);
  }); S.queue = S.queue.filter(q => !mine.includes(q)); render(true); };
  const qz = $('[data-act=qzdel]'); if (qz) qz.onclick = async () => {
    if (!confirm(T("نحذف الملفات المعلقة من النسخة القديمة من هالجهاز؟ ما انرفعت لأي مساحة."))) return;
    // 5.3.5: بس ملفات الحجر اللي تخص هالمساحة (أو ما نعرف مساحتها)، مو كل الجهاز
    // 5.3.6: بس ملفات الحجر المسجلة لهالمساحة نفسها؛ الملفات اللي ما نعرف مساحتها ما تنحذف جماعياً من أي مساحة
    for (const it of (await QDB.all('quarantine')) || []) if (S.ws && it.ws === S.ws.id) await QDB.del('quarantine', it.id);
    S.qzN = qzCount(qzScope((await QDB.all('quarantine')) || [])); render(true);
  };
}
function bindUpInputs() {
  $$('input[data-up]').forEach(inp => inp.onchange = () => {
    const files = Array.from(inp.files || []); inp.value = '';
    if (!files.length) return;
    const ctx0 = opCtx();
    (async () => {
    // ملف من النسخة القديمة في الحجر: إذا المستخدم اختار نفس الأصل (نفس البصمة) ناخذ هويته عشان ما يتكرر السجل
    // 5.3.5: الحجر بس من نفس المساحة (ما ننقل docId بين المساحات)
    const qz = qzScope((await QDB.all('quarantine')) || []).filter(z => !z.reselected);
    if (!opAlive(ctx0)) return;
    for (const f of files) {
      let docId = crypto.randomUUID(), adopted = null;
      if (qz.length) { let h = null; try { h = await sha256(await f.arrayBuffer()); } catch (e) {} adopted = h && qz.find(z => z.hash === h); }
      if (!opAlive(ctx0)) return;
      // 5.3.6: نفس البصمة تثبت إن الملف عندك، مو إنك صاحب الهوية القديمة. الهوية تنتقل بس إذا الخادم يثبت إنك رفعت أصلها
      //   في هالمساحة؛ غير كذا = رفع جديد بمعرّف جديد، ونسخة الحجر تبقى محفوظة (معلّمة إنها انختارت من جديد)
      let proven = false;
      if (adopted && adopted.docId && adopted.ws === S.ws.id && navigator.onLine) {
        try { const { data, error } = await sb.rpc('quarantine_owner_ok', { p_ws: S.ws.id, p_doc: adopted.docId }); proven = !error && data === true; } catch (e) { proven = false; }
        if (!opAlive(ctx0)) return;
      }
      if (adopted && proven) docId = adopted.docId;
      const q = { id: crypto.randomUUID(), docId, ws: S.ws.id, uid: S.user.id, cat: S.upCat || null, file: f, name: f.name || T("صورة"), st: 'wait', msg: navigator.onLine ? T("بالانتظار") : T("بانتظار الإنترنت — بينرفع تلقائياً"), tries: 0, thumb: f.type.startsWith('image/') ? URL.createObjectURL(f) : null };
      S.queue.push(q);
      // 5.3.5: الحفظ على الجهاز لازم ينجح قبل ما نحذف نسخة الحجر. لو فشل (التخزين ممتلي) الملف ينرفع من الذاكرة بس، والحجر يبقى
      let saved = false;
      try { await QDB.strict.put('items', { id: q.id, docId: q.docId, ws: q.ws, uid: q.uid, cat: q.cat, name: q.name, type: f.type, blob: f, added: Date.now(), from: adopted ? (proven ? 'quarantine' : 'quarantine-new') : undefined }); saved = !!(await QDB.strict.get('items', q.id)); }
      catch (e) { saved = false; }
      if (!saved) { q.unsaved = true; toast(T("ما قدرنا نحفظ نسخة من الملف على الجهاز (التخزين ممتلي؟). خلّ التطبيق مفتوح لين يخلص الرفع"), 6000); }
      if (adopted && saved && proven) { try { await QDB.strict.del('quarantine', adopted.id); qz.splice(qz.indexOf(adopted), 1); S.qzN = qzCount(qz); } catch (e) {} }
      else if (adopted && saved) { try { await QDB.strict.put('quarantine', Object.assign({}, adopted, { reselected: Date.now() })); adopted.reselected = Date.now(); qz.splice(qz.indexOf(adopted), 1); S.qzN = qzCount(qz); } catch (e) {} }
      if (!opAlive(ctx0)) return;
    }
    if (!opAlive(ctx0)) return;
    if (S.view !== 'upload') go('upload'); else render(true);
    runQueue();
    })();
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
  const ctx0 = opCtx();
  await migrateQueue();
  const items = (await QDB.all('items')) || [];
  const qz = (await QDB.all('quarantine')) || [];
  const uid = S.user && S.user.id;
  if (!uid || !S.ws || S.ws.id !== ws || !opAlive(ctx0)) return;
  const done = qDone.get();
  // الحجر: نعرض العدد بس (بدون أسماء أو صور)، ما يرجع لأي مستخدم تلقائياً
  S.qzN = qzCount(qzScope(qz));
  let n = 0;
  for (const it of items) {
    // كل ملف معلق لصاحبه بس، وفي مساحته بس
    if (it.ws !== ws || it.uid !== uid || S.queue.some(q => q.id === it.id)) continue;
    if (done.has(it.id)) { QDB.del('items', it.id); continue; } // خلص رفعه وحذفه ما وصل
    if (!it.blob) continue;
    const file = new File([it.blob], it.name || 'file', { type: it.type || it.blob.type });
    S.queue.push({ id: it.id, docId: it.docId, ws, uid, cat: it.cat || null, file, name: it.name, st: 'wait', msg: T("بالانتظار"), tries: 0, thumb: (it.type || '').startsWith('image/') ? URL.createObjectURL(file) : null });
    n++;
  }
  if (S.view === 'upload') render(true);
  if (n) { toast(`${T("نكمل رفع")} ${n} ${T("ملف ما خلص من قبل")}`); runQueue(); }
}
// كل عملية مربوطة بالمستخدم والمساحة ورقم الجلسة: لو تغير أي شي (خروج، مستخدم ثاني، مساحة ثانية) نوقف وما نكتب شي
const opCtx = () => ({ ep: S.epoch, uid: S.user && S.user.id, ws: S.ws && S.ws.id });
const opAlive = c => c.ep === S.epoch && !!S.user && S.user.id === c.uid && !!S.ws && S.ws.id === c.ws;
const staleErr = () => Object.assign(new Error('stale'), { stale: true });
// 5.3.5: الطابور المعروض والمرفوع = ملفات هالمستخدم في هالمساحة بس
const myQ = () => S.queue.filter(q => !!S.ws && !!S.user && q.ws === S.ws.id && q.uid === S.user.id);
// نشيل من الذاكرة ملفات أي مساحة/مستخدم غير الحالي (تبقى محفوظة على الجهاز لصاحبها)، ونحرر صورها
function pruneQueue() {
  const keep = [], ws = S.ws && S.ws.id, uid = S.user && S.user.id;
  for (const q of S.queue) { if (q.ws === ws && q.uid === uid) keep.push(q); else if (q.thumb) { URL.revokeObjectURL(q.thumb); q.thumb = null; } }
  S.queue = keep;
}
// الحجر اللي يخص هالمساحة (أو ما نعرف مساحته)
const qzScope = qz => qz.filter(z => !z.ws || (S.ws && z.ws === S.ws.id));
// 5.3.6: العدد المعروض = اللي للحين ما انختار من جديد (اللي انختار انرفع كملف جديد ونسخته القديمة محفوظة بس)
const qzCount = qz => qz.filter(z => !z.reselected).length;
// قبل كل خطوة رفع: نفس الجلسة، وصلاحية الرفع موجودة (لو انسحبت الصلاحية بدون ما تنشال العضوية نوقف)
function opCheck(c) {
  if (!opAlive(c)) throw staleErr();
  if (!can('upload')) throw Object.assign(new Error(T("ما عندك صلاحية الرفع في هالمساحة الحين")), { denied: true });
}
async function runQueue() {
  if (S.qRunning || !S.ws) return;
  S.qRunning = true; renderTop();
  const ws = S.ws.id, ep = S.epoch, c0uid = S.user && S.user.id;
  const worker = async () => {
    for (;;) {
      if (ep !== S.epoch || !S.ws || S.ws.id !== ws) return;
      const waiting = S.queue.filter(x => x.st === 'wait' && x.ws === ws && x.uid === c0uid);
      if (!waiting.length) return;
      if (!navigator.onLine) { waiting.forEach(x => qUpdate(x, { msg: T("بانتظار الإنترنت — بينرفع تلقائياً") })); return; }
      const now = Date.now();
      // قاطع الدائرة: الخدمة فشلت عدة مرات ورا بعض، نوقف شوي بدل ما نضغط عليها
      if (S.cb.until > now) { await sleep(Math.min(S.cb.until - now, 60000)); continue; }
      const q = waiting.find(x => !x.nextAt || x.nextAt <= now);
      if (!q) { await sleep(Math.max(300, Math.min(...waiting.map(x => x.nextAt)) - now)); continue; }
      q.st = 'work';
      const c = { ep, uid: S.user && S.user.id, ws };
      try {
        await processOne(q, ws, c);
        if (!opAlive(c)) return;
        S.cb.fails = 0;
        if (q.st === 'ok' || q.st === 'dup') { qDone.add(q.id); QDB.del('items', q.id); }
      } catch (e) {
        // الجلسة تغيرت وسط الرفع: الملف يبقى محفوظ لصاحبه، وما نلمس شي
        if (e.stale || !opAlive(c)) return;
        // الصلاحية أو الجلسة مرفوضة من الخادم: مو «بدون إنترنت». نوقف هالملف ونخليه لين ترجع الصلاحية
        if (e.denied) { qUpdate(q, { st: 'bad', msg: errMsg(e), retry: true }); continue; }
        if (e.transient && q.tries < 4) {
          q.tries++; S.cb.fails++;
          if (S.cb.fails >= 3) { S.cb.until = Date.now() + 60000; S.cb.fails = 0; logEvent('warn', 'upload', 'breaker', errMsg(e)); }
          const wait = [5, 15, 45, 90][q.tries - 1] * 1000;
          qUpdate(q, { st: 'wait', nextAt: Date.now() + wait, msg: S.cb.until > Date.now() ? T("الخدمة مشغولة — بنكمل تلقائياً بعد دقيقة") : `${T("تعذر مؤقتاً — بنعيد المحاولة بعد")} ${wait / 1000} ${T("ثانية")}` });
        } else {
          qUpdate(q, { st: 'bad', msg: errMsg(e), retry: !e.permanent });
          logEvent('error', 'upload', e.st || e.code || 'fail', errMsg(e), { tries: q.tries });
          if (e.permanent) { qDone.add(q.id); QDB.del('items', q.id); }
        }
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (ep !== S.epoch) return;
  S.qRunning = false;
  await reload();
  const fresh = myQ().filter(q => q.st === 'ok' && !q.told);
  fresh.forEach(q => { q.told = true; });
  const dups = myQ().filter(q => q.st === 'dup' && !q.told);
  dups.forEach(q => { q.told = true; });
  if (fresh.length || dups.length) toast([fresh.length && `${T("تم حفظ")} ${fresh.length} ${T("مستند")}`, dups.length && `${dups.length} ${T("مكرر ما انحفظ")}`].filter(Boolean).join(' · '));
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
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error(T("ما قدرنا نفتح الصورة (جرّب JPG أو PNG)"))); img.src = URL.createObjectURL(file); });
}
async function prepFile(file) {
  const buf = await file.arrayBuffer();
  const hash = await sha256(buf);
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 5.5e6) throw new Error(T("ملف PDF كبير (الحد 5 ميجا)"));
    return { hash, blob: file, type: 'application/pdf', ext: 'pdf', qr: null };
  }
  if (/xml/i.test(file.type) || /\.xml$/i.test(file.name)) {
    if (file.size > 5.5e6) throw new Error(T("ملف XML كبير (الحد 5 ميجا)"));
    const xml = parseUblXml(new TextDecoder().decode(buf));
    if (!xml) throw new Error(T("ملف XML مو فاتورة إلكترونية معروفة (UBL)"));
    return { hash, blob: new Blob([buf], { type: 'application/xml' }), type: 'application/xml', ext: 'xml', qr: null, xml };
  }
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error(T("نوع الملف غير مدعوم"));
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
  if (!blob) throw new Error(T("تعذر تجهيز الصورة"));
  return { hash, blob, type: 'image/jpeg', ext: 'jpg', qr };
}

async function processOne(q, ws, c = opCtx()) {
  const ck = () => opCheck(c);
  ck();
  qUpdate(q, { st: 'work', msg: T("تجهيز الملف…") });
  let p;
  try { p = await prepFile(q.file); } catch (e) { throw Object.assign(e, { permanent: true }); }
  ck();
  // الخطأ المؤقت (شبكة، 429، 5xx) غير رفض الصلاحية أو انتهاء الجلسة (401/403/42501): الثاني ما نعيده كأنه انقطاع
  const transient = (e, st) => {
    const er = e instanceof Error ? e : new Error(errMsg(e)), code = (e && e.code) || '';
    if (st === 401 || st === 403 || code === '42501' || code === 'PGRST301' || /JWT|not authenticated|row-level security/i.test(String(e && e.message))) return Object.assign(er, { st, denied: true });
    return Object.assign(er, { st, transient: !st || st === 429 || st >= 500 || /fetch|network|timeout/i.test(String(e && e.message)) });
  };
  // نفس الملف انرفع قبل؟ نوقف قبل ما نصرف قراءة
  const ex = await sb.from('doc_keys').select('document_id').eq('workspace_id', ws).eq('key', 'img|' + p.hash).maybeSingle();
  ck();
  if (ex.error) throw transient(ex.error, 0);
  if (ex.data) {
    // المستند محفوظ بس أصله ما وصل (انقطع النت مثلاً): نكمّل رفع الأصل لنفس السجل بدون قراءة جديدة
    const r = await sb.from('documents').select('id,workspace_id,img_hash,image_path').eq('id', ex.data.document_id).maybeSingle();
    ck();
    if (r.error) throw transient(r.error, 0);
    if (r.data && r.data.workspace_id === ws && r.data.img_hash === p.hash) {
      const has = await originalOk(r.data.image_path); // يرمي خطأ مؤقت لو ما قدرنا نتأكد
      ck();
      if (!has) {
        await attachOriginal(ws, r.data.id, p, r.data.image_path);
        ck();
        return finishSaved(q, ws, r.data.id, p.hash, T("انصلح: انرفع الأصل للمستند المحفوظ"), c);
      }
      if (r.data.id === q.docId) return finishSaved(q, ws, r.data.id, p.hash, null, c);
    }
    return qUpdate(q, { st: 'dup', msg: T("مكرر — ما انحفظ"), dupMsg: T("نفس الصورة انرفعت قبل"), dupId: r.data ? ex.data.document_id : null });
  }
  let doc = null, source = 'ai', extracted = null;
  // القراءة انحفظت من محاولة سابقة لنفس الملف: ما نقرأ مرة ثانية
  if (q.read) ({ doc, source, extracted } = q.read);
  const z = doc ? null : p.xml ? null : p.qr ? parseZatcaQr(p.qr) : null;
  if (doc) qUpdate(q, { msg: T("نكمّل الحفظ…") });
  else if (p.xml) { doc = p.xml.doc; source = 'xml'; extracted = p.xml.meta; qUpdate(q, { msg: T("انقرأ ملف الفاتورة الإلكترونية ✓") }); }
  else if (z) { doc = z; source = 'qr'; extracted = { qr: p.qr.slice(0, 4000) }; qUpdate(q, { msg: T("انقرأ رمز QR ✓") }); }
  else {
    qUpdate(q, { msg: T("جاري القراءة الذكية…") });
    const b64 = await blobToB64(p.blob);
    ck();
    // المفتاح يمنع الخصم مرتين لو أعدنا نفس الملف (Idempotency)
    const { data, error } = await sb.functions.invoke('extract', { body: { workspace_id: ws, media_type: p.type, data: b64, key: 'img|' + p.hash, currency: DEF_CUR } });
    // القراءة ممكن انحسبت على صاحب الملف؛ لو الجلسة تغيرت ما نكمل بحساب غيره (المفتاح يمنع الخصم مرة ثانية لما يرجع)
    ck();
    if (error) {
      let m = T("تعذرت القراءة"), st = 0;
      try { st = error.context.status; const j = await error.context.json(); m = j.error || m; } catch (e) { m = st ? errMsg(error) : T("ما فيه اتصال بالخادم"); }
      if (st === 402 || st === 403) S.queue.filter(x => x.st === 'wait' && x.ws === ws).forEach(x => { x.st = 'bad'; x.msg = m; x.retry = true; });
      if (st === 401 || st === 403) throw Object.assign(new Error(m), { st, denied: true });
      if (st === 422) throw Object.assign(new Error(m), { st, permanent: true });
      throw transient(new Error(m), st);
    }
    doc = data.doc; extracted = { model: data.model };
    S.usage++;
  }
  q.read = { doc, source, extracted };
  // المعرّف ثابت لكل ملف في الطابور (محفوظ مع الملف)، عشان إعادة المحاولة ما تسوي سجل ثاني
  const id = q.docId || (q.docId = crypto.randomUUID());
  const path = `${ws}/${id}.${p.ext}`;
  // 1) الأصل أول: ما نحفظ سجل بدون أصله
  ck();
  const up = await sb.storage.from('docs').upload(path, p.blob, { contentType: p.type, upsert: true });
  ck();
  if (up.error) throw transient(up.error, up.error.statusCode ? +up.error.statusCode : 0);
  // 2) السجل
  const row = dropV53(Object.assign({}, doc, { id, workspace_id: ws, img_hash: p.hash, image_path: path, source, extracted }));
  if (q.cat && S.v42) row.category_id = q.cat;
  delete row.needs_review;
  let ins;
  ck();
  try { ins = await sb.from('documents').insert(row).select(docCols()).single(); }
  catch (e) { ins = { error: e }; }
  ck();
  if (ins.error) {
    // ما نعرف إذا انحفظ (انقطع الاتصال بعد الإرسال) أو خطأ تعارض: نتحقق من السجل نفسه، ما نفترض النجاح
    const chk = await sb.from('documents').select('id,workspace_id,img_hash,image_path').eq('id', id).maybeSingle();
    ck();
    if (!chk.error && chk.data && chk.data.workspace_id === ws && chk.data.img_hash === p.hash && chk.data.image_path === path) return finishSaved(q, ws, id, p.hash, null, c);
    const code = ins.error.code || '';
    const permanent = code === 'PT409' || /^PT4|^42|^23|^22/.test(code);
    // مرفوض أكيد والسجل غير موجود: نشيل الأصل اللي رفعناه (بعد التأكد إن ما فيه سجل يستخدمه)
    if (permanent && !chk.error) { ck(); await cleanupOrphan(id, path); }
    if (code === 'PT409') return qUpdate(q, { st: 'dup', title: doc.description, msg: T("مكرر — ما انحفظ"), dupMsg: ins.error.message, dupId: ins.error.details && ins.error.details !== id ? ins.error.details : null });
    // غير هذا: خطأ مؤقت (نعيد بنفس المعرّف، والقراءة محفوظة فما ننخصم مرتين)
    throw Object.assign(transient(ins.error, permanent ? 400 : 0), permanent ? { permanent: true } : {});
  }
  return finishSaved(q, ws, ins.data, p.hash, null, c);
}
// الأصل موجود؟ يرجع true/false، ويرمي خطأ مؤقت لو ما قدرنا نتأكد (ما نعدّل شي على تخمين)
async function originalOk(path) {
  if (!path) return false;
  const i = path.lastIndexOf('/');
  const { data, error } = await sb.storage.from('docs').list(path.slice(0, i), { search: path.slice(i + 1), limit: 2 });
  if (error) throw Object.assign(new Error(T("ما قدرنا نتأكد من الملف الأصلي، بنعيد المحاولة")), { transient: true });
  return (data || []).some(f => f.name === path.slice(i + 1));
}
async function attachOriginal(ws, id, p, oldPath) {
  const path = oldPath && oldPath.startsWith(ws + '/') ? oldPath : `${ws}/${id}.${p.ext}`;
  const up = await sb.storage.from('docs').upload(path, p.blob, { contentType: p.type, upsert: true });
  if (up.error) throw Object.assign(new Error(errMsg(up.error)), { transient: true });
  if (path === oldPath) return;
  const u = await sb.from('documents').update({ image_path: path }).eq('id', id).select('id').maybeSingle();
  if (u.error || !u.data) throw Object.assign(new Error(u.error ? errMsg(u.error) : T("ما قدرنا نربط الأصل بالمستند")), { transient: !!u.error, permanent: !u.error });
}
// نشيل الملف بس إذا ما فيه أي سجل يستخدمه
async function cleanupOrphan(id, path) {
  try {
    const r = await sb.from('documents').select('id').or(`id.eq.${id},image_path.eq.${path}`).limit(1);
    if (!r.error && !(r.data || []).length) await sb.storage.from('docs').remove([path]);
  } catch (e) { /* يبقى الملف؛ ينشال لاحقاً من «مسح القائمة» */ }
}
// النجاح بعد التحقق: السجل موجود في نفس المساحة، بنفس بصمة الملف، وأصله موجود
async function finishSaved(q, ws, d, hash, note, c = opCtx()) {
  if (!opAlive(c)) throw staleErr();
  if (typeof d === 'string') {
    const r = await sb.from('documents').select(docCols()).eq('id', d).maybeSingle();
    if (!opAlive(c)) throw staleErr();
    if (r.error) throw Object.assign(new Error(errMsg(r.error)), { transient: true });
    if (!r.data) throw Object.assign(new Error(T("ما تأكدنا إن المستند انحفظ، بنعيد المحاولة")), { transient: true });
    d = r.data;
  }
  if (d.workspace_id && d.workspace_id !== ws) throw Object.assign(new Error(T("المستند المحفوظ في مساحة ثانية")), { permanent: true });
  if (hash && d.img_hash && d.img_hash !== hash) throw Object.assign(new Error(T("المستند المحفوظ ما يطابق الملف")), { permanent: true });
  if (!(await originalOk(d.image_path))) throw Object.assign(new Error(T("السجل انحفظ بس الأصل ما وصل، بنكمّل رفعه")), { transient: true });
  if (!opAlive(c)) throw staleErr();
  S.byId.set(d.id, d); if (!S.docs.some(x => x.id === d.id)) S.docs.unshift(d);
  const msg = [note || '', KIND[d.kind], d.unit_id ? (T("انربط بـ") + " ") + unitName(d.unit_id) : '', d.needs_review ? T("يحتاج مراجعة") : T("انحفظ ✓")]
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
  const why = [T("رقم الفاتورة غير موجود في رمز QR")];
  const okDate = /^\d{4}-\d{2}-\d{2}$/.test(dt);
  if (!okDate) why.unshift(T("التاريخ غير مقروء"));
  return { kind: 'invoice', currency: 'SAR', party: tags[1].slice(0, 120), description: tags[1].slice(0, 160), vat_no: tags[2],
    doc_date: okDate ? dt : null, amount: num(tags[4]), vat_amount: tags[5] ? num(tags[5]) : null, review_reasons: why };
}

// ملف الفاتورة الإلكترونية (UBL 2.1): السعودية (فاتورة)، الإمارات وقطر (Peppol PINT)، عُمان (فوترة)
function parseUblXml(text) {
  let x;
  try { x = new DOMParser().parseFromString(String(text).replace(/^\uFEFF/, ''), 'application/xml'); } catch (e) { return null; }
  const root = x && x.documentElement;
  if (!root || root.getElementsByTagName('parsererror').length || !/^(Invoice|CreditNote|DebitNote)$/.test(root.localName)) return null;
  const kids = (el, n) => el ? Array.from(el.children).filter(c => c.localName === n) : [];
  const kid = (el, ...path) => { let e = el; for (const n of path) { e = kids(e, n)[0]; if (!e) return null; } return e; };
  const txt = (el, ...path) => { const e = kid(el, ...path); return e ? e.textContent.trim() : ''; };
  // الأرقام: نقبل الرقم المكتوب بصيغة XML فقط (مثل 105.00 أو -5). أي نص ثاني ما نخمّنه
  const badNum = [];
  const bigNum = [], precNum = [];
  const num = (s, name) => { const t = String(s == null ? '' : s).trim(); if (t === '') return null;
    if (!/^[+-]?\d+(\.\d+)?$/.test(t)) { badNum.push(name || t.slice(0, 20)); return null; }
    const v = +t; const dec = (t.split('.')[1] || '').length;
    // حدود قاعدة البيانات numeric(14,3): أقل من 100 مليار، و3 خانات عشرية كحد أقصى
    if (!isFinite(v) || Math.abs(v) >= 1e11 || dec > 3) { bigNum.push(name || t.slice(0, 20)); return null; }
    if (cur && dec > DEC(cur) && !/^0*$/.test(t.split('.')[1].slice(DEC(cur)))) precNum.push(name);
    return v; };
  // 5.3.4: نتحقق من التاريخ كامل قبل ما نقصه (xsd:date: تاريخ ومعه منطقة زمنية اختيارية). «2026-01-05xyz» مرفوض
  const fullDate = v => { const m = /^(\d{4}-\d{2}-\d{2})(Z|[+-](0\d|1[0-4]):[0-5]\d)?$/.exec(String(v || '').trim()); return m ? m[1] : (v ? '!' : ''); };
  const validDate = v => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const dt = new Date(v + 'T00:00:00Z'); return !isNaN(dt) && dt.toISOString().slice(0, 10) === v; };
  const curRaw = (txt(root, 'DocumentCurrencyCode') || '').toUpperCase().slice(0, 6);
  // العملة: ما نخمّن. غير مكتوبة أو غير مدعومة = عملة مؤقتة + مراجعة، وما يدخل المجاميع لين تتأكد
  const curKnown = !!CUR_AR[curRaw];
  const cur = curKnown ? curRaw : null;
  const sup = kid(root, 'AccountingSupplierParty', 'Party');
  const party = txt(sup, 'PartyLegalEntity', 'RegistrationName') || txt(sup, 'PartyName', 'Name');
  const vatNo = kids(sup, 'PartyTaxScheme').map(t => txt(t, 'CompanyID')).find(Boolean) || '';
  // مبلغ الضريبة بعملة الفاتورة (في السعودية فيه أحياناً مبلغين: بعملة الفاتورة وبعملة الضريبة)
  const taxes = kids(root, 'TaxTotal').map(t => kid(t, 'TaxAmount')).filter(Boolean);
  const tcur = t => (t.getAttribute('currencyID') || '').toUpperCase();
  const taxEl = taxes.find(t => cur && tcur(t) === cur) || taxes.find(t => !tcur(t)) || null;
  const taxOther = !taxEl && taxes.length > 0;
  // المجاميع: الإشعار المدين في UBL 2.1 مجاميعه في RequestedMonetaryTotal، والباقي في LegalMonetaryTotal
  const isDebitDoc = root.localName === 'DebitNote';
  const expTag = isDebitDoc ? 'RequestedMonetaryTotal' : 'LegalMonetaryTotal', altTag = isDebitDoc ? 'LegalMonetaryTotal' : 'RequestedMonetaryTotal';
  const monExp = kid(root, expTag), monAlt = kid(root, altTag);
  const mon = monExp || monAlt;
  // مبلغ بدون currencyID (UBL يطلبه): ناخذه بعملة الفاتورة بس ننبه
  const noCid = [];
  // كل مبلغ لازم يكون بعملة الفاتورة. مبلغ بعملة ثانية ما ناخذه (ما نحوّل ولا نخلط)
  const curBad = [];
  const amt = (name) => { const e = kid(mon, name); if (!e) return null; const c = (e.getAttribute('currencyID') || '').toUpperCase();
    if (!c) noCid.push(name);
    if (c && cur && c !== cur) { curBad.push(name); return null; } return num(e.textContent, name); };
  // الإجمالي = TaxInclusiveAmount فقط. المستحق (PayableAmount) مو الإجمالي: لو فيه مدفوع مقدماً يصير أقل
  const total = amt('TaxInclusiveAmount');
  const net = amt('TaxExclusiveAmount');
  const prepaid = amt('PrepaidAmount');
  const payable = amt('PayableAmount');
  const roundingV = amt('PayableRoundingAmount');
  const rounding = roundingV || 0;
  // مرجع الدفعة المقدمة (إذا مكتوب): نستخدمه عشان نعرف السند اللي يوثق نفس الدفعة
  // كل الدفعات المقدمة تنحفظ (معرّفاتها ومبالغها). أكثر من مرجع = ما نختار واحد بصمت
  const pps = kids(root, 'PrepaidPayment').map(p => ({ id: txt(p, 'ID'), amt: num(txt(p, 'PaidAmount'), 'PaidAmount') }));
  const ppIds = [...new Set(pps.map(p => p.id).filter(Boolean))];
  const prepaidRef = ppIds.length === 1 ? ppIds[0] : '';
  const ppSum = pps.reduce((m, p) => m + (p.amt || 0), 0);
  // كل مبلغ في الملف (حتى البنود): أي عملة غير عملة الفاتورة تنكتب للمراجعة. الضريبة بعملة ثانية مقبولة لو فيه نسخة بعملة الفاتورة
  const otherCurs = new Set();
  for (const e of root.getElementsByTagName('*')) { const c = (e.getAttribute('currencyID') || '').toUpperCase();
    if (!c || (cur && c === cur)) continue; if (e.localName === 'TaxAmount' && e.parentNode && e.parentNode.localName === 'TaxTotal' && taxEl) continue; otherCurs.add(c); }
  // رقم الفاتورة الأصلية للمرتجع أو الإشعار المدين (إذا فيه أكثر من مرجع ما نربط تلقائياً)
  const refs = [...new Set(kids(root, 'BillingReference').map(b => txt(b, 'InvoiceDocumentReference', 'ID')).filter(Boolean))];
  const billRef = refs.length === 1 ? refs[0] : '';
  const tax = taxEl ? num(taxEl.textContent, 'TaxAmount') : null;
  // أكثر من مجموع ضريبة بنفس العملة، أو تفاصيل الضريبة ما تساوي المجموع
  const taxSame = taxes.filter(t => !cur || tcur(t) === cur || !tcur(t));
  const subSum = taxEl ? kids(taxEl.parentNode, 'TaxSubtotal').map(st => kid(st, 'TaxAmount')).filter(Boolean).reduce((m, e) => m + (+e.textContent || 0), 0) : 0;
  const subN = taxEl ? kids(taxEl.parentNode, 'TaxSubtotal').length : 0;
  const due = fullDate(txt(root, 'DueDate') || txt(root, 'PaymentMeans', 'PaymentDueDate'));
  const no = txt(root, 'ID'), date = fullDate(txt(root, 'IssueDate'));
  const line = kids(root, root.localName === 'CreditNote' ? 'CreditNoteLine' : root.localName === 'DebitNote' ? 'DebitNoteLine' : 'InvoiceLine')[0];
  const item = txt(line, 'Item', 'Name');
  const okDate = validDate(date);
  if (!party && !no && total == null) return null;
  const why = [];
  if (!okDate) why.push(T("التاريخ غير مقروء"));
  if (total == null) {
    const tip = net != null && tax != null ? ` (${T("الصافي + الضريبة")} = ${(net + tax).toFixed(3)})` : '';
    why.push(T("الإجمالي (شامل الضريبة) غير مكتوب في الملف، ما سجلنا مبلغ") + tip);
  }
  if (curBad.length) why.push(T("مبالغ مكتوبة بعملة غير عملة الفاتورة، ما سجلناها") + ': ' + curBad.join('، '));
  if (otherCurs.size) why.push(T("فيه مبالغ بعملات ثانية في الملف") + ': ' + [...otherCurs].join('، '));
  if (badNum.length) why.push(T("فيه مبالغ مو مكتوبة كرقم صحيح، ما سجلناها") + ': ' + badNum.join('، '));
  if (bigNum.length) why.push(T("فيه مبالغ أكبر من الحد المسموح أو بخانات عشرية كثيرة، ما سجلناها") + ': ' + bigNum.join('، '));
  if (precNum.length) why.push(T("فيه مبالغ بخانات عشرية أكثر من عملة الفاتورة") + ': ' + precNum.join('، '));
  if (!mon) why.push(T("مجاميع الفاتورة غير موجودة في الملف"));
  else if (!monExp) why.push(T("مجاميع الفاتورة مو في المكان المتوقع") + ' (' + expTag + ')، ' + T("أخذناها من") + ' ' + altTag);
  if (monExp && monAlt) { const a = txt(monExp, 'TaxInclusiveAmount'), b = txt(monAlt, 'TaxInclusiveAmount'); if (a && b && Math.abs(+a - +b) > 0.0005) why.push(T("فيه مجموعين للفاتورة متعارضين") + `: ${expTag} ${a} / ${altTag} ${b}`); }
  if (noCid.length) why.push(T("مبالغ بدون عملة مكتوبة (currencyID)، اعتبرناها بعملة الفاتورة") + ': ' + noCid.join('، '));
  if (taxSame.length > 1) why.push(T("أكثر من مجموع ضريبة بنفس العملة، أخذنا الأول") + ': ' + taxSame.map(t => t.textContent.trim()).join('، '));
  if (subN && tax != null && amtDiff(subSum, tax, cur)) why.push(T("تفاصيل الضريبة ما تساوي مجموعها") + `: ${subSum.toFixed(3)} / ${tax}`);
  if (ppIds.length > 1) why.push(T("أكثر من دفعة مقدمة، ما اخترنا مرجع واحد") + ': ' + ppIds.join('، ').slice(0, 120));
  if (pps.length && prepaid != null && pps.every(p => p.amt != null) && amtDiff(ppSum, prepaid, cur)) why.push(T("مجموع الدفعات المقدمة ما يساوي المدفوع مقدماً") + `: ${ppSum.toFixed(3)} / ${prepaid}`);
  const credit = root.localName === 'CreditNote' || txt(root, 'InvoiceTypeCode') === '381';
  const debit = root.localName === 'DebitNote' || txt(root, 'InvoiceTypeCode') === '383';
  if (!curRaw) why.push(T("العملة غير مكتوبة، تأكد منها"));
  else if (!curKnown) why.push(T("العملة") + ' ' + curRaw + ' ' + T("غير مدعومة، تأكد منها"));
  if (taxOther) why.push(T("مبلغ الضريبة مكتوب بعملة غير عملة الفاتورة، ما سجلناه"));
  if (refs.length > 1) why.push(T("فيه أكثر من رقم فاتورة أصلية، ما ربطناه تلقائياً") + ': ' + refs.join('، ').slice(0, 120));
  else if (credit && !billRef) why.push(T("المرتجع ما فيه رقم الفاتورة الأصلية"));
  else if (debit && !billRef) why.push(T("الإشعار المدين ما فيه رقم الفاتورة الأصلية"));
  // تحقق مستقل من الأرقام المكتوبة فقط (ما نخترع رقم ناقص)
  const off = (a, b) => amtDiff(a, b, cur);
  if (total != null && net != null && tax != null && off(net + tax, total)) why.push(T("المبلغ قبل الضريبة + الضريبة ما يساوي الإجمالي"));
  if (total != null && prepaid != null && payable != null && off(total - prepaid + rounding, payable)) why.push(T("الإجمالي ناقص المدفوع مقدماً ما يساوي المبلغ المستحق"));
  if (prepaid != null && total != null && minorU(prepaid, cur) > minorU(total, cur)) why.push(T("المدفوع مقدماً أكثر من الإجمالي"));
  if ([total, net, tax, prepaid, payable].some(v => v != null && v < 0)) why.push(T("فيه مبلغ بالسالب في الملف، راجعه"));
  if (tax != null && total != null && tax > total) why.push(T("الضريبة أكبر من الإجمالي"));
  if (due && !validDate(due)) why.push(T("تاريخ الاستحقاق غير مقروء"));
  if (okDate && validDate(due) && due < date) why.push(T("تاريخ الاستحقاق قبل تاريخ الفاتورة"));
  const qrRef = kids(root, 'AdditionalDocumentReference').find(r => txt(r, 'ID') === 'QR');
  const qr = qrRef ? txt(qrRef, 'Attachment', 'EmbeddedDocumentBinaryObject') : '';
  const desc = [item, party].filter(Boolean).join(' — ');
  return {
    doc: { kind: 'invoice', doc_subtype: credit ? 'credit_note' : debit ? 'debit_note' : 'invoice', net_amount: net, due_date: validDate(due) ? due : null,
      rounding_amount: roundingV, prepaid_ref: prepaidRef ? prepaidRef.slice(0, 60) : null,
      // نخزن المدفوع مقدماً والمستحق كما هم في الملف (حتى لو صفر)
      paid_amount: prepaid, balance_due: payable, ref_no: (credit || debit) && billRef ? billRef.slice(0, 60) : null, currency: cur || DEF_CUR, currency_confirmed: !!cur, party: party.slice(0, 120) || null, doc_no: no.slice(0, 60) || null,
      doc_date: okDate ? date : null, amount: total, vat_amount: tax, vat_no: vatNo.slice(0, 30) || null,
      description: (desc || T("فاتورة إلكترونية")).slice(0, 160), review_reasons: why },
    meta: { via: 'xml', ubl: root.localName, billing_refs: refs.length ? refs.map(r => r.slice(0, 60)).slice(0, 20) : undefined,
      prepaid_refs: ppIds.length ? ppIds.map(r => r.slice(0, 60)).slice(0, 20) : undefined, prepaid_payments: pps.length ? pps.slice(0, 20).map(p => ({ id: p.id.slice(0, 60), amount: p.amt })) : undefined, uuid: txt(root, 'UUID').slice(0, 60) || undefined, type: txt(root, 'InvoiceTypeCode').slice(0, 10) || undefined, qr: qr ? qr.slice(0, 4000) : undefined }
  };
}

/* ---------- العقارات والوحدات ---------- */
// صافي الدخل: الإيجار والدخل ناقص المصاريف، لسنة معيّنة
// كل عملة لحالها: ما نجمع ريال على دولار
function netOf(pred, year) {
  const by = {};
  for (const d of S.docs) {
    const a = money(d); if (a == null || !pred(d)) continue;
    const dt = docDay(d);
    if (!dt || (year !== 'all' && !dt.startsWith(year))) continue;
    const c = d.currency || DEF_CUR; const r = by[c] || (by[c] = { inc: 0, exp: 0, net: 0 });
    if (d.direction === 'in') r.inc += a; else r.exp += a;
    r.net = r.inc - r.exp;
  }
  const curs = Object.keys(by).sort((a, b) => (a === mainCurrency() ? -1 : b === mainCurrency() ? 1 : a.localeCompare(b)));
  const main = by[curs[0]] || { inc: 0, exp: 0, net: 0 };
  return { inc: main.inc, exp: main.exp, net: main.net, cur: curs[0] || mainCurrency(), by, curs };
}
// المبلغ الصافي بكل العملات: «180.000 ر.ع · −20.00 $»
const netAll = n => n.curs.length > 1 ? n.curs.map(c => `<bdi class="num ${n.by[c].net < 0 ? 'neg' : 'pos'}">${fmtN(n.by[c].net, c)} ${CUR_AR[c] || c}</bdi>`).join(' · ')
  : `<bdi class="num ${n.net < 0 ? 'neg' : 'pos'}">${fmtN(n.net, n.cur)}</bdi>`;
function yearsList() {
  const ys = new Set([today().slice(0, 4)]);
  for (const d of S.docs) { const y = docDay(d).slice(0, 4); if (/^\d{4}$/.test(y)) ys.add(y); }
  return [...ys].sort().reverse().slice(0, 8);
}
const yearChips = () => `<div class="filters-row">${yearsList().map(y => `<button class="chip" data-year="${y}" aria-pressed="${S.year === y}">${y}</button>`).join('')}<button class="chip" data-year="all" aria-pressed="${S.year === 'all'}">${T("كل السنوات")}</button></div>`;
const bindYears = () => $$('[data-year]').forEach(b => b.onclick = () => { S.year = b.dataset.year; render(true); });
const netKpis = n => (n.curs.length ? n.curs : [n.cur]).map(c => { const r = n.by[c] || n; const tag = n.curs.length > 1 ? ` (${CUR_AR[c] || c})` : '';
  return `<div class="kpis" data-cur="${c}">
    <div class="kpi c3d"><div class="v num">${fmtN(r.inc, c)}</div><div class="l">${T("الدخل")}${tag}</div></div>
    <div class="kpi c3d"><div class="v num">${fmtN(r.exp, c)}</div><div class="l">${T("المصاريف")}${tag}</div></div>
    <div class="kpi c3d"><div class="v num ${r.net < 0 ? 'neg' : 'pos'}">${fmtN(r.net, c)}</div><div class="l">${T("الصافي")}${tag}</div></div></div>`; }).join('');
VIEWS.props = () => {
  if (!S.year) S.year = today().slice(0, 4);
  const cur = mainCurrency();
  const stats = id => {
    const us = S.units.filter(u => u.property_id === id).map(u => u.id);
    const late = S.alerts.filter(a => a.alert === 'rent_late' && us.includes(a.unit_id)).length;
    return { n: us.length, late, net: netOf(d => d.property_id === id, S.year) };
  };
  const all = S.props.map(p => ({ p, s: stats(p.id) }));
  // المقارنة بالعملة الرئيسية فقط (ما نقارن ريال بدولار)
  const nv = x => (x.s.net.by[cur] || { net: 0 }).net;
  const mx = Math.max(1, ...all.map(x => Math.abs(nv(x))));
  return `
  <div class="h-sec"><h1>${T("عقاراتي")}</h1>${can('props') ? `<button class="btn small primary" data-act="addp">${I.plus}${T("عقار جديد")}</button>` : ''}</div>
  ${S.props.length ? yearChips() : ''}
  ${S.props.length ? `<div class="cards">${all.map(({ p, s }) => `<button class="pcard c3d" data-prop="${p.id}">
      <span class="n">${esc(p.name)}</span><span class="s">${p.city ? esc(p.city) + ' · ' : ''}${s.n} ${T("وحدة")} ${s.late ? `<span class="tag warn">${s.late} ${T("متأخر")}</span>` : ''}</span>
      <span class="s">${T("صافي")} ${S.year === 'all' ? T("كل السنوات") : S.year}: ${netAll(s.net)}</span></button>`).join('')}</div>
    ${all.length > 1 ? `<div class="h-sec"><h2>${T("مقارنة العقارات")}</h2><span class="muted" style="font-size:13px">${T("الصافي")}</span></div>
    <div class="panel c3d"><div class="bars">${all.sort((a, b) => nv(b) - nv(a)).map(x => `<div class="bar-row"><span>${esc(x.p.name)}</span><div class="bar ${nv(x) < 0 ? 'neg' : ''}"><i style="width:${Math.round(Math.abs(nv(x)) / mx * 100)}%"></i></div>${netAll(x.s.net)}</div>`).join('')}</div></div>` : ''}`
    : `<div class="empty c3d"><strong>${T("ما أضفت عقارات بعد")}</strong>${T("أضف العمارة أو البيت، وبعدين الوحدات (شقق، محلات) مع رقم حساب الكهرباء والماء لكل وحدة.")}
      ${T("الفواتير والعقود اللي فيها نفس رقم الحساب تنربط فيها تلقائياً.")}</div>`}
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
  <div class="crumbs"><button data-nav="props">${T("عقاراتي")}</button><span>›</span><span>${esc(p.name)}</span></div>
  <div class="h-sec"><h1>${esc(p.name)}</h1>${can('props') ? `<div class="flex"><button class="btn small" data-act="editp">${T("تعديل")}</button><button class="btn small primary" data-act="addu">${I.plus}${T("وحدة")}</button></div>` : ''}</div>
  ${p.notes ? `<p class="muted">${esc(p.notes)}</p>` : ''}
  ${yearChips()}
  ${netKpis(netOf(d => d.property_id === p.id, S.year))}
  ${us.length ? `<div class="cards">${us.map(u => {
      const un = netOf(d => d.unit_id === u.id, S.year);
      const lease = currentLease(u.id);
      const late = S.alerts.find(a => a.alert === 'rent_late' && a.unit_id === u.id);
      // 5.3.5: السنة حسب تاريخ التقرير الموحد (نفس التقارير وExcel والمساعد)، مو شهر الخدمة لحاله
      const bills = S.docs.filter(d => d.unit_id === u.id && (d.kind === 'electricity' || d.kind === 'water') && docDay(d).startsWith(y));
      const sum = bills.reduce((m, d) => { const a = money(d) ?? (curOk(d) && d.amount != null ? +d.amount : null); return a == null ? m : addTo(m, d.currency || DEF_CUR, a); }, {});
      return `<button class="pcard c3d" data-unit="${u.id}"><span class="n">${esc(u.name)}</span>
        <span class="s">${lease ? (T("المستأجر:") + " ") + esc(lease.tenant || '—') : T("بدون عقد حالي")}${late ? ` <span class="tag warn">${T("متأخر")} ${late.n}</span>` : ''}</span>
        <span class="s">${T("فواتير")} ${y}: ${fmtCurs(sum)}${u.utilities_paid_by === 'tenant' ? (" " + T("(على المستأجر)")) : ''}</span>
        <span class="s">${T("صافي الوحدة")}: ${netAll(un)}</span></button>`;
    }).join('')}</div>` : `<div class="empty c3d"><strong>${T("ما فيه وحدات")}</strong>${T("أضف أول وحدة (شقة، محل، فيلا).")}</div>`}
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
  // الحالي فقط: بدأ، وما انتهى، وما انلغى. العقد المستقبلي أو المنتهي ما يعتبر حالي
  return ls.find(l => l.start_date && l.start_date <= t && (!l.end_date || l.end_date >= t) && !cancelled(l.id)) || null;
}
// آخر عقد للوحدة (حتى لو منتهي أو قادم): للعرض فقط
function lastLease(unitId) {
  return S.docs.filter(d => d.kind === 'lease' && d.unit_id === unitId).sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')))[0] || null;
}
VIEWS.unit = () => {
  const u = S.units.find(x => x.id === S.unitId);
  if (!u) return VIEWS.props();
  const p = S.props.find(x => x.id === u.property_id);
  const cur = mainCurrency();
  const lease0 = currentLease(u.id);
  const lease = lease0 || lastLease(u.id);
  const leaseTag = lease && !lease0 ? ` <span class="tag warn">${lease.start_date > today() ? T("قادم") : T("منتهي أو ملغي")}</span>` : '';
  const leases = S.docs.filter(d => d.kind === 'lease' && d.unit_id === u.id);
  const ids = new Set(leases.map(l => l.id));
  const bills = S.docs.filter(d => d.unit_id === u.id && (d.kind === 'electricity' || d.kind === 'water'))
    .sort((a, b) => String(b.bill_month || '').localeCompare(String(a.bill_month || '')));
  const other = S.docs.filter(d => (d.unit_id === u.id || ids.has(d.linked_id)) && !['electricity', 'water', 'lease'].includes(d.kind));
  const y = today().slice(0, 4);
  const sumY = k => fmtCurs(bills.filter(d => d.kind === k && curOk(d) && d.amount != null && docDay(d).startsWith(y)).reduce((m, d) => addTo(m, d.currency || DEF_CUR, +d.amount), {}), `<bdi class="num">${fmtN(0, cur)}</bdi>`);
  return `
  <div class="crumbs"><button data-nav="props">${T("عقاراتي")}</button><span>›</span>${p ? `<button data-pp="${p.id}">${esc(p.name)}</button><span>›</span>` : ''}<span>${esc(u.name)}</span></div>
  <div class="h-sec"><h1>${esc(u.name)}</h1>${can('props') ? `<button class="btn small" data-act="editu">${T("تعديل الوحدة")}</button>` : ''}</div>
  <div class="kpis">
    <div class="kpi c3d"><div class="v num">${lease0 ? fmtN(lease0.monthly_rent, lease0.currency || cur) : '—'}</div><div class="l">${T("الإيجار الشهري")}</div></div>
    <div class="kpi c3d"><div class="v">${sumY('electricity')}</div><div class="l">${T("كهرباء")} ${y}</div></div>
    <div class="kpi c3d"><div class="v">${sumY('water')}</div><div class="l">${T("ماء")} ${y}</div></div>
  </div>
  <div class="panel c3d"><div class="flex"><div class="grow"><strong>${lease ? (T("العقد:") + " ") + esc(lease.tenant || T("بدون اسم")) : T("ما فيه عقد مربوط")}</strong>${leaseTag}
    <div class="meta">${lease ? `${T("رقم")} ${esc(lease.contract_no || '—')} · ${T("من")} ${fmtD(lease.start_date)} ${T("إلى")} ${fmtD(lease.end_date)}` : T("ارفع عقد الإيجار، وإذا فيه نفس رقم حساب الكهرباء بينربط تلقائياً. أو افتح العقد واختر الوحدة.")}</div>
    <div class="meta">${T("حساب الكهرباء")}: <bdi>${esc(u.elec_account || '—')}</bdi> · ${T("الماء")}: <bdi>${esc(u.water_account || '—')}</bdi> · ${T("الفواتير على")} ${u.utilities_paid_by === 'tenant' ? T("المستأجر") : T("المالك")}</div></div>
    ${lease ? `<button class="btn small" data-open="${lease.id}">${T("العقد")}</button>` : ''}</div></div>
  ${lease && lease.lease_role === 'landlord' ? `<div class="h-sec"><h2>${T("جدول الإيجار")}</h2></div><div class="c3d table-wrap" id="sched"><div class="skeleton"></div></div>` : ''}
  <div class="h-sec"><h2>${T("فواتير الكهرباء والماء")}</h2><button class="btn ghost small" data-act="alldocs">${T("كل مستندات الوحدة")}</button></div>
  ${bills.length ? `<div class="rows c3d">${bills.slice(0, 24).map(rowHtml).join('')}</div>` : `<div class="panel c3d muted">${T("ما فيه فواتير مربوطة بهذي الوحدة.")}</div>`}
  ${other.length ? `<div class="h-sec"><h2>${T("سندات ومستندات أخرى")}</h2></div><div class="rows c3d">${other.slice(0, 30).map(rowHtml).join('')}</div>` : ''}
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
  if (!data.length) { box.innerHTML = `<p class="muted" style="padding:12px">${T("ما قدرنا نحسب الجدول: تأكد من تاريخ البداية والنهاية والإيجار الشهري في العقد.")}</p>`; return; }
  const ST = { paid: T("مدفوع"), late: T("متأخر"), partial: T("جزئي"), upcoming: T("قادم"), cancelled: T("ملغي") };
  const cur = lease.currency || DEF_CUR;
  const paid = data.reduce((s, r) => s + (+r.paid_amount || 0), 0);
  const late = data.filter(r => r.status === 'late');
  box.innerHTML = `<div style="padding:12px 12px 0" class="flex"><span class="chip ok">${T("المدفوع")} ${fmtN(paid, cur)}</span>${late.length ? `<span class="chip bad">${late.length} ${T("متأخر")} · ${fmtN(late.reduce((s, r) => s + (r.monthly_rent - r.paid_amount), 0), cur)}</span>` : ''}</div>
    <table class="t"><thead><tr><th>#</th><th>${T("الاستحقاق")}</th><th>${T("المبلغ")}</th><th>${T("المدفوع")}</th><th>${T("الحالة")}</th></tr></thead><tbody>
    ${data.map(r => `<tr><td>${r.installment}</td><td>${fmtD(r.due_date)}</td><td class="num">${fmtN(r.monthly_rent, cur)}</td><td class="num">${fmtN(r.paid_amount, cur)}</td><td><span class="st ${r.status}">${ST[r.status]}</span></td></tr>`).join('')}
    </tbody></table>`;
}
function editProp(p) {
  const el = sheet(`<h2>${p ? T("تعديل العقار") : T("عقار جديد")}</h2>
    <form id="pf" class="fields">
      <div class="field full"><label>${T("الاسم")}</label><input name="name" maxlength="80" required value="${esc(p ? p.name : '')}" placeholder="${T("مثلاً: عمارة الخوض")}" autofocus></div>
      <div class="field"><label>${T("المدينة")}</label><input name="city" maxlength="60" value="${esc(p ? p.city || '' : '')}"></div>
      <div class="field full"><label>${T("ملاحظات")}</label><textarea name="notes" maxlength="500">${esc(p ? p.notes || '' : '')}</textarea></div>
    </form>
    <div class="actions-row"><button class="btn primary" data-s>${T("حفظ")}</button>${p && isOwner() ? `<button class="btn danger" data-d>${T("حذف العقار")}</button>` : ''}<button class="btn ghost" data-c>${T("إلغاء")}</button></div><p class="err" id="perr"></p>`);
  el.querySelector('[data-c]').onclick = closeSheet;
  el.querySelector('[data-s]').onclick = async () => {
    const f = $('#pf'); const row = { name: f.name.value.trim(), city: f.city.value.trim() || null, notes: f.notes.value.trim() || null };
    if (!row.name) { $('#perr').textContent = T("اكتب اسم العقار"); return; }
    const r = p ? await sb.from('properties').update(row).eq('id', p.id).select().single()
                : await sb.from('properties').insert({ ...row, workspace_id: S.ws.id }).select().single();
    if (r.error) { $('#perr').textContent = errMsg(r.error); return; }
    closeSheet(); await reload(); go('prop', { prop: r.data.id });
  };
  const d = el.querySelector('[data-d]');
  if (d) d.onclick = async () => {
    if (!confirm(T("حذف العقار يحذف وحداته (المستندات ما تنحذف، بس تنفك من الوحدة). متأكد؟"))) return;
    const { error } = await sb.from('properties').delete().eq('id', p.id);
    if (error) { $('#perr').textContent = errMsg(error); return; }
    closeSheet(); await reload(); go('props');
  };
}
function editUnit(u, propId) {
  const el = sheet(`<h2>${u ? T("تعديل الوحدة") : T("وحدة جديدة")}</h2>
    <form id="uf" class="fields">
      <div class="field full"><label>${T("اسم / رقم الوحدة")}</label><input name="name" maxlength="60" required value="${esc(u ? u.name : '')}" placeholder="${T("مثلاً: شقة")} 3" autofocus></div>
      <div class="field"><label>${T("رقم حساب الكهرباء")}</label><input name="elec_account" dir="ltr" inputmode="numeric" maxlength="40" value="${esc(u ? u.elec_account || '' : '')}"></div>
      <div class="field"><label>${T("رقم حساب الماء")}</label><input name="water_account" dir="ltr" inputmode="numeric" maxlength="40" value="${esc(u ? u.water_account || '' : '')}"></div>
      <div class="field full"><label>${T("فواتير الكهرباء والماء على")}</label><select name="utilities_paid_by">
        <option value="owner" ${!u || u.utilities_paid_by === 'owner' ? 'selected' : ''}>${T("المالك (تنحسب مصروف)")}</option>
        <option value="tenant" ${u && u.utilities_paid_by === 'tenant' ? 'selected' : ''}>${T("المستأجر (للعلم فقط)")}</option></select></div>
      <div class="field full"><label>${T("ملاحظات")}</label><textarea name="notes" maxlength="500">${esc(u ? u.notes || '' : '')}</textarea></div>
    </form>
    <p class="meta">${T("الفواتير والعقود اللي فيها نفس رقم الحساب تنربط بهذي الوحدة تلقائياً، حتى القديمة.")}</p>
    <div class="actions-row"><button class="btn primary" data-s>${T("حفظ")}</button>${u && isOwner() ? `<button class="btn danger" data-d>${T("حذف")}</button>` : ''}<button class="btn ghost" data-c>${T("إلغاء")}</button></div><p class="err" id="uerr"></p>`);
  el.querySelector('[data-c]').onclick = closeSheet;
  el.querySelector('[data-s]').onclick = async () => {
    const f = $('#uf');
    const row = { name: f.name.value.trim(), elec_account: toLatin(f.elec_account.value).trim() || null, water_account: toLatin(f.water_account.value).trim() || null,
      utilities_paid_by: f.utilities_paid_by.value, notes: f.notes.value.trim() || null };
    if (!row.name) { $('#uerr').textContent = T("اكتب اسم الوحدة"); return; }
    const r = u ? await sb.from('units').update(row).eq('id', u.id).select().single()
                : await sb.from('units').insert({ ...row, workspace_id: S.ws.id, property_id: propId }).select().single();
    if (r.error) { $('#uerr').textContent = errMsg(r.error); return; }
    closeSheet(); await reload(); go('unit', { unit: r.data.id });
  };
  const d = el.querySelector('[data-d]');
  if (d) d.onclick = async () => {
    if (!confirm(T("حذف الوحدة؟ المستندات تبقى بس تنفك من الوحدة."))) return;
    const { error } = await sb.from('units').delete().eq('id', u.id);
    if (error) { $('#uerr').textContent = errMsg(error); return; }
    closeSheet(); await reload(); go('prop', { prop: propId });
  };
}

/* ---------- اسأل Bills Center ---------- */
const ASK_EX = [T("كم صرفت على الكهرباء هذي السنة؟"), T("مين متأخر بالإيجار؟"), T("كم دخل الإيجار في 2025 لكل عقار؟"), T("أكثر مورد صرفت عنده؟"), T("أي ضمانات بتنتهي قريب؟")];
VIEWS.ask = () => {
  const lim = PLAN[effPlan(S.ws)] || PLAN.free;
  return `
  <div class="h-sec"><h1>${T("اسأل")} Bills Center</h1>${S.chat.length ? `<button class="btn ghost small" data-act="askclr">${T("محادثة جديدة")}</button>` : ''}</div>
  <p class="muted" style="margin-top:0">${T("اسأل بالعربي عن فواتيرك وعقودك ومصاريفك. الأرقام تنحسب بدقة من مستنداتك، مع روابط للمستندات.")}</p>
  <div class="chat">
    ${S.chat.map((c, i) => `<div class="msg me">${esc(c.q)}</div>
      <div class="msg bot ${c.err ? 'err' : ''}">${c.pending ? '<span class="typing"><i></i><i></i><i></i></span>' : esc(c.a).replace(/\n/g, '<br>')}
        ${c.refs && c.refs.length ? `<div class="refs">${c.refs.map(id => S.byId.get(id)).filter(Boolean).slice(0, 6).map(d => `<button class="chip" data-open="${d.id}">${esc((d.description || KIND[d.kind]).slice(0, 40))} · <bdi class="num">${fmtN(docAmount(d), d.currency)}</bdi></button>`).join('')}</div>` : ''}</div>`).join('')}
  </div>
  ${!S.chat.length ? `<div class="filters-row wrap">${ASK_EX.map(q => `<button class="chip" data-ex="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
  <form id="askf" class="askbar c3d"><input class="input" id="askq" maxlength="500" placeholder="${T("اكتب سؤالك…")}" autocomplete="off" ${!S.online ? 'disabled' : ''}>
    <button class="btn primary" type="submit" ${!S.online ? 'disabled' : ''}>${T("اسأل")}</button></form>
  <p class="meta">${T("كل سؤال ينحسب من رصيد القراءات")} (${S.usage} / ${lim[1]} ${T("هذا الشهر).")}${!S.online ? (" " + T("· يحتاج إنترنت")) : ''}</p>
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
  const item = { q, pending: true }, c0 = opCtx(), chat = S.chat;
  S.chat.push(item); render(true);
  const history = S.chat.filter(c => !c.pending && !c.err).slice(-3).map(c => ({ q: c.q, a: c.a }));
  let data, error;
  try { ({ data, error } = await sb.functions.invoke('ask', { body: { workspace_id: c0.ws, question: q, history } })); } catch (e) { error = e; }
  // 5.3.5: جواب متأخر بعد خروج أو تبديل مستخدم/مساحة: ما نعرضه ولا نعدّه على المساحة الجديدة
  if (!opAlive(c0) || S.chat !== chat) return;
  item.pending = false;
  if (error) {
    let m = T("تعذر الحصول على جواب، جرّب مرة ثانية");
    try { const j = await error.context.json(); m = j.error || m; } catch (e) {}
    if (!opAlive(c0)) return;
    item.a = m; item.err = true; logEvent('warn', 'ask', error.context && error.context.status, m);
  } else { item.a = data.answer; item.refs = data.refs || []; S.usage++; }
  if (S.view === 'ask') render(true);
}

/* ---------- التصدير للمحاسب ---------- */
VIEWS.export = () => {
  const years = [...new Set(S.docs.map(d => docDay(d).slice(0, 4)).filter(Boolean))].sort().reverse();
  if (!years.length) years.push(today().slice(0, 4));
  return `
  <h1>${T("تصدير للمحاسب")}</h1>
  <div class="panel c3d list-tight">
    <p style="margin:0">${T("ملف Excel فيه: كل المستندات بتفاصيلها، ملخص شهري للدخل والمصاريف والضريبة، وجدول الإيجارات.")}</p>
    <div class="field"><label>${T("السنة")}</label><select id="ey">${years.map(y => `<option ${y === (S.expY || today().slice(0, 4)) ? 'selected' : ''}>${y}</option>`).join('')}<option value="all" ${S.expY === 'all' ? 'selected' : ''}>${T("كل السنوات")}</option></select></div>
    <button class="btn primary" data-act="xlsx">${I.dl}${T("تنزيل ملف")} Excel</button>
    <p class="meta">${T("فيه بعد تقرير ضريبة المشتريات لكل ربع سنة، والفواتير اللي فيها ضريبة بدون رقم ضريبي.")}</p>
  </div>
  <div class="panel c3d list-tight">
    <strong>${T("مركز تحليل الضريبة")}</strong>
    <p style="margin:0">${T("الضريبة في كل فاتورة ومجموعها حسب الشهر أو الربع أو السنة، حسب المورد والخدمة والعقار، مع تنبيه للفواتير الناقصة.")}</p>
    <button class="btn" data-nav="vat">${T("افتح مركز الضريبة")}</button>
  </div>
  <div class="panel c3d list-tight">
    <strong>${T("لبرامج المحاسبة")}</strong>
    <p style="margin:0">${T("ملف CSV جاهز للاستيراد في QuickBooks وZoho Books وXero وأغلب البرامج.")}</p>
    <button class="btn" data-act="csv">${I.dl}${T("تنزيل")} CSV</button>
  </div>
  <p class="meta">${T("تقدر تضيف محاسبك كموظف بصلاحية «محاسب»: يشوف ويصدّر بدون ما يعدّل شي. من الإعدادات ← الموظفين.")}</p>
  ${bind(() => { $('#ey').onchange = e => { S.expY = e.target.value; }; $('[data-act=xlsx]').onclick = e => exportXlsx($('#ey').value, e.currentTarget); $('[data-act=csv]').onclick = () => exportCsv($('#ey').value); })}`;
};

/* ---------- مركز تحليل الضريبة ---------- */
// ضريبة المشتريات: فاتورة مشتريات (+)، إشعار دائن من المورد (−). المبيعات ما تدخل هنا
const vatSign = d => isCredit(d) ? -1 : d.direction === 'out' ? 1 : 0;
// تاريخ المستند الموحد لكل التقارير (مركز الضريبة، Excel، السداد): تاريخ المستند، وإلا الشهر، وإلا بداية العقد، وإلا تاريخ الإضافة
// 5.3.6: نفس قاعدة SQL (report_date): التواريخ المدنية (تاريخ المستند، الشهر، بداية العقد) تنقرا كما هي بدون تحويل منطقة زمنية؛
//   تاريخ الإضافة (طابع وقت) يتحول ليوم UTC أول، ما ينقص نصه (2026-01-01T01:00:00+04:00 = يوم 2025-12-31 UTC مثل SQL)
const civilDay = v => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || '')); return m ? m[1] : ''; };
const utcDay = v => { if (!v) return ''; const s = String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const t = Date.parse(s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')); return isNaN(t) ? civilDay(s) : new Date(t).toISOString().slice(0, 10); };
// ترتيب التصدير الموحد: تاريخ التقرير، وبعدين المعرّف (ثابت بين التشغيلات وما يعتمد على ترتيب التحميل)
const byDay = (a, b) => docDay(a).localeCompare(docDay(b)) || String(a.id || '').localeCompare(String(b.id || ''));
const docDay = d => civilDay(d.doc_date) || civilDay(d.bill_month) || civilDay(d.start_date) || utcDay(d.orig_created_at) || utcDay(d.created_at);
const normRef = s => String(s || '').toUpperCase().replace(/[^0-9A-Z\u0621-\u064A]/g, '');
// حالة السداد من اللي مكتوب فعلاً فقط، كل رقم لحاله (5.3.4):
//  - المدفوع مقدماً (paid_amount) والمستحق (balance_due) والتقريب (rounding_amount) كما في الفاتورة. المستحق = الإجمالي + التقريب − المدفوع.
//    إذا المدفوع ما مكتوب بس المستحق مكتوب: المدفوع المستنتج = الإجمالي + التقريب − المستحق (ينعامل مثل المكتوب).
//    إذا الاثنين مكتوبين وما يتطابقون (مثلاً 105 مدفوع 40 مستحق 5): «تعارض» ينعرض، ما نختار واحد بصمت.
//  - سندات الدفع المربوطة بنفس العملة لين تاريخ القطع. السند ما ينجمع مع المدفوع المكتوب إلا إذا عرفنا إنه دفعة مستقلة:
//    • ما فيه مدفوع مكتوب أو مستنتج ← السند دفعة مستقلة أكيد
//    • رقم السند = مرجع الدفعة المقدمة، أو المستخدم علّمه «نفس المدفوع مقدماً» ← نفس الدفعة، ما ينجمع.
//      إذا مبلغه أكبر من المكتوب (40 مكتوب وسند 60) الفرق 20 ما يختفي: ينعرض «غير مؤكد» مع تعارض
//    • المستخدم علّمه «دفعة مستقلة» ← ينجمع. إذا رقمه = مرجع الدفعة المقدمة لازم قرار صريح ثاني (extra_ref)، وإلا تعارض وما ينجمع
//    • سند «قد يكون مكرر» ما راجعه أحد ← غير مؤكد. غير كذا ← غير مؤكد. التاريخ وحده ما يحدد
//  - سند بعملة ثانية ما ينجمع أبداً، بس ينعرض كملاحظة
//  - المقارنات بدقة العملة (نصف أصغر وحدة: 0.0005 للريال العماني، 0.005 للريال السعودي)
//  - «رصيد الفاتورة» (left) = المستحق عليها بعد الدفعات المثبتة. «صافي الالتزام» (net) = رصيد الفاتورة − الإشعارات الدائنة المربوطة
//    + الإشعارات المدينة المربوطة، لين تاريخ القطع. الضريبة والتقارير تعرض الاثنين كل واحد لحاله
//  - آخر دفعة مثبتة (lastPay) غير آخر سند مشكوك فيه (lastDoubt)
//  إذا ما فيه شي مكتوب ولا سند: السداد «غير معروف».
const EPS = c => 0.5 * Math.pow(10, -DEC(c || DEF_CUR));
const roundCur = (v, c) => v == null ? null : +(+v).toFixed(DEC(c || DEF_CUR));
const maybeDup = r => !r.reviewed && (r.review_reasons || []).some(x => String(x).startsWith('قد يكون مكرر'));
// المدفوع المكتوب أو المستنتج من الفاتورة نفسها (بدون السندات)
function writtenPaid(d) {
  const cur = d.currency || DEF_CUR, due0 = roundCur(Math.abs(+d.amount) + (d.rounding_amount != null ? +d.rounding_amount : 0), cur);
  if (d.paid_amount != null) return { v: +d.paid_amount, src: 'paid' };
  if (d.balance_due != null) return { v: roundCur(due0 - +d.balance_due, cur), src: 'balance' };
  return { v: null, src: '' };
}
// دور السند في سداد فاتورته: extra (ينجمع) / same (نفس المكتوب) / doubt (ما تأكدنا) / role_ref (اختار مستقلة ورقمه نفس المرجع)
function receiptRole(r, d) {
  const w = writtenPaid(d), e = EPS(d.currency), pref = normRef(d.prepaid_ref), refHit = !!pref && normRef(r.doc_no) === pref;
  if (maybeDup(r)) return 'doubt';
  if (r.pay_role === 'extra_ref') return 'extra';
  if (r.pay_role === 'extra') return refHit && w.v > e ? 'role_ref' : 'extra';
  if (r.pay_role === 'prepaid' || refHit) return w.v > e ? 'same' : 'extra';
  return w.v > e ? 'doubt' : 'extra';
}
function payState(d, upTo) {
  const cur = d.currency || DEF_CUR, e = EPS(cur), R = v => roundCur(v, cur);
  const total = Math.abs(+d.amount), rnd = d.rounding_amount != null ? +d.rounding_amount : 0, due0 = R(total + rnd), invD = docDay(d);
  const inCut = !upTo || !invD || invD <= upTo;
  const conflicts = [];
  const w = inCut ? writtenPaid(d) : { v: null, src: '' };
  const written = w.v, wSrc = w.src;
  if (wSrc === 'paid' && d.balance_due != null && Math.abs(R(due0 - written) - +d.balance_due) > e) conflicts.push('balance');
  const linked = S.docs.filter(r => r.linked_id === d.id && curOk(r) && (!upTo || docDay(r) <= upTo));
  const recsAll = linked.filter(r => r.kind === 'receipt' && r.paid_amount != null);
  const otherCur = recsAll.filter(r => (r.currency || DEF_CUR) !== cur);
  const recs = recsAll.filter(r => (r.currency || DEF_CUR) === cur);
  let extra = 0, same = 0, doubt = 0; const payDays = [], doubtDays = [];
  for (const r of recs) {
    const a = +r.paid_amount, role = receiptRole(r, d);
    if (role === 'extra') { extra += a; payDays.push(docDay(r)); }
    else if (role === 'same') { same += a; payDays.push(docDay(r)); }
    else { doubt += a; doubtDays.push(docDay(r)); if (role === 'role_ref') conflicts.push('role_ref'); }
  }
  // «نفس الدفعة» بمبلغ أكبر من المكتوب: الفرق ما يختفي
  if (written != null && same - written > e) { doubt += same - written; conflicts.push('same_more'); }
  if (otherCur.length) conflicts.push('currency');
  // الإشعارات المربوطة (دائن ينقص، مدين يزيد) بنفس العملة
  const notes = linked.filter(c => c.kind === 'invoice' && (c.doc_subtype === 'credit_note' || c.doc_subtype === 'debit_note') && c.amount != null && (c.currency || DEF_CUR) === cur);
  const credit = R(notes.filter(c => c.doc_subtype === 'credit_note').reduce((m, c) => m + Math.abs(+c.amount), 0));
  const debit = R(notes.filter(c => c.doc_subtype === 'debit_note').reduce((m, c) => m + Math.abs(+c.amount), 0));
  const last = a => a.filter(Boolean).sort().pop() || null;
  if (written == null && !recs.length) return { known: false, paid: null, left: null, net: (credit || debit) ? R(due0 - credit + debit) : null, credit, debit, doubt: R(doubt), status: otherCur.length ? 'doubt' : 'unknown', lastPay: null, lastDoubt: last(doubtDays), source: '', conflicts, otherCur: otherCur.length };
  const paid = R((written || 0) + extra);
  // رصيد الفاتورة: إذا المستحق مكتوب ومتطابق وما فيه سندات مستقلة ناخذه كما هو (فيه التقريب)
  const left = wSrc && d.balance_due != null && !extra && !conflicts.includes('balance') ? R(+d.balance_due) : R(due0 - paid);
  const net = R(left - credit + debit);
  const status = left < -e ? 'over' : conflicts.some(c => c !== 'currency') ? 'conflict' : doubt > e && left > e ? 'doubt' : left <= e ? 'paid' : paid > e ? 'partial' : 'unpaid';
  const source = [written != null ? (wSrc === 'balance' ? 'balance' : 'invoice') : '', extra || same ? 'receipts' : ''].filter(Boolean).join('+');
  return { known: true, paid, left, net, credit, debit, doubt: R(doubt), rounding: rnd, status, lastPay: last(payDays), lastDoubt: last(doubtDays), source, conflicts, otherCur: otherCur.length };
}
const CONFLICT_AR = { balance: T("المستحق المكتوب ما يطابق الإجمالي ناقص المدفوع"), same_more: T("سند «نفس الدفعة» مبلغه أكبر من المدفوع المكتوب"),
  role_ref: T("سند علّمته «مستقلة» ورقمه نفس مرجع الدفعة المقدمة: أكّد القرار"), currency: T("فيه سند بعملة ثانية ما انحسب") };
// الضريبة المقابلة للمدفوع: تقديرية بنسبة المدفوع (مو مثبتة)
const vatOnPaid = r => r.ps.known && r.vat != null && r.total ? r.vat * Math.min(1, Math.max(0, r.paid) / r.total) : null;
const cutoff = to => (to && to < today() ? to : today());
const PAYST = { paid: T("مدفوعة"), partial: T("مدفوعة جزئياً"), unpaid: T("غير مدفوعة"), over: T("مدفوع أكثر من الفاتورة"), unknown: T("السداد غير معروف"), doubt: T("فيه دفعة ما تأكدنا منها"), conflict: T("أرقام السداد متعارضة") };
function vatRows(docs, upTo) {
  return docs.filter(d => curOk(d) && !isPayment(d) && (d.kind === 'invoice' || d.vat_amount != null) && d.amount != null && (d.direction === 'out' || isCredit(d))).map(d => {
    const sg = vatSign(d) || 1, vat = d.vat_amount != null ? Math.abs(+d.vat_amount) : null;
    const total = Math.abs(+d.amount);
    const net = d.net_amount != null ? Math.abs(+d.net_amount) : vat != null ? total - vat : null;
    const rate = vat != null && net > 0 ? Math.round(vat / net * 1000) / 10 : null;
    const ps = isCredit(d) ? { known: false, paid: null, left: null, status: 'credit', lastPay: null } : payState(d, upTo);
    const paid = ps.paid, left = ps.left;
    const warn = [];
    if (ps.status === 'over') warn.push(T("مدفوع أكثر من الفاتورة"));
    for (const c of ps.conflicts || []) warn.push(CONFLICT_AR[c]);
    if (vat == null) warn.push(T("ما فيها مبلغ ضريبة"));
    if (vat && !d.vat_no) warn.push(T("ضريبة بدون رقم ضريبي"));
    if (d.net_amount != null && vat != null && amtDiff(Math.abs(+d.net_amount) + vat, total, d.currency || DEF_CUR)) warn.push(T("المجموع ما يطابق"));
    if (rate != null && ![0, 5, 10, 15].some(r => Math.abs(rate - r) <= 0.2)) warn.push(T("نسبة غير معتادة"));
    return { d, sg, net, vat, rate, total, paid, left, ps, cur: d.currency || DEF_CUR, warn };
  });
}
const vatXlsxRow = r => ({ 'التاريخ': docDay(r.d), 'النوع': SUBTYPE[r.d.doc_subtype] || KIND[r.d.kind], 'المورد': r.d.party || '',
  'الرقم الضريبي': r.d.vat_no || '', 'رقم الفاتورة': r.d.doc_no || '', 'العملة': r.cur, 'قبل الضريبة': r.net == null ? null : r.sg * r.net,
  'النسبة %': r.rate, 'الضريبة': r.vat == null ? null : r.sg * r.vat, 'الإجمالي': r.sg * r.total, 'حالة السداد': r.ps.status === 'credit' ? T("مرتجع") : PAYST[r.ps.status], 'المدفوع المثبت': r.paid, 'المتبقي': r.left, 'إشعارات دائنة مربوطة': r.ps.credit || null, 'إشعارات مدينة مربوطة': r.ps.debit || null, 'صافي الالتزام': r.ps.status === 'credit' ? null : r.ps.net, 'آخر دفعة مثبتة': r.ps.lastPay || '', 'آخر سند غير مؤكد': r.ps.lastDoubt || '',
  'دفعات غير مؤكدة': r.ps.doubt ? roundCur(r.ps.doubt, r.cur) : null, 'التقريب': r.ps.rounding ? r.ps.rounding : null,
  'مصدر السداد': r.ps.source === 'invoice' ? T("مكتوب في الفاتورة") : r.ps.source === 'balance' ? T("مستنتج من المستحق المكتوب") : r.ps.source === 'receipts' ? T("سندات مربوطة") : r.ps.source ? T("الفاتورة + سندات") : T("غير معروف"),
  'ضريبة المدفوع (تقديري)': r.ps.status === 'credit' ? null : vatOnPaid(r) == null ? null : roundCur(vatOnPaid(r), r.cur),
  'الخدمة': docSvcName(r.d), 'العقار / الوحدة': unitName(r.d.unit_id) || '', 'ملاحظات': r.warn.join('، ') });
function vatPeriod() {
  const p = S.vat || (S.vat = { mode: 'q', y: today().slice(0, 4), q: Math.floor((+today().slice(5, 7) - 1) / 3) + 1, m: today().slice(0, 7), from: '', to: '', q2: '', cur: '' });
  if (p.mode === 'y') return [p.y + '-01-01', p.y + '-12-31'];
  if (p.mode === 'm') return [p.m + '-01', p.m + '-31'];
  if (p.mode === 'c') return [p.from || '0000', p.to || '9999'];
  const s0 = String((p.q - 1) * 3 + 1).padStart(2, '0'), e0 = String(p.q * 3).padStart(2, '0');
  return [`${p.y}-${s0}-01`, `${p.y}-${e0}-31`];
}
VIEWS.vat = () => {
  const [from, to] = vatPeriod(); const p = S.vat;
  const inP = d => { const dt = docDay(d); return dt && dt >= from && dt <= to; };
  let rows = vatRows(S.docs.filter(inP), cutoff(to));
  const curs = [...new Set(rows.map(r => r.cur))].sort();
  if (p.cur && curs.includes(p.cur)) rows = rows.filter(r => r.cur === p.cur);
  const q = (p.q2 || '').trim().toLowerCase();
  if (q) rows = rows.filter(r => [r.d.party, r.d.vat_no, r.d.doc_no, r.d.description].some(x => String(x || '').toLowerCase().includes(q)));
  rows.sort((a, b) => docDay(b.d).localeCompare(docDay(a.d)));
  // المجاميع لكل عملة لحالها
  const tot = {};
  for (const r of rows) { const t = tot[r.cur] || (tot[r.cur] = { n: 0, net: 0, vat: 0, total: 0, credVat: 0, vatPaid: 0, knownN: 0, knownVat: 0, unkN: 0, unkVat: 0, warn: 0 });
    t.n++; t.net += r.sg * (r.net || 0); t.vat += r.sg * (r.vat || 0); t.total += r.sg * r.total; if (r.warn.length) t.warn++;
    if (r.sg < 0) { t.credVat += r.vat || 0; continue; }
    // الضريبة على المدفوع المثبت فقط، بنسبة المدفوع من الإجمالي (تقديري). السداد غير المعروف ينعرض لحاله، وما ينحسب مدفوع
    if (!r.ps.known) { t.unkN++; t.unkVat += r.vat || 0; }
    else { t.knownN++; t.knownVat += r.vat || 0; t.vatPaid += vatOnPaid(r) || 0; } }
  const by = (key, label) => { const m = new Map(); for (const r of rows) { const k = (key(r) || T("غير محدد")) + '|' + r.cur; const v = m.get(k) || 0; m.set(k, v + r.sg * (r.vat || 0)); }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `<div class="bar-row"><span>${esc(k.split('|')[0])}</span><bdi class="num">${fmtN(v, k.split('|')[1])} ${CUR_AR[k.split('|')[1]] || ''}</bdi></div>`).join('') || `<p class="muted">${label}</p>`; };
  const years = yearsList();
  return `
  <div class="crumbs"><button data-nav="export">${T("التقارير")}</button><span>›</span><span>${T("مركز الضريبة")}</span></div>
  <h1>${T("مركز تحليل الضريبة")}</h1>
  <p class="meta">${T("ضريبة المشتريات المسجلة في فواتيرك. للمتابعة والتجهيز للمحاسب فقط: مو إقرار ضريبي رسمي، وما يعني إن المبلغ قابل للاسترداد.")}</p>
  <div class="panel c3d list-tight" id="vatf">
    <div class="filters-row wrap">${[['m', T("شهر")], ['q', T("ربع سنة")], ['y', T("سنة")], ['c', T("فترة")]].map(([k, l]) => `<button class="chip" data-vm="${k}" aria-pressed="${p.mode === k}">${l}</button>`).join('')}</div>
    <div class="fields">
      ${p.mode !== 'm' && p.mode !== 'c' ? `<div class="field"><label>${T("السنة")}</label><select id="vy">${years.map(y => `<option ${y === p.y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>` : ''}
      ${p.mode === 'q' ? `<div class="field"><label>${T("الربع")}</label><select id="vq">${[1, 2, 3, 4].map(n => `<option value="${n}" ${n === +p.q ? 'selected' : ''}>Q${n}</option>`).join('')}</select></div>` : ''}
      ${p.mode === 'm' ? `<div class="field"><label>${T("الشهر")}</label><input id="vmo" type="month" value="${p.m}"></div>` : ''}
      ${p.mode === 'c' ? `<div class="field"><label>${T("من")}</label><input id="vfr" type="date" value="${p.from}"></div><div class="field"><label>${T("إلى")}</label><input id="vto" type="date" value="${p.to}"></div>` : ''}
      ${curs.length > 1 ? `<div class="field"><label>${T("العملة")}</label><select id="vcur"><option value="">${T("كل العملات")}</option>${curs.map(c => `<option ${c === p.cur ? 'selected' : ''}>${c}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>${T("بحث")}</label><input id="vsq" value="${esc(p.q2 || '')}" placeholder="${T("المورد، الرقم الضريبي، رقم الفاتورة")}"></div>
    </div></div>
  ${Object.keys(tot).length ? Object.entries(tot).map(([c, t]) => `<div class="kpis" data-vatcur="${c}">
    <div class="kpi c3d"><div class="v num">${fmtN(t.net, c)}</div><div class="l">${T("قبل الضريبة")} (${CUR_AR[c] || c})</div></div>
    <div class="kpi c3d"><div class="v num" data-vattotal>${fmtN(t.vat, c)}</div><div class="l">${T("ضريبة مسجلة في الفواتير")}</div></div>
    <div class="kpi c3d"><div class="v num">${fmtN(t.total, c)}</div><div class="l">${T("الإجمالي شامل الضريبة")}</div></div>
    <div class="kpi c3d"><div class="v num" data-vatpaid>${fmtN(t.vatPaid, c)}</div><div class="l">${T("ضريبة تقابل المدفوع المثبت (تقديري)")} · ${t.knownN} ${T("فاتورة سدادها مثبت")}</div></div>
    ${t.credVat ? `<div class="kpi c3d"><div class="v num" data-vatcredit>${fmtN(-t.credVat, c)}</div><div class="l">${T("منها مرتجعات (إشعارات دائنة)")}</div></div>` : ''}
    ${t.unkN ? `<div class="kpi c3d"><div class="v num" data-vatunknown>${fmtN(t.unkVat, c)}</div><div class="l">${t.unkN} ${T("فاتورة سدادها غير معروف: ضريبتها ما انحسبت مدفوعة")}</div></div>` : ''}</div>
    ${t.warn ? `<p class="meta"><span class="tag warn">${t.warn}</span> ${T("فواتير تحتاج انتباه (رقم ضريبي ناقص، ضريبة ناقصة، أو أرقام متعارضة)")}</p>` : ''}`).join('')
    : `<div class="empty c3d"><strong>${T("ما فيه فواتير مشتريات في هذي الفترة")}</strong></div>`}
  ${rows.length ? `<div class="h-sec"><h2>${T("حسب المورد")}</h2></div><div class="panel c3d"><div class="bars">${by(r => r.d.party, '')}</div></div>
  <div class="h-sec"><h2>${T("حسب الخدمة والعقار")}</h2></div><div class="panel c3d"><div class="bars">${by(r => docSvcName(r.d) + (r.d.unit_id ? ' · ' + unitName(r.d.unit_id) : ''), '')}</div></div>
  <div class="h-sec"><h2>${T("كل فاتورة")}</h2><button class="btn small" data-act="vatx">${I.dl}Excel</button></div>
  <div class="c3d table-wrap"><table class="t" id="vatt"><thead><tr><th>${T("التاريخ")}</th><th>${T("المورد")}</th><th>${T("الرقم الضريبي")}</th><th>${T("قبل الضريبة")}</th><th>%</th><th>${T("الضريبة")}</th><th>${T("الإجمالي")}</th><th>${T("السداد")}</th><th>${T("المدفوع")}</th><th>${T("المتبقي")}</th><th></th></tr></thead><tbody>
  ${rows.slice(0, 300).map(r => `<tr data-open="${r.d.id}" data-no="${esc(r.d.doc_no || '')}" class="${r.warn.length ? 'warnrow' : ''}"><td>${fmtD(docDay(r.d))}${isCredit(r.d) ? ` <span class="tag">${T("مرتجع")}</span>` : ''}</td><td>${esc(r.d.party || '—')}</td><td><bdi>${esc(r.d.vat_no || '—')}</bdi></td>
    <td class="num">${r.net == null ? '—' : fmtN(r.sg * r.net, r.cur)}</td><td class="num">${r.rate == null ? '—' : r.rate}</td><td class="num">${r.vat == null ? '—' : fmtN(r.sg * r.vat, r.cur)}</td>
    <td class="num">${fmtN(r.sg * r.total, r.cur)} <small>${CUR_AR[r.cur] || r.cur}</small></td><td data-pay="${r.ps.status}">${r.ps.status === 'credit' ? '—' : esc(PAYST[r.ps.status])}${r.ps.doubt ? ` <small data-doubt="${r.ps.doubt.toFixed(3)}">(${fmtN(r.ps.doubt, r.cur)} ${T("غير مؤكدة")})</small>` : ''}</td><td class="num">${r.paid == null ? '—' : fmtN(r.paid, r.cur)}</td><td class="num">${r.left == null ? '—' : fmtN(r.left, r.cur)}</td>
    <td>${r.warn.map(w => `<span class="tag warn">${esc(w)}</span>`).join(' ')}</td></tr>`).join('')}</tbody></table></div>
  ${rows.length > 300 ? `<p class="meta">${T("يظهر أول 300 فاتورة؛ ملف Excel فيه الكل")} (${rows.length})</p>` : ''}` : ''}
  <p class="meta">${T("المدفوع المثبت = «المدفوع مقدماً» المكتوب في الفاتورة (أو الإجمالي + التقريب − المتبقي)، زائد سندات الدفع المربوطة فيها بنفس العملة وبتاريخ قبل نهاية الفترة (أو اليوم). إذا الفاتورة فيها مدفوع مقدماً، السند ما ينجمع إلا إذا علّمته «دفعة مستقلة»؛ وإذا رقمه نفس مرجع الدفعة المقدمة أو علّمته «نفس المدفوع مقدماً» ما ينجمع. غير كذا ينعرض «غير مؤكد» لحاله وما ندخله في المثبت. إذا ما فيه شي مكتوب، السداد «غير معروف». الضريبة على المدفوع تقديرية بنفس نسبة المدفوع. الفواتير اللي عملتها غير مؤكدة ما تدخل.")}</p>
  ${bind(() => {
    $$('[data-vm]').forEach(b => b.onclick = () => { S.vat.mode = b.dataset.vm; render(true); });
    const on = (id, k, f = v => v) => { const e = $('#' + id); if (e) e.onchange = () => { S.vat[k] = f(e.value); render(true); }; };
    on('vy', 'y'); on('vq', 'q', Number); on('vmo', 'm'); on('vfr', 'from'); on('vto', 'to'); on('vcur', 'cur'); on('vsq', 'q2');
    $$('#vatt [data-open]').forEach(t => t.onclick = () => openDoc(t.dataset.open));
    const x = $('[data-act=vatx]'); if (x) x.onclick = () => exportVat(rows, from, to);
  })}`;
};
function exportVat(rows, from, to) {
  if (!window.XLSX) { toast(T("مكتبة Excel ما تحملت، حدّث الصفحة")); return; }
  const wb = XLSX.utils.book_new(); wb.Workbook = { Views: [{ RTL: ['ar', 'ur', 'fa'].includes(T.lang()) }] };
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows.map(vatXlsxRow) : [{ '': T("لا يوجد") }]), T("الضريبة لكل فاتورة"));
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  saveBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `vat-${from}_${to}.xlsx`);
}
function exportCsv(year) {
  const inY = d => year === 'all' || docDay(d).startsWith(year);
  // العملة غير المؤكدة ما تطلع للمحاسب لين تتأكد. المرتجع بالسالب
  const skipped = S.docs.filter(d => inY(d) && !curOk(d)).length;
  const docs = S.docs.filter(d => inY(d) && money(d) != null)
    .sort(byDay);
  const rows = [['Date', 'Type', 'Contact', 'Description', 'Reference', 'Category', 'Amount', 'Tax', 'Net', 'Currency', 'Tax Number']]
    .concat(docs.map(d => { const a = money(d); const t = d.vat_amount != null ? (isCredit(d) ? -1 : 1) * Math.abs(+d.vat_amount) : 0; const dec = DEC(d.currency);
      return [docDay(d), isCredit(d) ? 'Credit note' : d.direction === 'in' ? 'Income' : 'Expense', d.party || d.tenant || '', d.description || KIND[d.kind], d.doc_no || d.contract_no || '',
        docSvcName(d), a.toFixed(dec), t.toFixed(dec), (a - t).toFixed(dec), d.currency, d.vat_no || '']; }));
  saveBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), `daftar-${year}.csv`);
  toast(`${T("انحفظ")} ${docs.length} ${T("سطر")} ✓` + (skipped ? ` · ${skipped} ${T("عملتها غير مؤكدة ما طلعت")}` : ''));
}
async function exportXlsx(year, btn) {
  if (!window.XLSX) { toast(T("مكتبة Excel ما تحملت، حدّث الصفحة")); return; }
  btn.disabled = true;
  try {
    const inY = d => year === 'all' || docDay(d).startsWith(year);
    const docs = S.docs.filter(inY).sort(byDay);
    const n = v => v == null ? null : +v;
    const rows = docs.map(d => ({
      'النوع': KIND[d.kind], 'يُحسب كـ': DIR[d.direction], 'تاريخ التقرير': docDay(d), 'التاريخ': d.doc_date || '', 'الشهر': d.bill_month ? d.bill_month.slice(0, 7) : '',
      'الوصف': d.description || '', 'الجهة': d.party || '', 'رقم المستند': d.doc_no || '', 'المبلغ': n(docAmount(d) == null ? null : (isCredit(d) ? -Math.abs(+docAmount(d)) : docAmount(d))), 'العملة': d.currency,
      'العملة مؤكدة': curOk(d) ? T("نعم") : T("لا، ما دخلت المجاميع"), 'يدخل المجاميع': money(d) != null ? T("نعم") : isPayment(d) ? T("لا، دفعة لمستند مربوط") : T("لا"), 'نوع الفاتورة': SUBTYPE[d.doc_subtype] || '',
      'الضريبة': n(d.vat_amount == null ? null : (isCredit(d) ? -Math.abs(+d.vat_amount) : d.vat_amount)), 'الرقم الضريبي': d.vat_no || '', 'رقم الحساب': d.account_no || '', 'رقم العقد': d.contract_no || '',
      'المستأجر': d.tenant || '', 'العقار / الوحدة': unitName(d.unit_id) || d.property_text || '', 'يحتاج مراجعة': d.needs_review ? T("نعم") : '', 'ملاحظة': d.note || ''
    }));
    const mon = new Map();
    for (const d of docs) {
      const a = money(d); const dt = docDay(d); if (!dt || a == null) continue;
      // كل عملة في سطر لحالها. المرتجع ينقص المصاريف والضريبة، مو دخل
      const k = dt.slice(0, 7) + '|' + (d.currency || DEF_CUR); const r = mon.get(k) || { in: 0, out: 0, vat: 0 };
      r[d.direction] += a; if (d.vat_amount && vatSign(d)) r.vat += vatSign(d) * Math.abs(+d.vat_amount); mon.set(k, r);
    }
    const sum = [...mon].sort().map(([k, r]) => ({ 'الشهر': k.split('|')[0], 'العملة': k.split('|')[1], 'الدخل': +r.in.toFixed(3), 'المصاريف': +r.out.toFixed(3), 'الصافي': +(r.in - r.out).toFixed(3), 'ضريبة المشتريات': +r.vat.toFixed(3) }));
    // جدول الإيجار كما كان في نهاية السنة المختارة (أو اليوم)، كل الصفوف بدون حد
    const asOf = year === 'all' || year >= today().slice(0, 4) ? today() : year + '-12-31';
    let rentRows, rentNote = '';
    try { rentRows = await fetchAll(() => sb.rpc('rent_schedule_asof', { p_ws: S.ws.id, p_date: asOf }).order('lease_id').order('installment')); }
    catch (e) {
      if (!missingCol(e)) throw e;
      // النسخة القديمة من قاعدة البيانات: الجدول الحالي صحيح لتاريخ اليوم فقط. للتاريخ السابق ما نطلع أرقام غلط
      if (asOf === today()) rentRows = await fetchAll(() => sb.from('rent_schedule').select('lease_id,tenant,contract_no,unit_id,installment,due_date,monthly_rent,paid_amount,status').eq('workspace_id', S.ws.id).order('lease_id').order('installment'));
      else { rentRows = []; rentNote = T("جدول الإيجار في تاريخ سابق غير متوفر في هذي النسخة، فما طلعناه عشان ما تكون الأرقام غلط"); }
    }
    const ST = { paid: T("مدفوع"), late: T("متأخر"), partial: T("جزئي"), upcoming: T("قادم"), cancelled: T("ملغي") };
    const rent = rentRows.filter(r => year === 'all' || r.due_date.startsWith(year)).map(r => ({
      'المستأجر': r.tenant || '', 'رقم العقد': r.contract_no || '', 'الوحدة': unitName(r.unit_id), 'القسط': r.installment, 'الاستحقاق': r.due_date,
      'الإيجار': n(r.monthly_rent), 'المدفوع': n(r.paid_amount), 'المتبقي': +(r.monthly_rent - r.paid_amount).toFixed(3), 'العملة': r.currency || '', 'الحالة': ST[r.status], 'كما في تاريخ': asOf }));
    const qm = new Map();
    for (const d of docs) {
      if (d.direction !== 'out') continue; const dt = docDay(d); const a = money(d); if (!dt || a == null) continue;
      const k = dt.slice(0, 4) + (" " + T("- الربع") + " ") + (Math.floor((+dt.slice(5, 7) - 1) / 3) + 1) + '|' + (d.currency || DEF_CUR);
      const r = qm.get(k) || { n: 0, tot: 0, vat: 0, nv: 0, miss: 0 };
      r.n++; r.tot += a; if (d.vat_amount) { r.vat += vatSign(d) * Math.abs(+d.vat_amount); r.nv++; if (!d.vat_no) r.miss++; } qm.set(k, r);
    }
    const vatQ = [...qm].sort().map(([k, r]) => ({ 'الفترة': k.split('|')[0], 'العملة': k.split('|')[1], 'عدد المشتريات': r.n, 'إجمالي المشتريات': +r.tot.toFixed(3), 'ضريبة المشتريات': +r.vat.toFixed(3), 'فواتير فيها ضريبة': r.nv, 'ضريبة بدون رقم ضريبي': r.miss }));
    const vatMiss = docs.filter(d => d.vat_amount && !d.vat_no).map(d => ({ 'التاريخ': docDay(d), 'الجهة': d.party || '', 'الوصف': d.description || '', 'المبلغ': n(docAmount(d)), 'الضريبة': n(d.vat_amount) }));
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    const add = (data, name, empty) => { const sh = XLSX.utils.json_to_sheet(data.length ? data : [{ '': empty }]); XLSX.utils.book_append_sheet(wb, sh, name); };
    add(sum, T("الملخص الشهري"), T("لا يوجد"));
    add(rows, T("المستندات"), T("لا يوجد"));
    add(rent, T("الإيجارات"), rentNote || T("لا توجد عقود"));
    add(vatQ, T("الضريبة ربع سنوي"), T("لا يوجد"));
    add(vatMiss, T("ضريبة بدون رقم ضريبي"), T("كل الفواتير سليمة ✓"));
    // تاريخ القطع: نهاية السنة المختارة (أو اليوم إذا السنة ما خلصت)؛ أي دفعة بعده ما تنحسب
    const payCut = cutoff(year === 'all' ? '' : year + '-12-31');
    add(vatRows(docs, payCut).map(vatXlsxRow), T("الضريبة لكل فاتورة") , T("لا يوجد"));
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const url = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url; a.download = `daftar-${year === 'all' ? 'all' : year}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(T("تم تجهيز الملف ✓"));
  } catch (e) { toast(errMsg(e)); }
  btn.disabled = false;
}

/* ---------- المزيد: الحساب والأعضاء ---------- */
async function loadMembers() {
  if (!S.ws) return;
  const ws = S.ws.id, c0 = opCtx();
  const x = S.v42 ? ',perms' : '';
  const [m, i, w] = await Promise.all([
    sb.from('members').select('user_id,role,email,display_name,created_at' + x).eq('workspace_id', ws).order('created_at'),
    isOwner() ? sb.from('invites').select('id,email,role,token,created_at,accepted_at' + (S.v42 ? ',perms,display_name' : '')).eq('workspace_id', ws).is('accepted_at', null).order('created_at') : Promise.resolve({ data: [] }),
    sb.from('workspaces').select('*').eq('id', ws).maybeSingle()
  ]);
  // نتيجة متأخرة بعد خروج أو تبديل مستخدم أو مساحة: نتجاهلها
  if (!opAlive(c0)) return;
  const me = (m.data || []).find(r => r.user_id === S.user.id);
  if (me) { S.role = me.role; S.perms = me.perms || null; }
  if (w.data) Object.assign(S.ws, w.data);
  S.members = m.data || []; S.invites = i.data || []; S.membersFor = ws;
  if (S.view === 'more' || S.view === 'home') render(true);
}
async function loadMoreExtras() {
  const c0 = opCtx();
  const [s, w, ad] = await Promise.all([sb.rpc('my_workspaces_summary'), sb.from('wa_links').select('phone,workspace_id,user_id,created_at'), sb.rpc('is_platform_admin')]);
  if (!opAlive(c0)) return;
  S.isAdmin = !ad.error && ad.data === true;
  if (!s.error) S.wsSum = s.data;
  if (!w.error) S.waLinks = w.data;
  if (S.view === 'more') render(true);
}
VIEWS.more = () => {
  const plan = PLAN[effPlan(S.ws)] || PLAN.free;
  const inviteUrl = t => location.origin + location.pathname + '#join=' + t;
  return `
  <h1>${T("الإعدادات")}</h1>
  <div class="panel c3d list-tight">
    <div class="flex"><div class="grow"><strong>${esc(S.ws.name)}</strong><div class="meta">${T("صلاحيتك")}: ${S.role === 'owner' ? T("مالك") : esc(permSummary({ role: S.role, perms: S.perms }))} · ${T("الخطة")}: ${plan[0]} (${plan[1]} ${T("قراءة شهرياً، حتى")} ${plan[2]} ${T("مستخدم)")}</div></div>
      ${isOwner() ? `<button class="btn small" data-act="rename">${T("تغيير الاسم")}</button>` : ''}</div>
    <div class="usage"><div class="flex"><span class="grow">${T("القراءات هذا الشهر")}</span><bdi class="num">${S.usage} / ${plan[1]}</bdi></div><div class="progress"><i style="width:${Math.min(100, S.usage / plan[1] * 100)}%"></i></div></div>
  </div>
  ${trialDays(S.ws) > 0 ? `<div class="banner ok-b">🎁 ${T("تجربتك المجانية شغالة: باقي")} <strong>${trialDays(S.ws)} ${T("يوم")}</strong> ${T("بكل ميزات الخطة الاحترافية.")}</div>` : ''}
  <div class="h-sec"><h2>${T("الخدمات")}</h2><button class="btn small" data-act="svcedit">${isOwner() ? T("تعديل وإضافة") : T("عرض")}</button></div>
  <div class="panel c3d"><div class="filters-row wrap" style="margin:0">${svcTiles().map(t => `<span class="chip ${t.key.startsWith('cat:') ? 'cat' : 'on'}">${esc(t.name)}</span>`).join('')}</div></div>
  <div class="h-sec"><h2>${T("الموظفين والصلاحيات")}</h2></div>
  <div class="rows c3d">${(S.membersFor === S.ws.id ? S.members : []).map(m => `<div class="user-row"><span class="avatar">${esc((m.display_name || m.email || '?')[0].toUpperCase())}</span>
      <div class="grow"><div><bdi>${esc(m.display_name || m.email || '')}</bdi>${m.user_id === S.user.id ? ` <span class="tag t">${T("أنت")}</span>` : ''}</div>
      <div class="role">${m.role === 'owner' ? T("مالك · كل الصلاحيات") : esc(permSummary(m))}</div></div>
      ${isOwner() && m.user_id !== S.user.id ? `<button class="btn small" data-perm="${m.user_id}">${T("الصلاحيات")}</button>` : ''}</div>`).join('') || '<div class="skeleton"></div>'}</div>
  ${isOwner() && S.membersFor === S.ws.id ? `
  <div class="panel c3d list-tight"><strong class="flex" style="gap:8px"><span style="width:22px;height:22px;display:inline-flex">${I.users}</span> ${T("أضف موظف")}</strong>
    <p class="meta" style="margin:0">${T("اكتب اسمه وبريده وحدد وش يقدر يسوي. بيوصله رابط، يفتحه ويدخل ببريده، ويشتغل على طول بالصلاحيات اللي حددتها.")}</p>
    <button class="btn primary" data-act="addstaff">${I.plus}${T("موظف جديد")}</button>
    <p class="meta">${T("خطتك تسمح بـ")} ${plan[2]} ${plan[2] === 1 ? T("مستخدم (أنت فقط). رقّي الخطة عشان تضيف موظفين.") : T("مستخدمين.")}</p>
    ${S.invites.map(i => `<div class="list-tight" style="border-top:1px solid var(--line);padding-top:10px"><div class="flex"><span class="grow"><bdi>${esc(i.display_name || i.email)}</bdi> · ${esc(permSummary(i))} · ${T("بانتظار الدخول")}</span>
      <button class="btn small" data-share="${i.token}">${T("مشاركة")}</button><button class="btn small ghost" data-unv="${i.id}">${T("إلغاء")}</button></div>
      <div class="linkbox">${esc(inviteUrl(i.token))}</div></div>`).join('')}
  </div>` : ''}
  <div class="h-sec"><h2>${S.wss.some(w => w.plan === 'office') ? T("عملائي ومساحاتي") : T("مساحاتي")}</h2><button class="btn small" data-act="newws">${I.plus}${T("مساحة جديدة")}</button></div>
  ${S.wss.some(w => w.plan === 'office') ? `<p class="meta" style="margin-top:0">${T("خطة المكاتب: سوِّ مساحة لكل عميل، وادعه بصلاحية «محرر» عشان يرفع فواتيره من جواله. كل عميل منفصل عن الثاني.")}</p>` : ''}
  <div class="rows c3d">${S.wss.map(w => { const s = (S.wsSum || []).find(x => x.id === w.id); return `<button class="row" data-ws="${w.id}" style="min-height:56px"><span class="r-main"><span class="r-desc">${esc(w.name)}</span>
    <span class="r-meta">${ROLE[w.role]}${s ? ` · ${s.docs} ${T("مستند")}${s.review ? ` · <span class="tag warn">${s.review} ${T("مراجعة")}</span>` : ''}${s.alerts ? ` · <span class="tag warn">${s.alerts} ${T("تنبيه")}</span>` : ''}${s.last_at ? ` · ${T("آخر رفع")} ${fmtD(s.last_at.slice(0, 10))}` : ''}` : ''}</span></span>${w.id === S.ws.id ? `<span class="chip ok">${T("مفتوحة")}</span>` : ''}</button>`; }).join('')}</div>
  ${can('upload') ? `<div class="h-sec"><h2>${T("واتساب")}</h2></div>
  <div class="panel c3d list-tight wa-panel">
    <div class="flex"><span class="wa-ic" aria-hidden="true">💬</span><p class="grow" style="margin:0">${T("أضف رقم الواتساب حقك، وأرسل صورة أي فاتورة لرقم Bills Center. نقرأها ونحفظها هنا في خدمتها الصحيحة بكل تفاصيلها، وتظهر في اللوحة مباشرة.")}</p></div>
    ${(S.waLinks || []).filter(l => l.workspace_id === S.ws.id).map(l => { const mm = S.members.find(x => x.user_id === l.user_id); return `<div class="flex wa-num"><span class="grow"><bdi dir="ltr">+${esc(l.phone)}</bdi>${mm && l.user_id !== S.user.id ? ' · ' + esc(mm.display_name || mm.email) : ''} <span class="tag ok">${T("مربوط")} ✓</span></span><button class="btn small ghost" data-wax="${esc(l.phone)}">${T("فك الربط")}</button></div>`; }).join('')}
    <form id="waf" class="addcat"><select class="input" id="wacc" dir="ltr" aria-label="${T("مفتاح الدولة")}" style="flex:0 0 auto;width:auto">${WA_CC.map(([c, f]) => `<option value="${c}" ${c === waDefCC() ? 'selected' : ''}>${f} +${c}</option>`).join('')}</select><input class="input" id="waph" type="tel" inputmode="tel" dir="ltr" autocomplete="tel" placeholder="${esc(WA_HINT[waDefCC()] || '')}" maxlength="20"><button class="btn primary" type="submit">${T("ربط الرقم")}</button></form>
    ${CFG.WA_NUMBER ? '' : `<p class="meta" style="margin:0">${T("رقم Bills Center الرسمي على الواتساب قيد التفعيل؛ بنفتح الربط أول ما يجهز.")}</p>`}
    <div id="wabox">${waBox()}</div>
    <p class="meta" style="margin:0">${T("نصيحة: اكتب اسم الخدمة مع الصورة (مثل «صيانة») وتنحفظ تحتها.")}</p>
  </div>` : ''}
  <div class="h-sec"><h2>${T("الخطط والأسعار")}</h2></div>
  ${plansHtml()}
  <div class="h-sec"><h2>🔒 ${T("خصوصيتك وبياناتك")}</h2></div>
  <div class="panel c3d list-tight">
    <div><strong>${T("مين يقدر يشوف")} «${esc(S.ws.name)}»؟</strong>
      <p class="meta" style="margin:2px 0 0">${(S.membersFor === S.ws.id ? S.members : []).map(m => `${esc(m.display_name || m.email || '')} (${m.role === 'owner' ? T("مالك") : esc(permSummary(m))})`).join('، ') || '…'}. ${T("ما فيه أي أحد ثاني.")}</p></div>
    ${(S.waLinks || []).some(l => l.workspace_id === S.ws.id) ? `<div><strong>${T("أرقام واتساب ترسل لهذي المساحة")}</strong><p class="meta" style="margin:2px 0 0" dir="ltr">${(S.waLinks || []).filter(l => l.workspace_id === S.ws.id).map(l => '+' + esc(l.phone)).join('، ')}</p></div>` : ''}
    <ul class="priv-list">
      <li>${T("كل مساحة معزولة داخل قاعدة البيانات نفسها، والصلاحيات محمية هناك، مو بس في الشاشة.")}</li>
      <li>${T("صور الفواتير خاصة، وتنفتح برابط مؤقت يخلص بعد 15 دقيقة.")}</li>
      <li>${T("الخوادم: Supabase على Amazon (مومباي)، والبيانات مشفرة وهي محفوظة وهي تنتقل.")}</li>
      <li>${T("القراءة الذكية عن طريق Anthropic، وبياناتك ما تُستخدم في تدريب النماذج.")}</li>
    </ul>
    ${S.v53 && can('edit') ? `<div id="legacycur"></div>` : ''}
    <div class="actions-row" style="margin:0"><button class="btn" data-act="backup">${I.dl}${T("نسخة كاملة مع الصور")}</button><button class="btn" data-act="signoutall">${T("تسجيل خروج من كل الأجهزة")}</button></div>
    <p class="meta">${T("النسخة الكاملة ملف ZIP فيه كل الفواتير بصورها، وجدول بكل البيانات، ونسخة للاسترجاع. تقدر تنزّلها في أي وقت، حتى لو ألغيت الاشتراك.")}</p>
    <div class="flex"><a class="btn small ghost" href="privacy.html">${T("سياسة الخصوصية كاملة")}</a><span class="grow"></span><button class="btn small danger" data-act="delacc">${T("حذف حسابي نهائياً")}</button></div>
  </div>
  <div class="h-sec"><h2>${T("أسئلة شائعة")}</h2><button class="btn small ghost" data-nav="faq">${T("الكل")}</button></div>
  <div class="rows c3d">${FAQ.slice(0, 4).map(faqItem).join('')}</div>
  <div class="panel c3d list-tight"><div class="flex"><span class="wa-ic" aria-hidden="true">📲</span><span class="grow"><strong>${T("ثبّت Bills Center على جوالك")}</strong><span class="meta" style="display:block">${T("يفتح مثل التطبيق، على الآيفون والأندرويد.")}</span></span><button class="btn small primary" data-act="install">${T("طريقة التثبيت")}</button></div></div>
  <div class="actions-row">
    <button class="btn" data-nav="export">${I.dl}${T("تصدير للمحاسب")}</button>
    <button class="btn" data-act="lang">🌐 ${esc(T.names[T.lang()] || T.lang())}</button>
    <button class="btn" data-act="cur">💱 ${DEF_CUR}</button>
    ${hijriFmt ? `<button class="btn" data-act="hijri">📅 ${T("التاريخ الهجري")}: ${HIJRI ? T("يظهر") : T("مخفي")}</button>` : ''}
    ${S.isAdmin ? `<button class="btn primary" data-nav="admin">📊 ${T("لوحة المدير")}</button>` : ''}
    <button class="btn" data-act="theme">${T("المظهر")}: ${({ light: T("فاتح"), dark: T("داكن") })[lsGet('theme')] || T("تلقائي")}</button>
  </div>
  <div class="panel c3d"><div class="flex"><span class="grow"><bdi dir="ltr">${esc(S.user.email || '')}</bdi></span><button class="btn small danger" data-act="logout">${T("تسجيل خروج")}</button></div></div>
  <p class="meta" style="text-align:center">Bills Center ${APP_VER} · ${T("بياناتك خاصة بمساحتك ومحمية")} · <a href="privacy.html">${T("الخصوصية")}</a></p>
  ${bind(bindMore)}`;
};
function waBox() {
  const w = S.waCode;
  if (!w || !S.ws || w.ws !== S.ws.id || w.until < Date.now()) return '';
  const num = String(CFG.WA_NUMBER || '').replace(/\D/g, '');
  return `<div class="banner">${T("آخر خطوة: أرسل هالرمز من رقمك")} <bdi dir="ltr">+${esc(w.ph)}</bdi> ${T("لرقم")} Bills Center<br><bdi class="num" style="font-size:24px;letter-spacing:5px">${esc(w.code)}</bdi><br><span class="meta">${T("صالح 15 دقيقة")}</span></div>
      <a class="btn primary" href="https://wa.me/${num}?text=${encodeURIComponent((T("ربط") + " ") + w.code)}" target="_blank" rel="noopener">${T("افتح واتساب وأرسل الرمز")}</a>`;
}
function bindMore() {
  const a = s => $(`[data-act=${s}]`);
  a('logout').onclick = () => signOutHere();
  a('newws').onclick = () => renderOnboard(true);
  a('cur').onclick = openCurrency;
  if (a('hijri')) a('hijri').onclick = () => { lsSet('kaydly.hijri', HIJRI ? '0' : '1'); location.reload(); };
  a('theme').onclick = () => { const t = lsGet('theme'); const n = !t ? 'light' : t === 'light' ? 'dark' : null; lsSet('theme', n); applyTheme(); render(true); };
  $$('[data-ws]').forEach(b => b.onclick = () => { if (b.dataset.ws !== S.ws.id) openWorkspace(b.dataset.ws); });
  const rn = a('rename');
  if (rn) rn.onclick = async () => {
    const name = (prompt(T("اسم المساحة"), S.ws.name) || '').trim();
    if (!name || name === S.ws.name) return;
    const { error } = await sb.from('workspaces').update({ name: name.slice(0, 80) }).eq('id', S.ws.id);
    if (error) return toast(errMsg(error));
    S.ws.name = name.slice(0, 80); render(true);
  };
  $$('[data-perm]').forEach(b => b.onclick = () => staffSheet(S.members.find(m => m.user_id === b.dataset.perm)));
  const st = a('addstaff'); if (st) st.onclick = () => staffSheet(null);
  $$('[data-act=svcedit]').forEach(b => b.onclick = () => openServices());
  $$('[data-share]').forEach(b => b.onclick = () => shareInvite(b.dataset.share));
  const waf = $('#waf');
  if (waf) waf.onsubmit = async e => {
    e.preventDefault();
    const ph = waNorm($('#waph').value, $('#wacc').value);
    if (!ph) return toast(T("اكتب رقم الواتساب صحيح، مثل") + ' ' + (WA_HINT[$('#wacc').value] || '9xxxxxxx'));
    if (!CFG.WA_NUMBER) return toast(T("رقم Bills Center على الواتساب قيد التفعيل، بنبلغك أول ما يجهز"));
    const c0 = opCtx();
    let r = await sb.rpc('wa_link_code', { p_ws: c0.ws, p_phone: ph });
    if (r.error && missingCol(r.error)) r = await sb.rpc('wa_link_code', { p_ws: c0.ws });
    if (!opAlive(c0)) return;
    if (r.error) return toast(errMsg(r.error));
    // الرمز ينحفظ في الحالة عشان ما يختفي لو الصفحة انعاد رسمها (تحديث البيانات)
    S.waCode = { ph, code: r.data, ws: c0.ws, until: Date.now() + 15 * 60000 };
    if ($('#wabox')) $('#wabox').innerHTML = waBox();
  };
  $$('[data-wax]').forEach(b => b.onclick = async () => {
    const c0 = opCtx();
    const { error } = await sb.from('wa_links').delete().eq('phone', b.dataset.wax);
    if (!opAlive(c0)) return;
    if (error) return toast(errMsg(error));
    toast(T("انفك الربط")); loadMoreExtras();
  });
  a('backup').onclick = e => downloadBackup(e.currentTarget);
  if ($('#legacycur')) loadLegacyCur();
  a('signoutall').onclick = async () => {
    if (!confirm(T("بيطلع حسابك من كل الأجهزة (الجوالات والكمبيوترات)، وتحتاج تدخل من جديد برمز البريد. متأكد؟"))) return;
    // 5.3.6: رسالة النجاح بس لو الخادم أكد الخروج من كل الأجهزة (قبل: تطلع حتى لو فشل، فوق رسالة الفشل)
    if (await signOutHere('global')) toast(T("طلعت من كل الأجهزة ✓"));
  };
  a('install').onclick = installApp;
  $$('[data-upg]').forEach(b => b.onclick = () => upgrade(b.dataset.upg));
  bindFaq();
  a('delacc').onclick = deleteAccount;
  $$('[data-unv]').forEach(b => b.onclick = async () => { await sb.from('invites').delete().eq('id', b.dataset.unv); loadMembers(); });
}
function plansHtml() {
  const cur = effPlan(S.ws);
  return `<div class="plans">${PLANS.map(p => `<div class="plan c3d ${p.id === cur ? 'cur' : ''} ${p.best ? 'best' : ''}">
    ${p.best ? `<span class="plan-badge">${T("الأكثر طلباً")}</span>` : ''}
    <strong>${esc(T(p.name))}</strong>
    <div class="plan-price"><bdi class="num">${p.price ? planPrice(p).txt : '0'}</bdi> <small>${p.price ? T("/ شهر") : T("مجاناً")}</small></div>
    <span class="meta">${esc(T(p.note))}</span>
    <ul><li>${p.scans.toLocaleString('en-US')} ${T("قراءة ذكية بالشهر")}</li><li>${p.users === 1 ? T("مستخدم واحد") : T("حتى {n} مستخدمين", { n: p.users })}</li></ul>
    ${p.id === cur ? `<span class="chip ok">${trialDays(S.ws) > 0 ? T("تجربتك الحالية") : T("خطتك الحالية")}</span>` : p.price && isOwner() ? `<button class="btn small ${p.best ? 'primary' : ''}" data-upg="${p.id}">${T("اختر")} ${esc(T(p.name))}</button>` : ''}
  </div>`).join('')}</div>`;
}
function upgrade(id) {
  const p = PLANS.find(x => x.id === id); if (!p) return;
  const msg = `${T("أبغى أرقّي مساحة")} «${S.ws.name}» ${T("في Bills Center للخطة")} ${T(p.name)} (${planPrice(p).txt} / ${T("شهر).")}`;
  if (CFG.SUPPORT_WA) { window.open(`https://wa.me/${String(CFG.SUPPORT_WA).replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener'); return; }
  toast(T("الدفع من داخل التطبيق قريباً. نبلغك أول ما يجهز."), 5000);
}
const faqItem = (f, i) => `<details class="faq"><summary>${esc(T(f.q))}</summary><p>${esc(T(f.a))}</p></details>`;
function bindFaq() { $$('details.faq').forEach(d => d.ontoggle = () => { if (d.open) $$('details.faq').forEach(o => { if (o !== d) o.open = false; }); }); }
VIEWS.faq = () => {
  const groups = [...new Set(FAQ.map(f => f.g))];
  return `<h1>${T("أسئلة شائعة")}</h1>
  ${groups.map(g => `<div class="h-sec"><h2>${esc(T(g))}</h2></div><div class="rows c3d">${FAQ.filter(f => f.g === g).map(faqItem).join('')}</div>`).join('')}
  <div class="panel c3d list-tight"><strong>${T("سؤالك مو موجود؟")}</strong><p class="meta" style="margin:0">${T("اسأل Bills Center عن بياناتك، أو تواصل معنا.")}</p>
    ${CFG.SUPPORT_WA ? `<a class="btn primary" href="https://wa.me/${String(CFG.SUPPORT_WA).replace(/\D/g, '')}" target="_blank" rel="noopener">${T("راسلنا على واتساب")}</a>` : ''}</div>
  ${bind(bindFaq)}`;
};
// التثبيت: الأندرويد يطلع نافذة التثبيت، والآيفون نعرض له الخطوات
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
async function installApp() {
  if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => null); installEvt = null; if (r && r.outcome === 'accepted') toast(T("انثبت ✓ تلقاه في شاشة جوالك")); return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const el = sheet(`<div class="flex"><h2 class="grow">${T("ثبّت Bills Center على جوالك")}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    ${matchMedia('(display-mode: standalone)').matches ? `<div class="banner ok-b">Bills Center ${T("مثبت عندك")} ✓</div>` : ''}
    <div class="panel ${ios ? 'hl' : ''}"><strong>${T("الآيفون والآيباد")}</strong><ol><li>${T("افتح الموقع في")} <b>Safari</b>.</li><li>${T("اضغط زر المشاركة")} <b>⬆︎</b> ${T("تحت.")}</li><li>${T("اختر")} <b>${T("«إضافة إلى الشاشة الرئيسية»")}</b> ${T("ثم «إضافة».")}</li></ol></div>
    <div class="panel ${ios ? '' : 'hl'}"><strong>${T("الأندرويد")}</strong><ol><li>${T("افتح الموقع في")} <b>Chrome</b> ${T("أو")} <b>Edge</b>.</li><li>${T("اضغط النقاط الثلاث")} <b>⋮</b>.</li><li>${T("اختر")} <b>${T("«تثبيت التطبيق»")}</b> ${T("أو «إضافة إلى الشاشة الرئيسية».")}</li></ol></div>
    <p class="meta">${T("بعد التثبيت يفتح بدون شريط المتصفح، مثل أي تطبيق.")}</p>`);
  el.querySelector('[data-x]').onclick = closeSheet;
}

/* نسخة كاملة: ZIP بدون ضغط (الصور أصلاً مضغوطة) فيه الصور وجدول CSV ونسخة JSON */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  const enc = new TextEncoder(); const parts = []; const cent = []; let off = 0;
  const d = new Date(); const dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(); const tm = (d.getHours() << 11) | (d.getMinutes() << 5);
  for (const f of files) {
    const name = enc.encode(f.name); const data = f.data; const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, tm, true); h.setUint16(12, dt, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, tm, true); c.setUint16(14, dt, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    cent.push(c, name);
    off += 30 + name.length + data.length;
  }
  const csize = cent.reduce((a, x) => a + x.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cent, e], { type: 'application/zip' });
}
// 5.3.5: نص يبدأ بـ = + - @ أو Tab يصير صيغة لما ينفتح في Excel (مثل اسم مورد من القراءة الذكية). نحط قبله ' (الأرقام تبقى كما هي)
const csvCell = v => { let x = v == null ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(x) && !/^-?\d+(\.\d+)?$/.test(x)) x = "'" + x; return /[",\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
const toCsv = rows => '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const docSvcName = d => d.category_id ? catName(d.category_id) : (SERVICES[KIND_SVC[d.kind]] || {}).name || '';
function docsCsvRows(docs) {
  return [[T("التاريخ"), T("الشهر"), T("النوع"), T("الخدمة"), T("يُحسب كـ"), T("الجهة"), T("الوصف"), T("رقم المستند"), T("المبلغ"), T("الضريبة"), T("الرقم الضريبي"), T("العملة"), T("رقم الحساب"), T("رقم العقد"), T("المستأجر"), T("العقار / الوحدة"), T("ملاحظة"), T("الصورة")]]
    .concat(docs.map(d => [d.doc_date || '', d.bill_month ? d.bill_month.slice(0, 7) : '', KIND[d.kind] || d.kind, docSvcName(d), DIR[d.direction], d.party || '', d.description || '', d.doc_no || '',
      docAmount(d) ?? '', d.vat_amount ?? '', d.vat_no || '', d.currency, d.account_no || '', d.contract_no || '', d.tenant || '', unitName(d.unit_id) || d.property_text || '', d.note || '', d._file || '']));
}
function permSummary(m) {
  if (m.role === 'owner') return T("مالك");
  const p = m.perms;
  const has = k => p && typeof p[k] === 'boolean' ? p[k] : (ROLE_P[m.role] || []).includes(k);
  const on = PERMS.filter(([k]) => has(k)).map(([, l]) => l);
  const sv = p && Array.isArray(p.services) ? p.services.map(x => x.startsWith('c:') ? catName(x.slice(2)) : (SERVICES[x] || {}).name).filter(Boolean) : null;
  return (on.length ? on.join('، ') : T("يشوف بس")) + (sv ? (" " + T("· في:") + " ") + sv.join('، ') : '');
}
function staffSheet(m) {
  const isNew = !m;
  const base = m ? (m.perms || Object.fromEntries(PERMS.map(([k]) => [k, (ROLE_P[m.role] || []).includes(k)]))) : PRESETS.entry[1];
  const svcs = svcTiles().map(t => ({ key: t.key.startsWith('cat:') ? 'c:' + t.key.slice(4) : t.key.slice(4), name: t.name }));
  const limited = Array.isArray(base.services);
  const el = sheet(`<div class="flex"><h2 class="grow">${isNew ? T("موظف جديد") : (T("صلاحيات") + " ") + esc(m.display_name || m.email)}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    <form id="stf" class="list-tight">
      ${isNew ? `<div class="fields"><div class="field"><label>${T("اسمه")}</label><input name="dname" maxlength="60" required placeholder="${T("مثلاً: أحمد")}"></div>
        <div class="field"><label>${T("بريده الإلكتروني")}</label><input name="email" type="email" dir="ltr" required></div></div>` : ''}
      <div><strong>${T("جاهزة")}:</strong><div class="filters-row wrap">${Object.entries(PRESETS).map(([k, [l]]) => `<button type="button" class="chip" data-preset="${k}">${l}</button>`).join('')}</div></div>
      ${PERMS.map(([k, l, h]) => `<label class="switch-row"><span class="grow"><strong>${l}</strong><span class="meta">${h}</span></span><input type="checkbox" class="switch" name="p_${k}" ${base[k] ? 'checked' : ''}></label>`).join('')}
      <div class="panel" style="padding:12px"><strong>${T("يشوف أي خدمات؟")}</strong>
        <label class="check"><input type="radio" name="scope" value="all" ${limited ? '' : 'checked'}> ${T("كل الخدمات")}</label>
        <label class="check"><input type="radio" name="scope" value="some" ${limited ? 'checked' : ''}> ${T("خدمات محددة فقط")}</label>
        <div class="filters-row wrap" id="svsel" ${limited ? '' : 'hidden'}>${svcs.map(x => `<label class="chip"><input type="checkbox" name="sv" value="${esc(x.key)}" ${limited && base.services.includes(x.key) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div></div>
    </form>
    <div class="actions-row"><button class="btn primary" data-save>${isNew ? T("إنشاء الحساب وإرسال الرابط") : T("حفظ الصلاحيات")}</button>
      ${!isNew ? `<button class="btn danger" data-rm>${T("إزالة من المساحة")}</button>` : ''}</div>
    ${S.v42 ? '' : `<div class="banner warn">${T("الصلاحيات المفصلة تحتاج تحديث قاعدة البيانات (نسخة 4.2). الحين بتنحفظ كصلاحية عامة.")}</div>`}
    <p class="err" id="sterr"></p>`);
  const f = $('#stf', el);
  el.querySelector('[data-x]').onclick = closeSheet;
  $$('[data-preset]', el).forEach(b => b.onclick = () => { const p = PRESETS[b.dataset.preset][1]; for (const [k] of PERMS) f['p_' + k].checked = !!p[k]; });
  $$('input[name=scope]', el).forEach(r => r.onchange = () => { $('#svsel', el).hidden = f.scope.value !== 'some'; });
  const read = () => {
    const p = {}; for (const [k] of PERMS) p[k] = f['p_' + k].checked;
    if (f.scope.value === 'some') p.services = $$('input[name=sv]:checked', el).map(x => x.value);
    return p;
  };
  const roleOf = p => p.upload || p.edit ? 'editor' : p.export ? 'accountant' : 'viewer';
  el.querySelector('[data-save]').onclick = async e => {
    const btn = e.currentTarget; const er = $('#sterr', el); er.textContent = '';
    const p = read();
    if (p.services && !p.services.length) { er.textContent = T("اختر خدمة وحدة على الأقل"); return; }
    btn.disabled = true;
    try {
      if (isNew) {
        const email = f.email.value.trim().toLowerCase(); const dname = f.dname.value.trim();
        if (!dname) throw new Error(T("اكتب اسم الموظف"));
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(T("اكتب البريد بشكل صحيح"));
        const plan = PLAN[effPlan(S.ws)] || PLAN.free;
        if (S.members.length + S.invites.length >= plan[2]) throw new Error(`${T("خطتك تسمح بـ")} ${plan[2]} ${T("مستخدم فقط. رقّي الخطة عشان تضيف موظفين.")}`);
        let r = await sb.from('invites').insert(Object.assign({ workspace_id: S.ws.id, email, role: roleOf(p) }, S.v42 ? { perms: p, display_name: dname } : {})).select('token').single();
        if (r.error) throw r.error;
        await loadMembers(); closeSheet();
        shareInvite(r.data.token, email, dname);
      } else {
        const row = { role: roleOf(p) }; if (S.v42) row.perms = p;
        const { error } = await sb.from('members').update(row).eq('workspace_id', S.ws.id).eq('user_id', m.user_id);
        if (error) throw error;
        toast(T("تم حفظ الصلاحيات ✓")); closeSheet(); loadMembers();
      }
    } catch (x) { er.textContent = errMsg(x); btn.disabled = false; }
  };
  const rm = el.querySelector('[data-rm]');
  if (rm) rm.onclick = async () => {
    if (!confirm(T("إزالة هذا الموظف من المساحة؟ ما بيقدر يدخلها بعدين."))) return;
    const { error } = await sb.from('members').delete().eq('workspace_id', S.ws.id).eq('user_id', m.user_id);
    if (error) return toast(errMsg(error));
    toast(T("تمت الإزالة")); closeSheet(); loadMembers();
  };
}
async function downloadBackup(btn) {
  btn.disabled = true;
  try {
    const files = []; const enc = new TextEncoder(); const ws = S.ws.id;
    // نسخة جديدة من الخادم (مو اللي في الذاكرة): لو أي جزء ما تحمّل كامل، ما نطلع نسخة
    toast(T("نجهز النسخة… نحمّل البيانات من الخادم"), 60000);
    const cnt = async () => { const r = await sb.from('documents').select('id', { count: 'exact', head: true }).eq('workspace_id', ws); if (r.error) throw r.error; return r.count; };
    // بصمة الحالة: معرّف وآخر تعديل لكل مستند. لو تغيّر أي مستند أثناء النسخ (حتى لو العدد ثابت) نعيد اللقطة
    const stamp = async () => (await fetchAll(() => sb.from('documents').select('id,updated_at').eq('workspace_id', ws).order('id')))
      .map(d => d.id + '@' + d.updated_at).join('|');
    let before, docs0, props, units, cats, st0;
    for (let attempt = 1; ; attempt++) {
      before = await cnt(); st0 = await stamp();
      [docs0, props, units, cats] = await Promise.all([
        fetchAll(() => sb.from('documents').select('*').eq('workspace_id', ws).order('created_at').order('id')),
        fetchAll(() => sb.from('properties').select('*').eq('workspace_id', ws).order('created_at').order('id')),
        fetchAll(() => sb.from('units').select('*').eq('workspace_id', ws).order('created_at').order('id')),
        S.v42 ? fetchAll(() => sb.from('categories').select('*').eq('workspace_id', ws).order('created_at').order('id')) : Promise.resolve([])
      ]);
      const mine = docs0.slice().sort((a, b) => a.id < b.id ? -1 : 1).map(d => d.id + '@' + d.updated_at).join('|');
      if (new Set(docs0.map(d => d.id)).size === docs0.length && docs0.length === before && mine === st0 && (await stamp()) === st0) break;
      if (attempt >= 3) throw new Error(T("البيانات تغيّرت أثناء النسخ، جرّب مرة ثانية"));
    }
    const docs = docs0.map(d => ({ ...d }));
    const withImg = docs.filter(d => d.image_path);
    let n = 0; const missing = []; const manifest = [];
    // بصمة كل ملف أصلي في التخزين (المعرّف + وقت التعديل + eTag) قبل وبعد التنزيل: لو انرفع ملف ثاني بنفس المسار أثناء النسخ نوقف
    const listFiles = async () => {
      const m = new Map();
      for (let off = 0; off < 1e6; off += 1000) {
        const { data, error } = await sb.storage.from('docs').list(ws, { limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw error;
        for (const f of data || []) m.set(ws + '/' + f.name, [f.id, f.updated_at, f.metadata && f.metadata.eTag, f.metadata && f.metadata.size].join('|'));
        if (!data || data.length < 1000) return m;
      }
      return m;
    };
    const structJson = () => JSON.stringify({ custom_services: cats, properties: props, units });
    const st1 = structJson();
    let f0 = null;
    try { f0 = await listFiles(); } catch (e) { missing.push({ id: '', file: null, why: T("ما قدرنا نتأكد إن الملفات ما تغيّرت أثناء النسخ") + ': ' + errMsg(e) }); }
    for (const d of withImg) {
      n++; if (n % 5 === 1) toast(`${T("نجهز النسخة… الصورة")} ${n} ${T("من")} ${withImg.length}`, 60000);
      let r = await sb.storage.from('docs').download(d.image_path).catch(() => ({ error: true }));
      if (r.error || !r.data) r = await sb.storage.from('docs').download(d.image_path).catch(() => ({ error: true })); // محاولة ثانية
      if (r.error || !r.data) { missing.push({ id: d.id, file: d.image_path, why: T("تعذر التنزيل") }); continue; }
      const buf = await r.data.arrayBuffer();
      const ext = d.image_path.split('.').pop();
      const meta = f0 && f0.get(d.image_path);
      if (f0 && !meta) { missing.push({ id: d.id, file: d.image_path, why: T("الملف مو موجود في التخزين") }); continue; }
      if (meta && meta.split('|')[3] && +meta.split('|')[3] !== buf.byteLength) throw new Error(T("ملف أصلي تبدّل أثناء النسخ، جرّب مرة ثانية"));
      // PDF و XML ينحفظون مثل ما انرفعوا: بصمتهم لازم تطابق بصمة وقت الرفع، وإلا الأصل تبدّل
      if ((ext === 'pdf' || ext === 'xml') && d.img_hash && /^[0-9a-f]{64}$/.test(d.img_hash) && (await sha256(buf)) !== d.img_hash) {
        missing.push({ id: d.id, file: d.image_path, why: T("الملف الأصلي ما يطابق بصمته وقت الرفع") }); continue; }
      const name = `photos/${docDay(d) || T("بدون-تاريخ")}_${(KIND[d.kind] || d.kind).replace(/[\\/ ]/g, '-')}_${d.id}.${ext}`;
      d._file = name;
      manifest.push({ doc_id: d.id, file: name, original_path: d.image_path, size: buf.byteLength, sha256: await sha256(buf) });
      files.push({ name, data: new Uint8Array(buf) });
    }
    for (const d of docs) if (!d.image_path && d.source !== 'manual') missing.push({ id: d.id, file: null, why: T("المستند بدون أصل محفوظ") });
    const after = await cnt();
    if (after !== before) missing.push({ id: '', file: null, why: T("انضافت أو انحذفت مستندات أثناء النسخ") + ` (${before} → ${after})` });
    // تعديل مستند أثناء تنزيل الصور: ما نطلع نسخة فيها خليط من قبل وبعد
    if ((await stamp()) !== st0) throw new Error(T("مستند تعدّل أثناء النسخ، جرّب مرة ثانية"));
    // العقارات والوحدات والخدمات: نفس اللقطة من البداية للنهاية
    const [p2, u2, c2] = await Promise.all([
      fetchAll(() => sb.from('properties').select('*').eq('workspace_id', ws).order('created_at').order('id')),
      fetchAll(() => sb.from('units').select('*').eq('workspace_id', ws).order('created_at').order('id')),
      S.v42 ? fetchAll(() => sb.from('categories').select('*').eq('workspace_id', ws).order('created_at').order('id')) : Promise.resolve([])]);
    if (JSON.stringify({ custom_services: c2, properties: p2, units: u2 }) !== st1) throw new Error(T("العقارات أو الوحدات أو الخدمات تغيّرت أثناء النسخ، جرّب مرة ثانية"));
    if (f0) {
      const f1 = await listFiles();
      for (const d of withImg) if (f0.get(d.image_path) !== f1.get(d.image_path)) throw new Error(T("ملف أصلي تبدّل أثناء النسخ، جرّب مرة ثانية"));
    }
    // الموظف بصلاحية محدودة يشوف جزء من المساحة بس: النسخة ما تعتبر كاملة
    const scopeFull = isOwner();
    const complete = !missing.length && scopeFull;
    const docsJson = JSON.stringify(docs);
    const out = { app: 'daftar', format: 2, version: APP_VER, exported_at: new Date().toISOString(), workspace: { id: ws, name: S.ws.name },
      complete, scope: scopeFull ? 'workspace' : 'partial (' + S.role + ')',
      counts: { documents: docs.length, properties: props.length, units: units.length, services: cats.length, files: manifest.length, files_missing: missing.length },
      checksums: { documents_sha256: await sha256(enc.encode(docsJson)),
        structure_sha256: await sha256(enc.encode(JSON.stringify({ custom_services: cats, properties: props, units }))), files: manifest },
      missing_files: missing, services: svcList(), custom_services: cats, properties: props, units, documents: docs };
    files.push({ name: T("المستندات.csv"), data: enc.encode(toCsv(docsCsvRows(docs))) });
    if (missing.length) files.push({ name: T("ملفات-ناقصة.csv"), data: enc.encode(toCsv([['id', 'file', 'reason']].concat(missing.map(m => [m.id, m.file || '', m.why])))) });
    files.push({ name: 'backup.json', data: enc.encode(JSON.stringify(out, null, 1)) });
    files.push({ name: T("اقرأني.txt"), data: enc.encode(`${complete ? T("نسخة كاملة من مساحة") : T("نسخة ناقصة من مساحة")} «${S.ws.name}» ${T("في")} Bills Center\n${T("تاريخ النسخة")}: ${today()}\n${T("المستندات")}: ${docs.length} · ${T("الملفات")}: ${manifest.length}${missing.length ? ` · ${T("ناقص")}: ${missing.length}` : ''}${scopeFull ? '' : `\n${T("النسخة فيها بس المستندات المسموحة لك، مو كل المساحة")}`}\n\n- photos: ${T("صور كل الفواتير والمستندات")}\n- ${T("المستندات.csv: كل البيانات (يفتح في Excel)، وعمود «الصورة» يقول لك اسم صورة كل مستند")}\n- backup.json: ${T("نسخة كاملة للاسترجاع، مع بصمة (SHA-256) لكل ملف")}\n`) });
    saveBlob(makeZip(files), `daftar-${today()}${complete ? '' : '-' + T("ناقصة")}.zip`);
    toast(complete ? `${T("تم تنزيل النسخة ✓")} (${docs.length} ${T("مستند")} · ${manifest.length} ${T("ملف")})`
      : !scopeFull && !missing.length ? T("تم التنزيل: النسخة فيها بس المستندات المسموحة لك")
      : `${T("النسخة ناقصة")}: ${missing.length} ${T("ملف ما انحفظ — التفاصيل في ملفات-ناقصة.csv")}`, 8000);
  } catch (e) { toast(`${T("ما انعملت النسخة")}: ${errMsg(e)}`, 8000); }
  btn.disabled = false;
}
// المستندات اللي انقرت آلياً قبل 5.3: عملتها ممكن كانت مخمّنة. نعرضها للمالك بدون أي تعديل جماعي
async function loadLegacyCur() {
  const box = $('#legacycur'); if (!box) return;
  const c0 = opCtx();
  const { data, error } = await sb.rpc('legacy_currency_candidates', { p_ws: c0.ws });
  if (!opAlive(c0) || !box.isConnected) return;
  if (error) { box.innerHTML = missingCol(error) ? '' : `<p class="meta">${esc(errMsg(error))}</p>`; return; }
  if (!data.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="banner" data-legacy="${data.length}"><strong>${data.length} ${T("مستند قديم انقرا آلياً قبل التحديث")}</strong><br>
    <span class="meta">${T("اعتبرناها مؤكدة العملة عشان مجاميعك ما تتغيّر فجأة، بس ممكن العملة فيها كانت مخمّنة. راجعها: أكّد الصحيحة، أو علّم «غير مؤكدة» وبتطلع من المجاميع لين تصلحها.")}</span>
    <div><button class="btn small" data-act="legacylist">${T("راجع العملات")}</button></div></div>`;
  if (!box.isConnected) return;
  box.querySelector('[data-act=legacylist]').onclick = () => {
    const el = sheet(`<h2>${T("مستندات قديمة: تأكد من العملة")}</h2><div class="rows" id="lglist">${data.slice(0, 200).map(r => `<div class="row" data-lg="${r.id}">
      <div class="grow"><strong>${esc(r.party || KIND[r.kind] || '')}</strong> <span class="meta">${esc(r.doc_no || '')} · ${fmtD(r.doc_date)}</span><br>
      <bdi class="num">${fmtN(r.amount, r.currency)} ${CUR_AR[r.currency] || r.currency}</bdi></div>
      <button class="btn small" data-lgok="${r.id}">${T("العملة صحيحة")}</button> <button class="btn small ghost" data-lgno="${r.id}">${T("غير مؤكدة")}</button></div>`).join('')}</div>
      ${data.length > 200 ? `<p class="meta">${T("يظهر أول 200")} (${data.length})</p>` : ''}<button class="btn" data-x>${T("إغلاق")}</button>`, () => { loadLegacyCur(); reload().catch(() => {}); });
    el.querySelector('[data-x]').onclick = closeSheet;
    el.querySelectorAll('[data-lgok]').forEach(b => b.onclick = async () => {
      const { error } = await sb.from('currency_checks').insert({ document_id: b.dataset.lgok, workspace_id: S.ws.id });
      if (error) return toast(errMsg(error)); b.closest('.row').remove();
    });
    el.querySelectorAll('[data-lgno]').forEach(b => b.onclick = async () => {
      const { error } = await sb.from('documents').update({ currency_confirmed: false }).eq('id', b.dataset.lgno);
      if (error) return toast(errMsg(error)); b.closest('.row').remove(); toast(T("انشال من المجاميع لين تأكد العملة"));
    });
  };
}
async function deleteAccount() {
  const solo = [];
  for (const w of S.wss.filter(x => x.role === 'owner')) {
    const { data } = await sb.from('members').select('user_id').eq('workspace_id', w.id).eq('role', 'owner');
    if ((data || []).length <= 1) solo.push(w);
  }
  const v = prompt(`${T("حذف الحساب نهائياً")}${solo.length ? `${T("، ومعه")} ${solo.length === 1 ? T("مساحة") : T("مساحات")}: ${solo.map(w => w.name).join('، ')} ${T("بكل مستنداتها وصورها")}` : ''}.\n${T("ما يمكن التراجع. نزّل نسخة قبل إذا تحتاجها.")}\n\n${T("اكتب كلمة: حذف")}`);
  if ((v || '').trim() !== T("حذف")) return;
  toast(T("جاري الحذف…"), 20000);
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
    await signOutHere(null, true);
    toast(T("انحذف حسابك وبياناتك. شكراً لاستخدامك Bills Center"), 6000);
  } catch (e) { toast(errMsg(e)); }
}
async function shareInvite(token, email, name) {
  const url = location.origin + location.pathname + '#join=' + token;
  const text = `${name ? (T("هلا") + " ") + name + '، ' : ''}${T("أضفتك في")} «${S.ws.name}» ${T("على تطبيق Bills Center. افتح الرابط وسجّل دخولك")}${email ? (" " + T("ببريدك") + " ") + email : ''}:\n${url}`;
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast(T("انسخ رابط الدعوة، أرسله له بالواتساب")); } catch (e) { toast(T("انسخ الرابط من المربع")); }
}
/* ---------- اللغة والعملة ---------- */
document.addEventListener('click', e => { const b = e.target.closest('[data-act=lang]'); if (b) { e.preventDefault(); openLanguages(); } });
function openLanguages() {
  const cur = T.lang();
  const list = Object.entries(T.names).sort((a, b) => a[0] === cur ? -1 : b[0] === cur ? 1 : 0);
  const el = sheet(`<div class="flex"><h2 class="grow">🌐 ${T("اللغة")}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    <p class="meta">${T("اختر لغتك. أي لغة ثانية تنترجم تلقائياً أول مرة تختارها.")}</p>
    <div class="lang-grid">${list.map(([c, n]) => `<button class="btn small ${c === cur ? 'primary' : ''}" data-l="${c}" lang="${c}">${esc(n)}</button>`).join('')}</div>`);
  el.querySelector('[data-x]').onclick = closeSheet;
  el.querySelectorAll('[data-l]').forEach(b => b.onclick = () => T.set(b.dataset.l));
}
function openCurrency() {
  const el = sheet(`<div class="flex"><h2 class="grow">💱 ${T("العملة الأساسية")}</h2><button class="btn small ghost" data-x>${T("إغلاق")}</button></div>
    <p class="meta">${T("تنستخدم للمستندات الجديدة. كل مستند يقدر يكون بعملة مختلفة.")}</p>
    <div class="lang-grid">${Object.keys(CUR_AR).map(c => `<button class="btn small ${c === DEF_CUR ? 'primary' : ''}" data-c="${c}">${c} <span class="meta">${esc(CUR_AR[c])}</span></button>`).join('')}</div>`);
  el.querySelector('[data-x]').onclick = closeSheet;
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { lsSet('kaydly.cur', b.dataset.c); location.reload(); });
}

/* ---------- لوحة مدير النظام: أرقام عامة فقط، بدون أي محتوى ---------- */
const fmtB = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB';
function gauge(label, used, limit, fmt) {
  const pct = limit ? Math.min(100, Math.round(used / limit * 100)) : 0;
  const lv = pct >= 85 ? 'bad' : pct >= 70 ? 'warn' : 'ok';
  return `<div class="gauge ${lv}"><div class="flex"><strong class="grow">${label}</strong><bdi class="num">${fmt(used)} / ${fmt(limit)}</bdi></div>
    <div class="gbar"><i style="width:${pct}%"></i></div><span class="meta"><bdi class="num">${pct}%</bdi> ${lv === 'bad' ? '🔴 ' + T("لازم نرقّي الحين") : lv === 'warn' ? '🟠 ' + T("قربنا من الحد، جهّز الترقية") : '🟢 ' + T("الوضع ممتاز")}</span></div>`;
}
async function loadAdmin() {
  const ep = S.epoch;
  const { data, error } = await sb.rpc('admin_stats');
  if (ep !== S.epoch || !S.user) return;
  S.admin = error ? { err: errMsg(error) } : data;
  if (S.view === 'admin') render(true);
}
VIEWS.admin = () => {
  if (!S.admin) { loadAdmin(); return `<h1>📊 ${T("لوحة المدير")}</h1><div class="panel c3d">${T("جاري التحميل…")}</div>`; }
  const a = S.admin;
  if (a.err) return `<h1>📊 ${T("لوحة المدير")}</h1><div class="banner">${esc(a.err)}</div>`;
  const n = x => `<bdi class="num">${(+x || 0).toLocaleString('en-US')}</bdi>`;
  const maxS = Math.max(1, ...a.signups.map(x => x.n));
  const growth = a.users_7d / 7; // متوسط التسجيل اليومي
  const daysLeft = growth > 0 ? Math.floor((a.users_limit - a.users) / growth) : null;
  const warn = [];
  if (a.db_bytes / a.db_limit_bytes >= .7) warn.push(T("قاعدة البيانات قربت تمتلي. رقّي Supabase للخطة الأعلى (Pro أو أكبر)."));
  if (a.storage_bytes / a.storage_limit_bytes >= .7) warn.push(T("مساحة الصور قربت تمتلي. رقّي التخزين في Supabase."));
  if (daysLeft != null && daysLeft < 30) warn.push(T("بهالسرعة بنوصل حد المستخدمين خلال {n} يوم.", { n: daysLeft }));
  return `<div class="h-sec"><h1>📊 ${T("لوحة المدير")}</h1><button class="btn small" data-act="adrefresh">${T("تحديث")}</button></div>
  <p class="meta">${T("أرقام عامة عن النظام كله. ما تبين محتوى أي مستند ولا بيانات أي مستخدم.")}</p>
  ${warn.length ? `<div class="banner">${warn.map(w => '⚠️ ' + esc(w)).join('<br>')}</div>` : `<div class="banner ok-b">✓ ${T("كل المؤشرات سليمة. ما يحتاج ترقية الحين.")}</div>`}
  <div class="kpis">
    <div class="kpi c3d"><span class="meta">${T("المستخدمين")}</span><strong>${n(a.users)}</strong><span class="meta">+${n(a.users_24h)} ${T("اليوم")} · +${n(a.users_7d)} ${T("الأسبوع")}</span></div>
    <div class="kpi c3d"><span class="meta">${T("نشطين هالأسبوع")}</span><strong>${n(a.active_7d)}</strong></div>
    <div class="kpi c3d"><span class="meta">${T("المساحات")}</span><strong>${n(a.workspaces)}</strong><span class="meta">${n(a.trials)} ${T("في التجربة")}</span></div>
    <div class="kpi c3d"><span class="meta">${T("المستندات")}</span><strong>${n(a.docs)}</strong><span class="meta">+${n(a.docs_24h)} ${T("اليوم")}</span></div>
    <div class="kpi c3d"><span class="meta">${T("قراءات هالشهر")}</span><strong>${n(a.scans_month)}</strong></div>
  </div>
  <div class="h-sec"><h2>${T("السعة")} <span class="meta">(${esc(a.plan_name)})</span></h2></div>
  <div class="panel c3d list-tight">
    ${gauge(T("قاعدة البيانات"), a.db_bytes, a.db_limit_bytes, fmtB)}
    ${gauge(T("صور المستندات"), a.storage_bytes, a.storage_limit_bytes, fmtB)}
    ${gauge(T("المستخدمين"), a.users, a.users_limit, x => (+x).toLocaleString('en-US'))}
  </div>
  <div class="h-sec"><h2>${T("التسجيل آخر 14 يوم")}</h2></div>
  <div class="panel c3d"><div class="spark">${a.signups.map(x => `<i title="${x.d}: ${x.n}" style="height:${Math.max(3, x.n / maxS * 100)}%"></i>`).join('')}</div></div>
  <div class="h-sec"><h2>${T("الخطط")}</h2></div>
  <div class="panel c3d list-tight">${Object.entries(a.plans || {}).map(([k, v]) => `<div class="flex"><span class="grow">${esc((PLAN[k] || [k])[0])}</span>${n(v)}</div>`).join('') || T("ما فيه بيانات")}</div>
  <div class="h-sec"><h2>${T("اللغات الجاهزة")}</h2></div>
  <div class="panel c3d">${['ar'].concat(a.langs || []).map(l => `<span class="chip">${esc(T.names[l] || l)}</span>`).join(' ')}</div>
  <div class="h-sec"><h2>${T("بعد ما ترقّي الخادم")}</h2></div>
  <form class="panel c3d list-tight" id="adlim">
    <p class="meta" style="margin:0">${T("حدّث الحدود هنا عشان المؤشرات تحسب صح.")}</p>
    <div class="field"><label>${T("اسم الخطة")}</label><input name="plan" value="${esc(a.plan_name)}" maxlength="60"></div>
    <div class="field"><label>${T("قاعدة البيانات (MB)")}</label><input name="db" type="number" min="100" value="${Math.round(a.db_limit_bytes / 1048576)}"></div>
    <div class="field"><label>${T("التخزين (MB)")}</label><input name="st" type="number" min="100" value="${Math.round(a.storage_limit_bytes / 1048576)}"></div>
    <div class="field"><label>${T("حد المستخدمين")}</label><input name="us" type="number" min="1" value="${a.users_limit}"></div>
    <button class="btn primary" type="submit">${T("حفظ")}</button>
  </form>
  ${bind(() => {
    $('[data-act=adrefresh]').onclick = () => { S.admin = null; render(true); };
    $('#adlim').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { error } = await sb.rpc('admin_set_limits', { p_db_mb: +f.get('db'), p_storage_mb: +f.get('st'), p_users: +f.get('us'), p_plan: f.get('plan') });
      if (error) return toast(errMsg(error));
      toast(T("انحفظ")); S.admin = null; render(true);
    };
  })}`;
};

function applyTheme() { const t = lsGet('theme'); if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }

applyTheme();
boot().catch(e => { console.error(e); $('#app').innerHTML = `<div class="setup c3d"><h1>${T("تعذر التشغيل")}</h1><p>${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">${T("إعادة المحاولة")}</button></div>`; });
})();

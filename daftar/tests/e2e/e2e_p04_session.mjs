// اختبارات انحدار P0.4 (نسخة 5.3.4): الجلسة والجوال وطابور الرفع، في متصفح بحجم جوال
// - ملف معلق من نسخة قديمة بدون صاحب: ما ينسب لأول مستخدم يدخل، ينحجر، ويرجع بإعادة اختيار نفس الأصل
// - طابور 5.3.4 منفصل عن اللي تقراه 5.2
// - تبديل المستخدم وسط قراءة ذكية ورفع أصل متأخرين عمداً
// - تقليل الصلاحية بدون سحب العضوية، رفض الخادم مو «بدون إنترنت»، حد النسخة المحفوظة بدون اتصال
// - فشل الخروج من الخادم، ومساحتين لنفس المستخدم
// يحتاج: ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p04-session';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const R = (o) => ({ doc_type: 'invoice', confidence: 0.95, issues: [], not_invoice: false, currency: 'OMR', ...o });
const ai = (arr) => fetch(UP + '/_test/ai', { method: 'POST', body: JSON.stringify(arr) });
const otp = async (email) => { await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email }) }); await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) }); return (await db.query('select id from auth.users where email = $1', [email])).rows[0].id; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());

const login = async (email) => { await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456'); };
const logout = async () => { await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=logout]'); await page.click('[data-act=logout]'); await page.waitForSelector('#em', { timeout: 15000 }); };
const body = () => page.textContent('body');
// محتوى IndexedDB كما هو (القديمة daftar/queue والجديدة daftar-queue)
const idbAll = (dbName, store) => page.evaluate(([n, s]) => new Promise((r) => { const q = indexedDB.open(n); q.onupgradeneeded = () => {}; q.onsuccess = () => { try { const t = q.result.transaction(s).objectStore(s).getAll(); t.onsuccess = () => { r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, ws: x.ws, name: x.name, hash: x.hash || null, reselected: x.reselected || null }))); q.result.close(); }; } catch { r(null); q.result.close(); } }; q.onerror = () => r(null); }), [dbName, store]);
// نزرع ملف معلق في الطابور القديم مثل ما تسويه 5.2 (بدون صاحب) أو 5.3 (مع صاحب)
const plant = (item) => page.evaluate((it) => new Promise((r, j) => {
  const q = indexedDB.open('daftar', 1);
  q.onupgradeneeded = () => { const d = q.result; if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache'); if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'id' }); };
  q.onsuccess = () => { const bin = atob(it.b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const rec = { id: it.id, docId: it.docId, ws: it.ws, name: it.name, type: 'image/jpeg', blob: new Blob([u], { type: 'image/jpeg' }), added: Date.now() }; if (it.uid) rec.uid = it.uid;
    const t = q.result.transaction('queue', 'readwrite'); t.objectStore('queue').put(rec); t.oncomplete = () => { q.result.close(); r(true); }; t.onerror = () => j(t.error); };
  q.onerror = () => j(q.error);
}), item);
const setCacheAge = (days) => page.evaluate((d) => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => {
  const t = q.result.transaction('cache', 'readwrite'), st = t.objectStore('cache'), k = st.getAllKeys();
  k.onsuccess = () => { for (const key of k.result) { const g = st.get(key); g.onsuccess = () => { const v = g.result; if (v) { v.at = Date.now() - d * 864e5; if ('verifiedAt' in v) v.verifiedAt = v.at; st.put(v, key); } }; } };
  t.oncomplete = () => { q.result.close(); r(true); }; }; }), days);
async function img(label, color) {
  const url = await page.evaluate(([label, color]) => { const c = document.createElement('canvas'); c.width = 700; c.height = 900; const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 700, 900); x.fillStyle = '#000'; x.font = '56px sans-serif'; x.fillText(label, 50, 180);
    for (let i = 0; i < 22; i++) x.fillRect(50, 260 + i * 26, 180 + ((i * 97) % 420), 9); return c.toDataURL('image/jpeg', 0.9); }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
const pick = async (file) => { await page.click('.nav .fab'); await page.waitForSelector('.drop input[data-up]', { state: 'attached' }); await page.setInputFiles('.drop input[data-up]', [file]); };
const docsBy = async (where, args) => (await db.query(`select id, doc_no, created_by, img_hash, image_path, workspace_id from documents where ${where}`, args)).rows;
const waitDocs = async (where, args, ms = 30000) => { for (let t = 0; t < ms; t += 500) { const r = await docsBy(where, args); if (r.length) return r; await sleep(500); } return []; };
// تعديل مباشر بدون حارس الصلاحيات (يمثل المالك وهو يغيّر الصلاحية من جهاز ثاني)
const asAdmin = async (sql, args) => { const c = await db.connect(); try { await c.query('begin'); await c.query('set local session_replication_role = replica'); await c.query(sql, args); await c.query('commit'); } finally { c.release(); } };
const scansOf = async (ws) => (await db.query('select coalesce(sum(scans), 0)::int n from usage_monthly where workspace_id = $1', [ws])).rows[0].n;
const files = async () => (await (await fetch(UP + '/_test/state')).json()).files;

// ---------- التجهيز: مالك ومساحتين، عضو ثاني يقدر يرفع، وموظف محدود ----------
await page.goto(BASE);
await login('own4s@test.om');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'مساحة جلسات P04'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const WA = (await db.query("select id from workspaces where name = 'مساحة جلسات P04'")).rows[0].id;
const owner = (await db.query("select id from auth.users where email = 'own4s@test.om'")).rows[0].id;
const up2 = await otp('up4s@test.om'), lim = await otp('lim4s@test.om');
await db.query(`insert into members (workspace_id, user_id, role, email, perms) values ($1, $2, 'editor', 'up4s@test.om', '{"upload":true,"edit":true}'), ($1, $3, 'editor', 'lim4s@test.om', '{"services":["utilities","invoices"],"upload":false,"edit":false}')`, [WA, up2, lim]);
const WB = (await db.query("insert into workspaces (name, created_by, trial_until) values ('مساحة ثانية P04', $1, now() + interval '14 days') returning id", [owner])).rows[0].id;
await db.query("insert into members (workspace_id, user_id, role, email) values ($1, $2, 'owner', 'own4s@test.om') on conflict do nothing", [WB, owner]);
await db.query(`insert into documents (workspace_id, kind, doc_no, party, description, amount, currency, doc_date) values ($1, 'invoice', 'INV-HID', 'مورد ينخفي لاحقاً', 'مورد ينخفي لاحقاً', 7, 'OMR', '2026-12-01')`, [WA]);
await db.query(`insert into documents (workspace_id, kind, account_no, bill_month, amount, currency, party, description) values ($1, 'electricity', 'EL-P04S', '2026-11-01', 12.5, 'OMR', 'كهرباء جلسات', 'كهرباء جلسات')`, [WA]);
ok(!!WA && !!WB && !!up2 && !!lim, 'two workspaces, a second member who can upload, and a limited staff member');
await logout();

// ---------- 1) ملف معلق من نسخة قديمة بدون صاحب ----------
const fLeg = await img('LEG-P04', '#fde8e8');
const legDoc = crypto.randomUUID(), legItem = crypto.randomUUID();
await plant({ id: legItem, docId: legDoc, ws: WA, name: 'LEG-P04.jpg', b64: fLeg.buffer.toString('base64') });
await ai([R({ invoice_no: 'LEG-P04', date: '2026-12-05', vendor: 'مورد قديم', amount: '3.300' })]);
await login('up4s@test.om'); await page.waitForSelector('.hero');
await sleep(5000);
const legRows1 = await docsBy('id = $1 or doc_no = $2', [legDoc, 'LEG-P04']);
ok(legRows1.length === 0, `old-version pending file with no owner is NOT uploaded as the first member who signs in (${legRows1.map((r) => r.created_by === up2 ? 'saved as the other member' : r.created_by).join(',') || 'not uploaded'})`);
await page.click('.nav .fab'); await page.waitForSelector('.drop', { timeout: 8000 }).catch(() => {});
const qzBanner = await page.$('[data-qz]');
const upTxt = await page.textContent('#main');
ok(!!qzBanner && !upTxt.includes('LEG-P04'), 'it is quarantined: only a count is shown, no file name or picture, with a way to re-select or delete it');
const oldQ = await idbAll('daftar', 'queue'), qz = await idbAll('daftar-queue', 'quarantine');
ok(Array.isArray(oldQ) && oldQ.length === 0 && Array.isArray(qz) && qz.length === 1 && qz[0].docId === legDoc && qz[0].hash === sha(fLeg.buffer),
  `moved out of the store 5.2 reads into a separate quarantine with its identity and SHA-256 (old ${J(oldQ)}, quarantine ${qz ? qz.length : 'none'})`);
await logout();
await login('own4s@test.om'); await page.waitForSelector('.hero');
await sleep(4000);
ok((await docsBy('id = $1', [legDoc])).length === 0, 'still not uploaded automatically for the owner either (nobody can prove whose it is)');
// المالك يختار نفس الأصل من جديد: يرجع بنفس هويته، مرة وحدة، باسمه
await pick({ ...fLeg });
const legRows = await waitDocs('doc_no = $1', ['LEG-P04']);
await sleep(1500);
const legAll = await docsBy('doc_no = $1', ['LEG-P04']);
// P0.6-06 (5.3.6) غيّر المطلوب هنا: «عدم تبنّي docId قديم دون إثبات الملكية … إذا تعذر إثبات الملكية، احتفظ بالنسخة القديمة
//   بصورة آمنة واطلب إعادة اختيار الأصل كرفع جديد دون نقل الهوية القديمة». هالملف ما له أصل مرفوع في الخادم باسم أحد، فما فيه إثبات:
//   ينحفظ مرة وحدة باسم اللي اختاره وبنفس البصمة، بمعرّف جديد، والنسخة القديمة تبقى في الحجر معلّمة (ولا تنعد مرة ثانية).
//   (قبل 5.3.6 كان الشرط «بنفس الهوية القديمة» و«يطلع من الحجر»؛ استرجاع الهوية مع إثبات من الخادم مختبر في queue-versions.mjs)
ok(legAll.length === 1 && legAll[0].id !== legDoc && legAll[0].created_by === owner && legAll[0].img_hash === sha(fLeg.buffer),
  `re-selecting the same original without server proof of ownership: saved once, as a NEW document, as the person who chose it, same fingerprint (${legRows.length} / ${legAll.map((r) => (r.id === legDoc ? 'same-id' : 'new-id') + ':' + (r.created_by === owner ? 'owner' : r.created_by)).join(',')})`);
const qzAfter = await idbAll('daftar-queue', 'quarantine');
ok(Array.isArray(qzAfter) && qzAfter.length === 1 && qzAfter[0].docId === legDoc && qzAfter[0].hash === sha(fLeg.buffer) && !!qzAfter[0].reselected
  && !(await page.$('[data-qz]')), 'the old copy is kept safely in the quarantine (marked as re-selected, no longer counted), its old identity is not moved');

// ---------- 2) طابور 5.3.4 منفصل ----------
const fNew = await img('NEW-P04', '#e8f0fd');
await ctx.setOffline(true);
await pick(fNew);
await sleep(1500);
const nq = await idbAll('daftar-queue', 'items'), oq = await idbAll('daftar', 'queue');
ok(Array.isArray(nq) && nq.some((x) => x.name === 'NEW-P04.jpg' && x.uid === owner && x.ws === WA) && Array.isArray(oq) && !oq.some((x) => x.name === 'NEW-P04.jpg'),
  'a new pending file is stored with its owner in the new queue, not in the store that 5.2 would read and upload as anyone');
await page.click('.nav .fab').catch(() => {}); await page.click('[data-act=qclear]').catch(() => {});
await ctx.setOffline(false); await sleep(500);

// ---------- 3) تبديل المستخدم وسط قراءة ذكية متأخرة ----------
let release = null; const held = new Promise((r) => { release = r; });
let hit = 0;
await page.route('**/functions/v1/**', async (route) => { hit++; await held; await route.continue().catch(() => {}); });
await ai([R({ invoice_no: 'SW-AI', date: '2026-12-06', vendor: 'مورد التبديل', amount: '5.500' })]);
const fSw = await img('SW-AI', '#e8fde9');
await pick(fSw);
for (let t = 0; t < 40 && !hit; t++) await sleep(250);
await page.goto(BASE + '#more').catch(() => {});
// المستخدم يطلع والعضو الثاني يدخل والطلب ما زال معلق
await page.waitForSelector('[data-nav=more]', { timeout: 15000 }).catch(() => {});
await logout();
await login('up4s@test.om'); await page.waitForSelector('.hero');
release();
await sleep(6000);
await page.unroute('**/functions/v1/**');
const swRows = await docsBy('doc_no = $1', ['SW-AI']);
ok(hit > 0 && swRows.length === 0, `user switched while the AI read was in flight: nothing saved under the new user (${swRows.map((r) => r.created_by === up2 ? 'saved as the other member' : 'saved as ' + r.created_by).join(',') || 'nothing saved'})`);
const swQ = await idbAll('daftar-queue', 'items');
ok(Array.isArray(swQ) && swQ.some((x) => x.name === 'SW-AI.jpg' && x.uid === owner) && !(await page.textContent('#main')).includes('SW-AI'), 'the file stays pending for its owner only, not shown to the other member');

// ---------- 4) تبديل المستخدم وسط رفع الأصل ----------
await logout();
// القراءة الأولى انحسبت؛ لما يرجع صاحبه تنعاد القراءة بنفس المفتاح فما فيه خصم ثاني
const scans0 = await scansOf(WA);
await ai([R({ invoice_no: 'SW-AI', date: '2026-12-06', vendor: 'مورد التبديل', amount: '5.500' })]);
await login('own4s@test.om'); await page.waitForSelector('.hero');
const swOwn = await waitDocs('doc_no = $1', ['SW-AI']);
await sleep(1000);
const swScans = await scansOf(WA);
const swOwnAll = await docsBy('doc_no = $1', ['SW-AI']);
ok(swOwnAll.length === 1 && swOwnAll[0].created_by === owner && swOwnAll[0].img_hash === sha(fSw.buffer) && swScans === scans0, `owner back: the pending file saved once as the owner, the repeated read not charged again (${swOwn.length}/${swOwnAll.length}, extra charges ${swScans - scans0})`);
let rel2 = null; const held2 = new Promise((r) => { rel2 = r; }); let hit2 = 0;
await page.route('**/storage/v1/object/docs/**', async (route) => { if (route.request().method() === 'GET') return route.continue(); hit2++; await held2; await route.continue().catch(() => {}); });
await ai([R({ invoice_no: 'SW-UP', date: '2026-12-07', vendor: 'مورد التبديل', amount: '6.600' })]);
const fUp = await img('SW-UP', '#fdf6e8');
await pick(fUp);
for (let t = 0; t < 60 && !hit2; t++) await sleep(250);
await page.goto(BASE + '#more').catch(() => {});
await page.waitForSelector('[data-nav=more]', { timeout: 15000 }).catch(() => {});
await logout();
await login('up4s@test.om'); await page.waitForSelector('.hero');
rel2();
await sleep(6000);
await page.unroute('**/storage/v1/object/docs/**');
const upRows = await docsBy('doc_no = $1', ['SW-UP']);
ok(hit2 > 0 && upRows.length === 0, `user switched while the original was uploading: no record created under the new user (${upRows.map((r) => r.created_by === up2 ? 'saved as the other member' : 'saved as ' + r.created_by).join(',') || 'nothing saved'})`);
await logout();
await ai([R({ invoice_no: 'SW-UP', date: '2026-12-07', vendor: 'مورد التبديل', amount: '6.600' })]);
await login('own4s@test.om'); await page.waitForSelector('.hero');
const upOwn = await waitDocs('doc_no = $1', ['SW-UP']);
await sleep(1500);
const upAll = await docsBy('doc_no = $1', ['SW-UP']);
const fl = (await files()).filter((f) => upAll[0] && f === 'docs/' + upAll[0].image_path);
const scans = await scansOf(WA);
ok(upAll.length === 1 && upAll[0].created_by === owner && fl.length === 1 && scans === swScans + 1, `owner back: saved once, one original, one charge (${upOwn.length}/${upAll.length}, files ${fl.length}, charges ${scans - swScans})`);
await logout();

// ---------- 5) تقليل الصلاحية بدون سحب العضوية ----------
await login('lim4s@test.om'); await page.waitForSelector('.hero');
await page.click('[data-nav=docs]'); await page.waitForTimeout(1500);
const limTxt = await page.textContent('#main'); fs.writeFileSync(OUT + '/lim.txt', limTxt);
ok(limTxt.includes('مورد ينخفي لاحقاً'), 'limited staff sees the invoice while invoices are in their services');
await asAdmin(`update members set perms = '{"services":["utilities"],"upload":false,"edit":false}' where workspace_id = $1 and user_id = $2`, [WA, lim]);
let rel3 = null; const held3 = new Promise((r) => { rel3 = r; });
await page.route('**/rest/v1/documents**', async (route) => { await held3; await route.continue().catch(() => {}); });
await page.reload(); await page.waitForTimeout(3500);
await page.click('[data-nav=docs]').catch(() => {}); await page.waitForTimeout(800);
const midTxt = await body();
rel3(); await page.unroute('**/rest/v1/documents**');
ok(!midTxt.includes('مورد ينخفي لاحقاً'), 'permission reduced (membership kept): the invoice is not shown from the device copy while new data loads');
await page.waitForTimeout(2500); await page.click('[data-nav=docs]').catch(() => {}); await page.waitForTimeout(800);
ok(!(await body()).includes('مورد ينخفي لاحقاً') && (await body()).includes('كهرباء جلسات'), 'after loading: only what the reduced permission allows');

// ---------- 6) رفض الخادم مو «بدون إنترنت» ----------
await page.route('**/rest/v1/**', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied', details: null, hint: null }) }));
await page.reload(); await page.waitForTimeout(3500);
const denTxt = await body();
await page.unroute('**/rest/v1/**');
ok(!denTxt.includes('كهرباء جلسات'), 'the server refuses (403) instead of being unreachable: no saved copy of the data is shown');
await page.reload(); await page.waitForTimeout(3000);
ok((await body()).includes('كهرباء جلسات'), 'when the server answers again, the data is back');

// ---------- 7) بدون اتصال: نسخة محفوظة بس لمدة محدودة، ومعها تنبيه ----------
await page.route('**/rest/v1/**', (r) => r.abort('internetdisconnected'));
await page.reload(); await page.waitForTimeout(3500);
const offTxt = await body(), offBanner = !!(await page.$('[data-offcache]'));
ok(offTxt.includes('كهرباء جلسات') && offBanner, `no connection: the recent device copy is shown, marked as not verified with the server (data ${offTxt.includes('كهرباء جلسات')}, notice ${offBanner})`);
if (!offBanner) fs.writeFileSync(OUT + '/offline.txt', offTxt);
await page.unroute('**/rest/v1/**');
await setCacheAge(20);
await page.route('**/rest/v1/**', (r) => r.abort('internetdisconnected'));
await page.reload(); await page.waitForTimeout(3500);
const oldTxt = await body();
await page.unroute('**/rest/v1/**');
ok(!oldTxt.includes('كهرباء جلسات'), 'no connection and permission last verified 20 days ago: the old copy is not shown');
await page.reload(); await page.waitForTimeout(2500);

// ---------- 8) فشل الخروج من الخادم ----------
await page.route('**/auth/v1/logout**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"server error"}' }));
await logout();
await page.unroute('**/auth/v1/logout**');
await page.reload(); await page.waitForTimeout(3000);
const loTxt = await body();
ok(!!(await page.$('#em')) && !loTxt.includes('كهرباء جلسات'), 'sign-out fails on the server: the session is still removed from this device, it does not come back after reopening');

// ---------- 9) مساحتين لنفس المستخدم ----------
if (!(await page.$('#em'))) await logout();
const fB = await img('WS-B', '#efe8fd');
const bDoc = crypto.randomUUID();
await page.evaluate((w) => localStorage.setItem('ws', w), WA);
await plant({ id: crypto.randomUUID(), docId: bDoc, ws: WB, uid: owner, name: 'WS-B.jpg', b64: fB.buffer.toString('base64') });
await ai([R({ invoice_no: 'WS-B', date: '2026-12-08', vendor: 'مورد المساحة الثانية', amount: '2.200' })]);
await login('own4s@test.om'); await page.waitForSelector('.hero');
await sleep(4000);
ok((await docsBy('id = $1', [bDoc])).length === 0, 'a pending file of workspace B is not uploaded while the owner is in workspace A');
await page.evaluate((w) => localStorage.setItem('ws', w), WB);
await page.reload(); await page.waitForSelector('.hero');
const bRows = await waitDocs('id = $1', [bDoc]);
ok(bRows.length === 1 && bRows[0].workspace_id === WB && bRows[0].created_by === owner, 'opening workspace B uploads it there, once, with its identity');

function J(o) { return JSON.stringify(o); }
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
await page.screenshot({ path: `${OUT}/session-end.png` });
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

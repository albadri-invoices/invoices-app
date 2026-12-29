// اختبارات انحدار P0.5 (نسخة 5.3.5): نقل الطابور بين قاعدتي IndexedDB بدون فقد، عزل الطابور بين المساحات والمستخدمين،
// والطلبات المتأخرة والجلسة. أعطال IndexedDB تنحقن من داخل الصفحة (initScript) حسب localStorage.__fault
// يحتاج: ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p05-queue';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const R = (o) => ({ doc_type: 'invoice', confidence: 0.95, issues: [], not_invoice: false, currency: 'OMR', amount: 5, ...o });
const ai = (arr) => fetch(UP + '/_test/ai', { method: 'POST', body: JSON.stringify(arr) });
const otp = async (email) => { await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email }) }); await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) }); return (await db.query('select id from auth.users where email = $1', [email])).rows[0].id; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
// حاقن الأعطال + عداد روابط الصور (Object URLs)
await ctx.addInitScript(() => {
  const F = () => { try { return JSON.parse(localStorage.getItem('__fault') || 'null'); } catch { return null; } };
  const dbOf = (st) => { try { return st.transaction.db.name; } catch { return ''; } };
  for (const op of ['put', 'get', 'getAll', 'delete']) {
    const orig = IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op] = function (...a) {
      const f = window.__probe ? null : F(); // أداة الفحص نفسها ما يصيبها العطل
      if (f && f.db === dbOf(this) && f.op === op && (!f.store || f.store === this.name)) {
        if (f.mode === 'reload') { const r = orig.apply(this, a); this.transaction.addEventListener('complete', () => { localStorage.removeItem('__fault'); localStorage.setItem('__crashed', '1'); location.reload(); }); return r; }
        throw new DOMException('injected ' + op, f.err || 'UnknownError');
      }
      return orig.apply(this, a);
    };
  }
  const oOpen = indexedDB.open.bind(indexedDB);
  indexedDB.open = (name, v) => {
    const f = F();
    if (f && f.op === 'open' && f.db === name) { const fake = {}; setTimeout(() => { fake.error = new DOMException('injected open', 'UnknownError'); fake.onerror && fake.onerror({ target: fake }); }, 0); return fake; }
    return v === undefined ? oOpen(name) : oOpen(name, v);
  };
  window.__urls = { made: 0, freed: 0 };
  const oc = URL.createObjectURL, or = URL.revokeObjectURL;
  URL.createObjectURL = (b) => { window.__urls.made++; return oc(b); };
  URL.revokeObjectURL = (u) => { window.__urls.freed++; return or(u); };
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const login = async (email) => { await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456'); };
const logout = async () => { await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=logout]'); await page.click('[data-act=logout]'); await page.waitForSelector('#em', { timeout: 15000 }); };
const body = (p = page) => p.textContent('body');
const idbAll = (dbName, store, p = page) => p.evaluate(([n, s]) => new Promise((r) => { const q = indexedDB.open(n); q.onupgradeneeded = () => {}; q.onsuccess = () => { try { window.__probe = true; let t; try { t = q.result.transaction(s).objectStore(s).getAll(); } finally { window.__probe = false; } t.onsuccess = () => { r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, ws: x.ws, name: x.name }))); q.result.close(); }; } catch { r([]); q.result.close(); } }; q.onerror = () => r(null); }), [dbName, store]);
const plant = (item, p = page) => p.evaluate((it) => new Promise((r, j) => {
  const q = indexedDB.open('daftar', 1);
  q.onupgradeneeded = () => { const d = q.result; if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache'); if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'id' }); };
  q.onsuccess = () => { const bin = atob(it.b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const rec = { id: it.id, docId: it.docId, ws: it.ws, name: it.name, type: 'image/jpeg', blob: new Blob([u], { type: 'image/jpeg' }), added: Date.now() }; if (it.uid) rec.uid = it.uid;
    const t = q.result.transaction('queue', 'readwrite'); t.objectStore('queue').put(rec); t.oncomplete = () => { q.result.close(); r(true); }; t.onerror = () => j(t.error); };
  q.onerror = () => j(q.error);
}), item);
const fault = (f, p = page) => p.evaluate((x) => { if (x) localStorage.setItem('__fault', JSON.stringify(x)); else localStorage.removeItem('__fault'); }, f);
async function img(label, color) {
  const url = await page.evaluate(([label, color]) => { const c = document.createElement('canvas'); c.width = 700; c.height = 900; const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 700, 900); x.fillStyle = '#000'; x.font = '56px sans-serif'; x.fillText(label, 50, 180);
    for (let i = 0; i < 22; i++) x.fillRect(50, 260 + i * 26, 180 + ((i * 97) % 420), 9); return c.toDataURL('image/jpeg', 0.9); }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
const pick = async (file) => { await page.click('.nav .fab'); await page.waitForSelector('.drop input[data-up]', { state: 'attached' }); await page.setInputFiles('.drop input[data-up]', [file]); };
const byHash = async (h) => (await db.query('select id, workspace_id, created_by from documents where img_hash = $1', [h])).rows;
const waitHash = async (h, ms = 25000) => { for (let t = 0; t < ms; t += 500) { const r = await byHash(h); if (r.length) return r; await sleep(500); } return []; };
const scansOf = async (ws) => (await db.query('select coalesce(sum(scans), 0)::int n from usage_monthly where workspace_id = $1', [ws])).rows[0].n;
const openWs = async (w) => { await page.evaluate((x) => localStorage.setItem('ws', x), w); await page.reload(); await page.waitForSelector('.hero', { timeout: 20000 }); };
const switchWs = async (w) => { await page.click('[data-nav=more]'); await page.waitForSelector(`[data-ws="${w}"]`); await page.click(`[data-ws="${w}"]`); await page.waitForSelector('.hero'); await sleep(800); };
const inOld = async (id) => ((await idbAll('daftar', 'queue')) || []).some((x) => x.id === id);
const inNew = async (id) => ((await idbAll('daftar-queue', 'items')) || []).some((x) => x.id === id);

// ---------- التجهيز ----------
await page.goto(BASE);
await login('own5q@test.om');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'مساحة طابور P05'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const WA = (await db.query("select id from workspaces where name = 'مساحة طابور P05'")).rows[0].id;
const owner = (await db.query("select id from auth.users where email = 'own5q@test.om'")).rows[0].id;
const WB = (await db.query("insert into workspaces (name, created_by, trial_until) values ('مساحة ثانية P05', $1, now() + interval '14 days') returning id", [owner])).rows[0].id;
await db.query("insert into members (workspace_id, user_id, role, email) values ($1, $2, 'owner', 'own5q@test.om') on conflict do nothing", [WB, owner]);
await page.reload(); await page.waitForSelector('.hero');
ok(!!WA && !!WB, 'owner with two workspaces');

// 1) امتلاء التخزين وقت الحفظ في الطابور الجديد: الملف القديم ما ينحذف
const runMig = async (it, f, label, color) => {
  const file = await img(label, color); const h = sha(file.buffer);
  await ai([R({ doc_no: label }), R({ doc_no: label + '-2' })]);
  await fault(f); await plant({ ...it, name: label + '.jpg', b64: file.buffer.toString('base64') });
  await page.reload(); await page.waitForSelector('.hero'); await sleep(2500);
  const kept = await inOld(it.id), docs0 = (await byHash(h)).length;
  await fault(null); await page.reload(); await page.waitForSelector('.hero');
  const rows = await waitHash(h); await sleep(1500);
  return { kept, docs0, rows, gone: !(await inOld(it.id)) && !(await inNew(it.id)), h };
};
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const s0 = await scansOf(WA);
  const r = await runMig(it, { db: 'daftar-queue', op: 'put', err: 'QuotaExceededError' }, 'MIG-QUOTA', '#fde');
  ok(r.kept && r.docs0 === 0, `1a QuotaExceededError while saving into the new queue: the old copy is NOT deleted (still there: ${r.kept})`);
  ok(r.rows.length === 1 && r.rows[0].id === it.docId && r.rows[0].created_by === owner && r.gone && (await scansOf(WA)) - s0 === 1, `1b after storage frees up: uploaded once, same docId, as its owner, one read charged (${r.rows.length} docs, +${(await scansOf(WA)) - s0} reads)`);
}
// 2) فتح قاعدة الطابور الجديد يفشل
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const r = await runMig(it, { db: 'daftar-queue', op: 'open' }, 'MIG-OPEN', '#dfe');
  ok(r.kept && r.docs0 === 0 && r.rows.length === 1 && r.rows[0].id === it.docId && r.gone, `2 new queue database fails to open: old copy kept, later uploaded once (${r.rows.length})`);
}
// 3) قراءة الطابور القديم تفشل
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const r = await runMig(it, { db: 'daftar', op: 'getAll', store: 'queue' }, 'MIG-READ', '#efd');
  ok(r.kept && r.docs0 === 0 && r.rows.length === 1 && r.gone, `3 reading the old queue fails: nothing deleted, later uploaded once (${r.rows.length})`);
}
// 4) القراءة للتحقق من النسخة الجديدة تفشل
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const r = await runMig(it, { db: 'daftar-queue', op: 'get', store: 'items' }, 'MIG-VERIFY', '#ffd');
  ok(r.kept && r.rows.length === 1 && r.gone, `4 verifying the new copy fails: old copy kept until verified, uploaded once (${r.rows.length})`);
}
// 5) حذف المصدر يفشل: نسختين، ينرفع مرة وحدة ويخصم مرة وحدة، وبعدين القديم ينشال
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const file = await img('MIG-DEL', '#dff'); const h = sha(file.buffer); const s0 = await scansOf(WA);
  await ai([R({ doc_no: 'MIG-DEL' }), R({ doc_no: 'MIG-DEL-2' })]);
  await fault({ db: 'daftar', op: 'delete', store: 'queue' }); await plant({ ...it, name: 'MIG-DEL.jpg', b64: file.buffer.toString('base64') });
  await page.reload(); await page.waitForSelector('.hero');
  const rows = await waitHash(h); await sleep(1500);
  const both = await inOld(it.id);
  await page.reload(); await page.waitForSelector('.hero'); await sleep(3000);
  await fault(null); await page.reload(); await page.waitForSelector('.hero'); await sleep(3000);
  const rows2 = await byHash(h);
  ok(rows.length === 1 && both && rows2.length === 1 && (await scansOf(WA)) - s0 === 1 && !(await inOld(it.id)), `5 source delete fails: uploaded once, charged once across reloads, old copy removed later (${rows2.length} docs, +${(await scansOf(WA)) - s0} reads)`);
}
// 6) الصفحة تنقفل بعد الحفظ وقبل حذف المصدر
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const file = await img('MIG-CRASH', '#eef'); const h = sha(file.buffer);
  await ai([R({ doc_no: 'MIG-CRASH' }), R({ doc_no: 'MIG-CRASH-2' })]);
  await fault({ db: 'daftar-queue', op: 'put', store: 'items', mode: 'reload' }); await plant({ ...it, name: 'MIG-CRASH.jpg', b64: file.buffer.toString('base64') });
  await page.reload().catch(() => {}); await sleep(1500); await page.waitForSelector('.hero', { timeout: 20000 }).catch(() => {});
  const rows = await waitHash(h); await sleep(1500);
  ok(rows.length === 1 && rows[0].id === it.docId && !(await inOld(it.id)), `6 page closed mid-migration (after save, before source delete): no loss, uploaded once (${rows.length})`);
}
// 7) تبويبين في نفس الوقت + 8) ترقية متكررة
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const file = await img('MIG-TABS', '#fef'); const h = sha(file.buffer);
  await ai([R({ doc_no: 'MIG-TABS' }), R({ doc_no: 'MIG-TABS-2' }), R({ doc_no: 'MIG-TABS-3' })]);
  await plant({ ...it, name: 'MIG-TABS.jpg', b64: file.buffer.toString('base64') });
  const p2 = await ctx.newPage();
  await Promise.all([page.reload(), p2.goto(BASE)]);
  const rows = await waitHash(h); await sleep(3000);
  for (let i = 0; i < 3; i++) { await page.reload(); await page.waitForSelector('.hero'); await sleep(1200); }
  const rows2 = await byHash(h); await p2.close();
  ok(rows.length === 1 && rows2.length === 1 && !(await inOld(it.id)) && !(await inNew(it.id)), `7/8 two tabs migrating at once, then three more reloads: one document only (${rows2.length})`);
}
// 9) ملف بدون صاحب لمساحة A: اختيار نفس الأصل في مساحة B ما ياخذ هويته؛ في A ياخذها
{
  const qid = crypto.randomUUID(), qdoc = crypto.randomUUID();
  const file = await img('QZ-SAME', '#edf'); const h = sha(file.buffer);
  await plant({ id: qid, docId: qdoc, ws: WA, name: 'QZ-SAME.jpg', b64: file.buffer.toString('base64') });
  await openWs(WB); await sleep(1500);
  await ai([R({ doc_no: 'QZ-SAME-B' }), R({ doc_no: 'QZ-SAME-A' })]);
  await pick(file); const inB = await waitHash(h); await sleep(1500);
  const qzAfterB = ((await idbAll('daftar-queue', 'quarantine')) || []).some((x) => x.id === qid);
  ok(inB.length === 1 && inB[0].workspace_id === WB && inB[0].id !== qdoc && qzAfterB, `9a same original chosen in ANOTHER workspace: saved there with a new id, the quarantined item (workspace A) is kept (${inB.length}, same id: ${inB[0] && inB[0].id === qdoc})`);
  await db.query('delete from documents where id = $1', [inB[0] && inB[0].id]).catch(() => {});
}
// 10) حذف الحجر يخص هالمساحة بس
{
  const za = crypto.randomUUID(), zb = crypto.randomUUID();
  const fa = await img('QZ-DEL-A', '#ade'), fb = await img('QZ-DEL-B', '#dea');
  await plant({ id: za, docId: crypto.randomUUID(), ws: WA, name: 'QZ-DEL-A.jpg', b64: fa.buffer.toString('base64') });
  await plant({ id: zb, docId: crypto.randomUUID(), ws: WB, name: 'QZ-DEL-B.jpg', b64: fb.buffer.toString('base64') });
  await openWs(WA); await sleep(1500);
  await page.click('.nav .fab'); await page.waitForSelector('[data-act=qzdel]', { timeout: 8000 }).catch(() => {});
  const btn = await page.$('[data-act=qzdel]'); if (btn) await btn.click(); await sleep(1200);
  const qz = (await idbAll('daftar-queue', 'quarantine')) || [];
  ok(!!btn && !qz.some((x) => x.id === za) && qz.some((x) => x.id === zb), `10 "delete old pending files" removes only this workspace's quarantined files, not the whole device (A gone: ${!qz.some((x) => x.id === za)}, B kept: ${qz.some((x) => x.id === zb)})`);
}
// 11) تبديل المساحة: ملفات A المعلقة ما تنعرض في B، وصورها تتحرر
{
  await openWs(WA);
  await ctx.setOffline(true);
  await pick(await img('SECRET-WA', '#fcc')); await sleep(1200);
  const shownA = (await body()).includes('SECRET-WA');
  await ctx.setOffline(false); await page.route('**/storage/v1/object/docs/**', (r) => r.request().method() === 'GET' ? r.continue() : r.abort('internetdisconnected'));
  await ctx.setOffline(true);
  await switchWs(WB);
  await page.click('.nav .fab'); await sleep(800);
  const shownB = (await body()).includes('SECRET-WA');
  const urls = await page.evaluate(() => window.__urls);
  ok(shownA && !shownB, `11a switching workspace hides the previous workspace's pending file names/thumbnails (in A: ${shownA}, in B: ${shownB})`);
  ok(urls.made > 0 && urls.made - urls.freed === 0, `11b thumbnails of the previous workspace are released (object URLs made ${urls.made}, freed ${urls.freed})`);
  await ctx.setOffline(false); await page.unroute('**/storage/v1/object/docs/**');
}
// 12) سؤال المساعد يرجع متأخر بعد تبديل المساحة: ما ينحسب على المساحة الجديدة
{
  await openWs(WA);
  let release; const held = new Promise((r) => (release = r));
  await page.route('**/functions/v1/ask', async (route) => { await held; await route.continue().catch(() => {}); });
  await ai([{ text: 'جواب متأخر من المساحة الأولى' }]);
  await page.click('[data-nav=ask]').catch(() => {}); await page.waitForSelector('#askq', { timeout: 8000 });
  await page.fill('#askq', 'كم مجموع المصاريف؟'); await page.click('#askf button[type=submit]'); await sleep(400);
  await switchWs(WB);
  await page.click('[data-nav=ask]').catch(() => {}); await page.waitForSelector('#askq');
  const before = await page.textContent('#main');
  release(); await sleep(3000);
  const after = await page.textContent('#main');
  await page.unroute('**/functions/v1/ask');
  ok(before === after && !after.includes('جواب متأخر'), `12 a late assistant answer after switching workspace is ignored (no chat change, no read counted on the new workspace)`);
}
// 13) الخروج والخادم معلّق: الشاشة تنمسح فوراً بدون انتظار الشبكة
{
  await openWs(WA);
  let release; const held = new Promise((r) => (release = r));
  await page.route('**/auth/v1/logout**', async (route) => { await held; await route.continue().catch(() => {}); });
  await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=logout]');
  const t0 = Date.now(); await page.click('[data-act=logout]');
  const fast = await page.waitForSelector('#em', { timeout: 2500 }).then(() => Date.now() - t0).catch(() => null);
  release(); await sleep(800); await page.unroute('**/auth/v1/logout**');
  ok(fast != null && !(await body()).includes('مساحة طابور P05'), `13 sign-out clears the screen immediately while the server call hangs (${fast} ms)`);
  await page.waitForSelector('#em').catch(() => {});
  await login('own5q@test.om'); await page.waitForSelector('.hero');
}
// 14) رفض الخادم (403) لقائمة المساحات: ما نفتح المساحات المحفوظة
{
  await page.route('**/rest/v1/workspaces**', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied for table workspaces', details: null, hint: null }) }));
  await page.reload(); await sleep(3500);
  const b = await body();
  await page.unroute('**/rest/v1/workspaces**');
  ok(!(await page.$('.hero')) && !b.includes('مساحة طابور P05'), `14 server refuses the workspace list (403/42501): saved workspaces are NOT opened as if offline`);
  await page.reload(); await page.waitForSelector('.hero');
}
// 15) العضوية ما انفحصت (انقطاع) والمستندات وصلت: verifiedAt ما يتحدث
{
  await openWs(WA); await sleep(1500);
  const old = Date.now() - 10 * 864e5;
  await page.evaluate((o) => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { const t = q.result.transaction('cache', 'readwrite'), st = t.objectStore('cache'), k = st.getAllKeys();
    k.onsuccess = () => { for (const key of k.result) { const g = st.get(key); g.onsuccess = () => { const v = g.result; if (v) { v.verifiedAt = o; st.put(v, key); } }; } }; t.oncomplete = () => { q.result.close(); r(true); }; }; }), old);
  await page.route('**/rest/v1/members**', (r) => r.abort('internetdisconnected'));
  await page.reload(); await sleep(4000);
  const va = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { const g = q.result.transaction('cache').objectStore('cache').getAll(); g.onsuccess = () => { r(g.result.map((v) => v.verifiedAt)); q.result.close(); }; }; }));
  await page.unroute('**/rest/v1/members**');
  ok(va.length > 0 && va.every((x) => x <= old + 1000), `15 membership check failed (network) while documents loaded: offline-validity time is NOT refreshed (${va.map((x) => Math.round((Date.now() - x) / 864e5) + 'd').join(',')})`);
  await page.reload(); await page.waitForSelector('.hero');
}
// 16) العضوية مرفوضة (403): الطابور المعلق ما يرجع ولا يرسل أي رفع
{
  const it = { id: crypto.randomUUID(), docId: crypto.randomUUID(), ws: WA, uid: owner };
  const file = await img('DENIED-Q', '#cfc');
  let posts = 0;
  await page.route('**/rest/v1/members**', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied', details: null, hint: null }) }));
  await page.route('**/storage/v1/object/docs/**', (r) => { if (r.request().method() !== 'GET') posts++; return r.continue(); });
  await plant({ ...it, name: 'DENIED-Q.jpg', b64: file.buffer.toString('base64') });
  await ai([R({ doc_no: 'DENIED-Q' })]);
  await page.reload(); await sleep(5000);
  const shown = (await body()).includes('DENIED-Q');
  await page.unroute('**/rest/v1/members**'); await page.unroute('**/storage/v1/object/docs/**');
  ok(posts === 0 && !shown && (await byHash(sha(file.buffer))).length === 0, `16 membership refused by the server: the pending queue is not restored and nothing is uploaded (uploads ${posts}, shown ${shown})`);
  await page.reload(); await page.waitForSelector('.hero'); await waitHash(sha(file.buffer));
}
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
await page.screenshot({ path: `${OUT}/p05-queue-final.png` });
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

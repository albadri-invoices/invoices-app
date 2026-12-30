// اختبار P0.6-06 (5.3.6): ملفات معلقة من الإصدارات الفعلية (ملفات git): 5.2 و5.3.3 و5.3.4 و5.3.5 ← 5.3.6 ← تراجع لـ5.3.5 ← رجوع لـ5.3.6
// لكل إصدار: المالك يختار ملف بدون إنترنت فيتخزن في طابور ذاك الإصدار كما هو، وبعدين يفتح 5.3.6 مستخدم ثاني (عضو بنفس المساحة) قبل المالك.
// المطلوب: ما ينسب لأول مستخدم، ما تنعرض معلوماته، ما ينرفع تلقائياً بدون صاحب، الملف ما يضيع، ينرفع مرة وحدة لصاحبه،
// وملف 5.2 (بدون صاحب) ما ياخذ هويته القديمة إلا بإثبات من الخادم. يحتاج ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const UP = 'http://127.0.0.1:8090', PORT = 8445, HOST = `http://127.0.0.1:${PORT}`;
const OUT = process.env.OUT || '/tmp/queue-versions'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tag = Date.now().toString(36);

// ملفات كل إصدار من git كما انشرت
const REFS = { '5.2': 'backup-5.2-pre-p0', '5.3.3': '12f9064cc274cf4dca329e0a0822a80f713649cf', '5.3.4': '803d059caf8dfb834c70a56aeed85d2d754d4a0b', '5.3.5': '789c8f10c41d26284458139b0cfe69f84fd2cb46' };
const DIRS = {};
for (const [v, ref] of Object.entries(REFS)) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'qv-' + v + '-'));
  execSync(`git -C "${ROOT}" archive ${ref} web | tar -x -C "${t}"`);
  DIRS[v] = path.join(t, 'web');
  const appSha = sha(fs.readFileSync(path.join(DIRS[v], 'app.js'))).slice(0, 16);
  console.log(`NOTE ${v}: ${execSync(`git -C "${ROOT}" rev-parse ${ref}`).toString().trim()} app.js sha256:${appSha}`);
}
DIRS['5.3.6'] = process.env.NEW_WEB || path.join(ROOT, 'web');
console.log(`NOTE 5.3.6: working tree app.js sha256:${sha(fs.readFileSync(path.join(DIRS['5.3.6'], 'app.js'))).slice(0, 16)}`);
let webDir = DIRS['5.2'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const API = /^\/(rest|auth|storage|functions|anthropic|_test)\//;
const server = http.createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (!API.test(p) && p !== '/config.js') {
      const fp = path.join(webDir, p === '/' ? 'index.html' : p);
      if (!fp.startsWith(webDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end('nf'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': 'no-store' }); return res.end(fs.readFileSync(fp));
    }
    const chunks = []; for await (const c of req) chunks.push(c);
    const h = { ...req.headers }; delete h.host; delete h['accept-encoding'];
    const r = await fetch(UP + req.url, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: 'manual' });
    let body = Buffer.from(await r.arrayBuffer());
    if (p === '/config.js') body = Buffer.from(body.toString('utf8').replaceAll(UP, HOST));
    const out = {}; r.headers.forEach((v, k) => { if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k)) out[k] = v; });
    res.writeHead(r.status, out); res.end(body);
  } catch (e) { res.writeHead(502); res.end(String(e)); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const otp = async (email) => { await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email }) }); return (await (await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) })).json()); };
const browser = await chromium.launch();
const errors = [];
const login = async (p, email) => { await p.waitForSelector('#em', { timeout: 20000 }); await p.fill('#em', email); await p.click('button[type=submit]'); await p.waitForSelector('#code'); await p.fill('#code', '123456'); };
const logout = async (p) => { await p.click('[data-nav=more]'); await p.waitForSelector('[data-act=logout]'); await p.click('[data-act=logout]'); await p.waitForSelector('#em', { timeout: 15000 }); };
// قراءة بدون إنشاء: لو القاعدة مو موجودة نلغي الإنشاء (ما نترك قاعدة فاضية تأثر على التطبيق)
const idb = (p, dbName, store) => p.evaluate(([n, s]) => new Promise((r) => { const q = indexedDB.open(n); q.onupgradeneeded = () => { q.transaction.abort(); }; q.onsuccess = () => { try { const t = q.result.transaction(s).objectStore(s).getAll(); t.onsuccess = () => { r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, ws: x.ws, name: x.name, hash: x.hash || null, reselected: x.reselected || null, size: x.blob ? x.blob.size : 0 }))); q.result.close(); }; } catch (e) { r([]); q.result.close(); } }; q.onerror = () => r([]); }), [dbName, store]);
const allQ = async (p) => ({ old: await idb(p, 'daftar', 'queue'), items: await idb(p, 'daftar-queue', 'items'), qz: await idb(p, 'daftar-queue', 'quarantine') });
async function img(p, label, color) {
  const url = await p.evaluate(([label, color]) => { const c = document.createElement('canvas'); c.width = 760; c.height = 980; const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 760, 980); x.fillStyle = '#000'; x.font = '58px sans-serif'; x.fillText(label, 50, 190);
    for (let i = 0; i < 24; i++) x.fillRect(50, 280 + i * 26, 190 + ((i * 83) % 450), 9); return c.toDataURL('image/jpeg', 0.9); }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
const byHash = async (h) => (await db.query('select id, created_by, workspace_id from documents where img_hash = $1', [h])).rows;
const waitHash = async (h, ms = 30000) => { for (let t = 0; t < ms; t += 500) { const r = await byHash(h); if (r.length) return r; await sleep(500); } return []; };
const ai = (arr) => fetch(UP + '/_test/ai', { method: 'POST', body: JSON.stringify(arr) });
const R = (o) => ({ doc_type: 'invoice', confidence: 0.95, issues: [], not_invoice: false, currency: 'OMR', ...o });
const dropSession = (p) => p.evaluate(() => { for (const k of Object.keys(localStorage)) if (/^sb-/.test(k)) localStorage.removeItem(k); });

// مالك + عضو ثاني يقدر يرفع في نفس المساحة
const O = await otp(`qv-own-${tag}@test.om`), X = await otp(`qv-x-${tag}@test.om`);
const WA = (await db.query("insert into workspaces (name, created_by, trial_until) values ($1, $2, now() + interval '14 days') returning id", [`طابور الإصدارات ${tag}`, O.user.id])).rows[0].id;
await db.query("insert into members (workspace_id, user_id, role, email) values ($1, $2, 'owner', $3)", [WA, O.user.id, `qv-own-${tag}@test.om`]);
await db.query(`insert into members (workspace_id, user_id, role, email, perms) values ($1, $2, 'editor', $3, '{"upload":true,"edit":true}')`, [WA, X.user.id, `qv-x-${tag}@test.om`]);
await db.query("insert into documents (workspace_id, kind, doc_no, amount, currency, currency_confirmed) values ($1, 'invoice', 'QV-SEED', 1, 'OMR', true)", [WA]);

const results = {};
for (const V of ['5.2', '5.3.3', '5.3.4', '5.3.5']) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
  const open = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(`${V}: ${e.message}`)); p.on('dialog', (d) => d.accept()); await p.goto(HOST + '/'); return p; };
  // 1) الإصدار القديم: المالك يدخل، ويختار ملف بدون إنترنت
  webDir = DIRS[V];
  let p = await open();
  await login(p, `qv-own-${tag}@test.om`); await p.waitForSelector('.hero', { timeout: 20000 });
  const file = await img(p, `QV-${V}-${tag}`, ['#eef', '#efe', '#fee', '#ffe'][Object.keys(REFS).indexOf(V)]); const h = sha(file.buffer);
  await ctx.setOffline(true);
  await p.click('.fab'); await p.waitForSelector('.drop input[data-up]', { state: 'attached' }); await p.setInputFiles('.drop input[data-up]', [file]);
  await sleep(2500);
  const q0 = await allQ(p); const rec = [...q0.old, ...q0.items].find((x) => x.size === file.buffer.length) || {};
  ok(!!rec.id && !!rec.docId, `${V}: the real ${V} app stored the offline file in its own queue (${q0.old.length ? 'daftar/queue' : 'daftar-queue'}; owner recorded: ${rec.uid ? 'yes' : 'no'})`);
  await dropSession(p); await p.close(); await ctx.setOffline(false);

  // 2) ترقية لـ5.3.6، والمستخدم الثاني X يدخل أول على نفس الجهاز
  webDir = DIRS['5.3.6'];
  p = await open(); await login(p, `qv-x-${tag}@test.om`); await p.waitForSelector('.hero', { timeout: 20000 }); await sleep(3000);
  await p.click('.nav .fab').catch(() => {}); await sleep(1000);
  const xText = await p.textContent('body'); const q1 = await allQ(p); const upX = await byHash(h);
  await p.screenshot({ path: `${OUT}/${V}-other-user.png` });
  const keptX = q1.items.some((x) => x.id === rec.id && x.uid === O.user.id) || q1.qz.some((x) => x.id === rec.id);
  const movedX = q1.old.length === 0;
  ok(upX.length === 0 && keptX && movedX && !xText.includes(`QV-${V}-${tag}`), `${V}→5.3.6, another member logs in first: nothing uploaded under them (${upX.length}), the file is kept on the device (${keptX}) and moved out of the old store (${movedX}), its name is not shown`);
  await logout(p);

  console.log(`NOTE ${V} device after other user: ${JSON.stringify({ old: q1.old.map((x) => [x.id.slice(0, 8), !!x.uid]), items: q1.items.map((x) => [x.id.slice(0, 8), x.uid === O.user.id]), qz: q1.qz.map((x) => x.id.slice(0, 8)), rec: rec.id && rec.id.slice(0, 8) })}`);
  // 3) المالك يدخل: ملفه (لو معروف صاحبه) ينرفع مرة وحدة باسمه وبنفس هويته؛ ملف 5.2 (بدون صاحب) يبقى في الحجر
  if (rec.uid) await ai([R({ doc_no: `QV-${V}` })]);
  await login(p, `qv-own-${tag}@test.om`); await p.waitForSelector('.hero', { timeout: 20000 });
  let rows;
  if (rec.uid) {
    rows = await waitHash(h); await sleep(2000); rows = await byHash(h);
    ok(rows.length === 1 && rows[0].created_by === O.user.id && rows[0].id === rec.docId, `${V}→5.3.6: the owner's pending file is uploaded once, as the owner, with its identity (${rows.length})`);
  } else {
    await sleep(4000); const q2 = await allQ(p); rows = await byHash(h);
    ok(rows.length === 0 && q2.qz.some((x) => x.id === rec.id && x.hash === h), `${V}→5.3.6: the ownerless 5.2 file is quarantined, not uploaded under anyone, kept with its fingerprint`);
    // المالك يختار نفس الأصل: ما فيه أصل مرفوع باسمه في الخادم = رفع جديد بمعرّف جديد، ونسخة الحجر تبقى
    await ai([R({ doc_no: `QV-${V}-NEW` })]);
    await p.click('.nav .fab'); await p.waitForSelector('.drop input[data-up]', { state: 'attached' }); await p.setInputFiles('.drop input[data-up]', [file]);
    rows = await waitHash(h); await sleep(2000); rows = await byHash(h); const q3 = await allQ(p);
    ok(rows.length === 1 && rows[0].id !== rec.docId && rows[0].created_by === O.user.id && q3.qz.some((x) => x.id === rec.id && x.reselected),
      `${V}→5.3.6: re-selecting the same original WITHOUT server proof of ownership uploads it once as a NEW document (new id ${rows[0] && rows[0].id !== rec.docId}), the old copy kept and marked`);
  }
  await p.close();

  // 4) تراجع لملفات 5.3.5 ثم رجوع لـ5.3.6: ما يتكرر ولا يضيع
  webDir = DIRS['5.3.5']; p = await open(); await p.waitForSelector('.hero', { timeout: 20000 }); await sleep(4000);
  const rb = await byHash(h); const qrb = await allQ(p); await p.close();
  webDir = DIRS['5.3.6']; p = await open(); await p.waitForSelector('.hero', { timeout: 20000 }); await sleep(4000);
  const ru = await byHash(h); const qru = await allQ(p);
  const qzKept = rec.uid ? true : qru.qz.some((x) => x.id === rec.id);
  ok(rb.length === 1 && ru.length === 1 && qzKept && !qrb.items.some((x) => x.id === rec.id) && !qru.items.some((x) => x.id === rec.id),
    `${V}→5.3.6→5.3.5→5.3.6: still exactly one document (${rb.length}/${ru.length}), nothing re-queued, the quarantined original still kept (${qzKept})`);
  results[V] = { docId: rec.docId, uid: !!rec.uid, rows: ru.length };
  await p.close(); await ctx.close();
}

// 4ب) قاعدة الطابور موجودة بس فاضية (بدون مخازن، مثل انقطاع وقت إنشائها): 5.3.6 يصلحها والملف القديم ينتقل وينرفع لصاحبه
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
  webDir = DIRS['5.3.3']; let p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('emptydb: ' + e.message)); await p.goto(HOST + '/');
  await login(p, `qv-own-${tag}@test.om`); await p.waitForSelector('.hero', { timeout: 20000 });
  const file = await img(p, 'QV-EMPTYDB-' + tag, '#fdf'); const h = sha(file.buffer);
  await ctx.setOffline(true); await p.click('.fab'); await p.waitForSelector('.drop input[data-up]', { state: 'attached' }); await p.setInputFiles('.drop input[data-up]', [file]); await sleep(2500);
  await p.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar-queue', 1); q.onupgradeneeded = () => {}; q.onsuccess = () => { q.result.close(); r(true); }; }));
  await p.close(); await ctx.setOffline(false);
  await ai([R({ doc_no: 'QV-EMPTYDB' })]);
  webDir = DIRS['5.3.6']; p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('emptydb: ' + e.message)); await p.goto(HOST + '/'); await p.waitForSelector('.hero', { timeout: 20000 });
  let rows = await waitHash(h); await sleep(1500); rows = await byHash(h); const q = await allQ(p);
  ok(rows.length === 1 && rows[0].created_by === O.user.id && q.old.length === 0, `an empty queue database left behind (no stores) is rebuilt: the 5.3.3 pending file moves over and uploads once (${rows.length})`);
  await ctx.close();
}
// 5) إثبات الملكية من الخادم: أصل انرفع فعلاً باسم المالك (السجل ما انحفظ) = الهوية القديمة ترجع، مرة وحدة
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
  webDir = DIRS['5.3.6']; const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push('proof: ' + e.message)); await p.goto(HOST + '/');
  const file = await img(p, 'QV-PROOF-' + tag, '#dff'); const h = sha(file.buffer); const docId = crypto.randomUUID();
  const up = await fetch(`${UP}/storage/v1/object/docs/${WA}/${docId}.jpg`, { method: 'POST', headers: { Authorization: 'Bearer ' + O.access_token, 'content-type': 'image/jpeg' }, body: file.buffer });
  await p.evaluate(([it, b64]) => new Promise((r) => { const q = indexedDB.open('daftar', 1); q.onupgradeneeded = () => { const d = q.result; if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache'); if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'id' }); };
    q.onsuccess = () => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const t = q.result.transaction('queue', 'readwrite'); t.objectStore('queue').put({ ...it, blob: new Blob([u], { type: 'image/jpeg' }), added: Date.now() }); t.oncomplete = () => { q.result.close(); r(true); }; }; }),
    [{ id: crypto.randomUUID(), docId, ws: WA, name: 'QV-PROOF.jpg', type: 'image/jpeg' }, file.buffer.toString('base64')]);
  await login(p, `qv-own-${tag}@test.om`); await p.waitForSelector('.hero', { timeout: 20000 }); await sleep(2500);
  await ai([R({ doc_no: 'QV-PROOF' })]);
  await p.click('.nav .fab'); await p.waitForSelector('.drop input[data-up]', { state: 'attached' }); await p.setInputFiles('.drop input[data-up]', [file]);
  let rows = await waitHash(h); await sleep(2000); rows = await byHash(h);
  ok(up.ok && rows.length === 1 && rows[0].id === docId && rows[0].created_by === O.user.id, `server proves the owner uploaded the original: re-selecting it keeps the old identity, once (${rows.length}, same id ${rows[0] && rows[0].id === docId})`);
  // عضو ثاني ما يقدر يثبت ملكية أصل رفعه المالك
  const pr = await fetch(`${UP}/rest/v1/rpc/quarantine_owner_ok`, { method: 'POST', headers: { Authorization: 'Bearer ' + X.access_token, apikey: 'x', 'content-type': 'application/json' }, body: JSON.stringify({ p_ws: WA, p_doc: docId }) }).then((r) => r.json()).catch(() => null);
  ok(pr === false, `another member cannot claim the owner's original (${JSON.stringify(pr)})`);
  await ctx.close();
}
ok(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`);
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); server.close(); await db.end();
process.exit(fail ? 1 : 0);

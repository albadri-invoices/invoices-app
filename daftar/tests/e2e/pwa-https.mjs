// اختبار تطبيق الجوال (PWA) عبر HTTPS حقيقي في بيئة معزولة، بالملفات الفعلية لكل إصدار (مو بس تغيير رقم الإصدار):
// ملفات 5.2 من git (backup-5.2-pre-p0) ← ملفات 5.3.3 الحالية ← تراجع فعلي لملفات 5.2، بنفس المتصفح،
// وفيه فاتورة معلقة بهوية ثابتة وبصمة أصلها، ومستخدمين على نفس الجهاز (واحد محدود الصلاحية)، وسحب العضوية، واللغة بدون إنترنت.
// يحتاج: ./start.sh شغّال (الخادم الوهمي على 8090). يشغّل وسيط HTTPS على 8443 بشهادة ذاتية.
import { createRequire } from 'node:module';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const UP = 'http://127.0.0.1:8090', HOST = 'https://localhost:8443';
const OUT = process.env.OUT || '/tmp/pwa-https'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const R = (o) => ({ doc_type: 'invoice', confidence: 0.95, issues: [], not_invoice: false, currency: 'OMR', ...o });
const ai = (arr) => fetch(UP + '/_test/ai', { method: 'POST', body: JSON.stringify(arr) });

// 0) فحص الإصدار: الملفات الحالية متطابقة، والخطأ القديم (sw.js على 5.2 و index.html على 5.3) ينكشف
const cur = execFileSync('node', [path.join(ROOT, 'tools/version.mjs'), 'check']).toString().trim();
ok(/^VERSION_OK /.test(cur), 'one version for index.html, sw.js cache and app: ' + cur);
const VER = cur.split(' ')[1];
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webv-'));
  fs.cpSync(path.join(ROOT, 'web'), tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'sw.js'), fs.readFileSync(path.join(tmp, 'sw.js'), 'utf8').replace(/const V = '[^']+'/, "const V = '5.2.0'"));
  let out = ''; try { execFileSync('node', [path.join(ROOT, 'tools/version.mjs'), 'check'], { env: { ...process.env, WEB_DIR: tmp } }); } catch (e) { out = String(e.stdout); }
  ok(out.includes('VERSION_CHECK_FAILED') && out.includes('مو في ذاكرة sw.js'), 'the old mismatch (sw.js caching 5.2 while index.html asks for 5.3) is caught by the check');
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 1) ملفات كل إصدار: 5.2 الفعلية من git، و5.3.3 الحالية من المجلد
const W52 = fs.mkdtempSync(path.join(os.tmpdir(), 'web52-'));
execSync(`git -C "${ROOT}" archive backup-5.2-pre-p0 web | tar -x -C "${W52}"`);
const DIR52 = path.join(W52, 'web'), DIRNOW = path.join(ROOT, 'web');
const v52 = (fs.readFileSync(path.join(DIR52, 'sw.js'), 'utf8').match(/kaydly-([\d.]+)/) || [])[1];
ok(v52 === '5.2.0' && VER === '5.3.3', `real release files: 5.2 from git (${v52}) and current ${VER}`);
let webDir = DIR52;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwacert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost',
  '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const API = /^\/(rest|auth|storage|functions|anthropic|_test)\//;
const server = https.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) }, async (req, res) => {
  try {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (!API.test(p) && p !== '/config.js') {
      // ملفات التطبيق من مجلد الإصدار المنشور حالياً
      const fp = path.join(webDir, p === '/' ? 'index.html' : p);
      if (!fp.startsWith(webDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': ['/', '/index.html', '/sw.js'].includes(p) ? 'no-cache' : 'max-age=0' });
      return res.end(fs.readFileSync(fp));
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
await new Promise((r) => server.listen(8443, r));

const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', ignoreHTTPSErrors: true });
const errors = [];
const open = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(HOST + '/'); return p; };
const cacheKeys = (p) => p.evaluate(() => caches.keys());
const runsApp = (p) => p.evaluate(() => (([...document.scripts].find((s) => /app\.js\?v=/.test(s.src)) || {}).src || '').split('v=')[1]);
const idbQueue = (p) => p.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { try { const t = q.result.transaction('queue').objectStore('queue').getAll(); t.onsuccess = () => r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, name: x.name }))); } catch { r([]); } }; q.onerror = () => r([]); }));
const idbCacheKeys = (p) => p.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { try { const t = q.result.transaction('cache').objectStore('cache').getAllKeys(); t.onsuccess = () => r(t.result); } catch { r([]); } }; q.onerror = () => r([]); }));
const waitCache = (p, v, ms = 30000) => p.waitForFunction((v) => caches.keys().then((k) => k.length === 1 && k[0] === 'kaydly-' + v), v, { timeout: ms }).catch(() => {});
async function img(p, label, color) {
  const url = await p.evaluate(([label, color]) => { const c = document.createElement('canvas'); c.width = 800; c.height = 1000; const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 800, 1000); x.fillStyle = '#000'; x.font = '60px sans-serif'; x.fillText(label, 60, 200);
    for (let i = 0; i < 25; i++) x.fillRect(60, 300 + i * 26, 200 + ((i * 89) % 480), 9); return c.toDataURL('image/jpeg', 0.9); }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const waitDoc = async (no, ms = 40000) => { for (let t = 0; t < ms; t += 500) { const r = await db.query('select id, img_hash, image_path, created_by from documents where doc_no = $1', [no]); if (r.rows.length) return r.rows; await new Promise((x) => setTimeout(x, 500)); } return []; };
const login = async (p, email) => { await p.waitForSelector('#em'); await p.fill('#em', email); await p.click('button[type=submit]'); await p.fill('#code', '123456'); };
// إعادة تحميل تتحمّل لحظة تبديل عامل الخدمة (المتصفح أحياناً ما يكمل حدث load وقت التبديل)
const reloadP = async (p) => { for (let i = 0; i < 3; i++) { try { await p.goto(HOST + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }); return; } catch (e) { if (i === 2) throw e; } } };
const logout = async (p) => { if (await p.$('#obo')) { await p.click('#obo'); await p.waitForSelector('#em', { timeout: 15000 }); return; } await p.click('[data-nav=more]'); await p.waitForSelector('[data-act=logout]'); await p.click('[data-act=logout]'); await p.waitForSelector('#em', { timeout: 15000 }); };

// 2) أول فتح بملفات 5.2 الفعلية: التسجيل، وعامل خدمة 5.2 يحفظ ملفاته
let page = await open();
await login(page, 'pwa@test.om');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'جوال'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const ws = (await db.query("select id from workspaces where name = 'جوال'")).rows[0].id;
const owner = (await db.query("select id from auth.users where email = 'pwa@test.om'")).rows[0].id;
await page.evaluate(() => navigator.serviceWorker.ready);
await reloadP(page); await page.waitForSelector('.hero');
ok(await page.evaluate(() => !!navigator.serviceWorker.controller && location.protocol === 'https:') && (await runsApp(page)) === '5.2.0'
  && JSON.stringify(await cacheKeys(page)) === '["kaydly-5.2.0"]', 'real 5.2 files over HTTPS: its service worker controls the page, cache kaydly-5.2.0, app.js?v=5.2.0');

// 3) بدون إنترنت وبعد الإغلاق: نسجّل سلوك 5.2 الفعلي كما هو (ملاحظة، مو شرط نجاح: هذا خلل في 5.2 انصلح في 5.3.2)
await ctx.setOffline(true); await page.close();
page = await open(); await page.waitForSelector('.hero', { timeout: 15000 }).catch(() => {});
const off52 = !!(await page.$('.hero'));
console.log(`NOTE real 5.2 opened offline after being closed: ${off52 ? 'yes' : 'NO — 5.2 shows: ' + (await page.textContent('body')).replace(/\s+/g, ' ').trim().slice(0, 120)}`);
await page.screenshot({ path: `${OUT}/pwa-52-offline.png` });
await page.close(); await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
await ctx.setOffline(true);

// 4) فاتورة A معلقة في 5.2 بدون إنترنت: نسجل هويتها (docId) وبصمة أصلها
await page.click('.fab'); const fileA = await img(page, 'PWA-A', '#e6f7ff');
await page.setInputFiles('.drop input[data-up]', [fileA]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qA = (await idbQueue(page))[0] || {};
ok(qA.docId && !qA.uid, `invoice A queued offline by 5.2 with a fixed identity ${qA.docId} (5.2 items carry no owner)`);
await page.close();

// 5) نشر ملفات 5.3.3 الفعلية. بدون إنترنت ما نقدر نفتح 5.2 (الخلل أعلاه)، فالفاتورة A تبقى في الجهاز لين يرجع الاتصال
webDir = DIRNOW;
page = await open(); await page.waitForTimeout(1500);

// 6) رجوع الاتصال: 5.3.3 يتثبت، والفاتورة A تنحفظ مرة وحدة بنفس الهوية ونفس البصمة
await ai([R({ invoice_no: 'PWA-A', date: '2026-12-01', vendor: 'مورد الجوال', amount: '9.500' })]);
await ctx.setOffline(false);
await reloadP(page); await page.waitForSelector('.hero');
const rowsA = await waitDoc('PWA-A');
await reloadP(page); await page.waitForSelector('.hero');
await waitCache(page, VER);
await reloadP(page); await page.waitForSelector('.hero');
ok(JSON.stringify(await cacheKeys(page)) === `["kaydly-${VER}"]` && (await runsApp(page)) === VER, `upgrade to the real ${VER} files: only cache kaydly-${VER}, page runs app.js?v=${VER}`);
ok(rowsA.length === 1 && rowsA[0].id === qA.docId && rowsA[0].img_hash === sha(fileA.buffer) && rowsA[0].created_by === owner,
  'invoice A saved exactly once, with the identity it got in 5.2 and the SHA-256 of its original');

// 6ب) 5.3.3 يفتح بدون إنترنت بعد الإغلاق (اللي ما يقدر عليه 5.2)
await ctx.setOffline(true); await page.close();
page = await open(); await page.waitForSelector('.hero', { timeout: 15000 }).catch(() => {});
ok(!!(await page.$('.hero')) && (await runsApp(page)) === VER, `${VER} opens with no internet after being closed`);
await ctx.setOffline(false); await reloadP(page); await page.waitForSelector('.hero');

// 7) اللغة بدون إنترنت: نختار الإنجليزي، نقطع الاتصال، نسكر ونفتح
await page.evaluate(() => T.set('en')); await page.waitForSelector('.hero');
await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 10000 }).catch(() => {});
await ctx.setOffline(true); await page.close();
page = await open(); await page.waitForSelector('.hero', { timeout: 15000 }).catch(() => {});
const enOff = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, txt: document.querySelector('.nav') ? document.querySelector('.nav').innerText : '' }));
ok(enOff.lang === 'en' && enOff.dir === 'ltr' && !/[\u0600-\u06FF]/.test(enOff.txt), 'saved language works offline: English, left-to-right, no Arabic in the menu (' + enOff.txt.replace(/\s+/g, ' ').slice(0, 60) + ')');
await page.evaluate(() => T.set('ar')); await page.waitForSelector('.hero');
await ctx.setOffline(false);

// 8) مستخدمين على نفس الجهاز: المالك يترك فاتورة C معلقة ويطلع؛ موظف بصلاحية الكهرباء والماء بس يدخل
await db.query(`insert into documents (workspace_id, kind, account_no, bill_month, amount, currency, party) values ($1, 'electricity', 'EL-77', '2026-11-01', 12.5, 'OMR', 'كهرباء الجوال')`, [ws]);
await reloadP(page); await page.waitForSelector('.hero');
await ctx.setOffline(true);
await page.click('.fab'); const fileC = await img(page, 'PWA-C', '#eaffea');
await page.setInputFiles('.drop input[data-up]', [fileC]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qC = (await idbQueue(page)).find((x) => x.name === 'PWA-C.jpg') || {};
ok(qC.docId && qC.uid === owner, 'owner\'s invoice C pending offline, stored under the owner');
await ctx.setOffline(false);
await page.route('**/functions/v1/**', (r) => r.fulfill({ status: 503, body: '{}' })); // C تبقى معلقة وقت الخروج
await logout(page);
await page.unroute('**/functions/v1/**');
const afterOut = { q: await idbQueue(page), c: await idbCacheKeys(page), wss: await page.evaluate((u) => localStorage.getItem('wss:' + u), owner), body: await page.textContent('body') };
ok(afterOut.q.some((x) => x.docId === qC.docId && x.uid === owner) && !afterOut.c.some((k) => String(k).endsWith(':' + owner)) && !afterOut.wss && !afterOut.body.includes('مورد الجوال'),
  'logout: nothing of the owner shown, owner\'s cached data and workspace list removed from the device, but the owner\'s pending invoice C is kept');
await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email: 'staff@test.om' }) });
await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email: 'staff@test.om', token: '123456', type: 'email' }) });
const staff = (await db.query("select id from auth.users where email = 'staff@test.om'")).rows[0].id;
await db.query(`insert into members (workspace_id, user_id, role, email, perms) values ($1, $2, 'editor', 'staff@test.om', '{"services":["utilities"],"upload":false,"edit":false}')`, [ws, staff]);
await login(page, 'staff@test.om'); await page.waitForSelector('.hero');
await page.waitForTimeout(2500);
const st = { body: await page.textContent('body'), q: await idbQueue(page), c: await idbCacheKeys(page) };
const cRows = (await db.query("select count(*)::int n from documents where doc_no = 'PWA-C'")).rows[0].n;
ok(!st.body.includes('مورد الجوال') && !st.body.includes('PWA-A') && !st.body.includes('PWA-C') && cRows === 0 && st.q.some((x) => x.docId === qC.docId),
  'second user (utilities only) on the same device: sees no invoices of the owner, the owner\'s pending invoice is neither shown nor uploaded by him');
ok(st.c.includes(`ws:${ws}:${staff}`) && !st.c.includes(`ws:${ws}:${owner}`), 'device cache is kept per user and workspace (' + JSON.stringify(st.c) + ')');

// 9) سحب العضوية والموظف داخل التطبيق: البيانات تنشال من الشاشة ومن الجهاز، وما ترجع بدون إنترنت
await db.query('delete from members where workspace_id = $1 and user_id = $2', [ws, staff]);
await reloadP(page); await page.waitForTimeout(3000);
const rv = { body: await page.textContent('body'), c: await idbCacheKeys(page), wss: await page.evaluate((u) => localStorage.getItem('wss:' + u), staff) };
ok(!rv.body.includes('كهرباء الجوال') && !rv.body.includes('جوال ·') && !rv.c.includes(`ws:${ws}:${staff}`) && !(rv.wss || '').includes(ws),
  'membership revoked: workspace data removed from the screen and from the device cache and saved list');
await ctx.setOffline(true); await reloadP(page); await page.waitForTimeout(2500);
ok(!(await page.textContent('body')).includes('كهرباء الجوال'), 'and offline after revocation: no stale data of that workspace is shown');
await ctx.setOffline(false);

// 10) الموظف يطلع، المالك يرجع: فاتورة C ترجع له وتنحفظ مرة وحدة باسمه
await page.goto(HOST + '/'); await page.waitForTimeout(1500);
if (!(await page.$('#em'))) await logout(page);
await ai([R({ invoice_no: 'PWA-C', date: '2026-12-03', vendor: 'مورد الجوال', amount: '3.100' })]);
await login(page, 'pwa@test.om'); await page.waitForSelector('.hero');
const rowsC = await waitDoc('PWA-C');
ok(rowsC.length === 1 && rowsC[0].id === qC.docId && rowsC[0].created_by === owner && rowsC[0].img_hash === sha(fileC.buffer), 'owner back: pending invoice C uploaded exactly once, as the owner, same identity and fingerprint');

// 11) تراجع فعلي لملفات 5.2 وفيه فاتورة B معلقة من 5.3.3
await ctx.setOffline(true);
await page.click('.fab'); const fileB = await img(page, 'PWA-B', '#fff0e6');
await page.setInputFiles('.drop input[data-up]', [fileB]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qB = (await idbQueue(page)).find((x) => x.name === 'PWA-B.jpg') || {};
await page.close();
webDir = DIR52; // تراجع: ملفات 5.2 الفعلية
await ai([R({ invoice_no: 'PWA-B', date: '2026-12-02', vendor: 'مورد الجوال', amount: '4.250' })]);
await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
const rowsB = await waitDoc('PWA-B');
await waitCache(page, '5.2.0', 20000);
// 5.2 ما يطلب فحص تحديث بنفسه؛ المتصفح يفحص sw.js دورياً. هنا نسوي نفس الفحص اللي يسويه المتصفح (registration.update)
const before = JSON.stringify(await cacheKeys(page));
console.log(`NOTE after rollback, before the browser's update check: page runs app.js?v=${await runsApp(page)}, cache ${before}`);
await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {}));
await waitCache(page, '5.2.0', 20000);
// المستخدم يسكّر التطبيق ويفتحه (النسخة القديمة تخلّص طلباتها الجارية وتسلّم)
await page.close(); page = await open(); await page.waitForSelector('.hero');
await reloadP(page); await page.waitForSelector('.hero');
await waitCache(page, '5.2.0');
{ const ck = await cacheKeys(page), ra = await runsApp(page);
  if (ck.length !== 1 || ck[0] !== 'kaydly-5.2.0') console.log('DIAG', JSON.stringify(await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const sw = await (await fetch('sw.js', { cache: 'no-store' })).text(); return { a: r && r.active && r.active.state, w: r && r.waiting && r.waiting.state, i: r && r.installing && r.installing.state, swHead: sw.slice(0, 120) }; })));
  ok(JSON.stringify(ck) === '["kaydly-5.2.0"]' && ra === '5.2.0', `real rollback to the 5.2 files: back to cache kaydly-5.2.0 and app.js?v=5.2.0 (${JSON.stringify(ck)} ${ra})`); }
ok(rowsB.length === 1 && rowsB[0].id === qB.docId && rowsB[0].img_hash === sha(fileB.buffer), 'invoice B queued in 5.3.3 before the rollback: saved exactly once by 5.2, same identity and fingerprint');

// 12) لكل فاتورة: سجل واحد، أصل واحد، خصم واحد
await new Promise((r) => setTimeout(r, 1500));
const files = (await (await fetch(UP + '/_test/state')).json()).files.filter((f) => f.startsWith('docs/' + ws + '/'));
const docs = (await db.query("select doc_no, image_path from documents where workspace_id = $1 and doc_no in ('PWA-A', 'PWA-B', 'PWA-C')", [ws])).rows;
const scans = (await db.query('select coalesce(sum(scans), 0)::int n from usage_monthly where workspace_id = $1', [ws])).rows[0].n;
const keys = (await db.query("select count(*)::int n from scan_keys where workspace_id = $1", [ws])).rows[0].n;
ok(docs.length === 3 && docs.every((d) => d.image_path && files.includes('docs/' + d.image_path)), 'each invoice has its record and its original file');
ok(files.length === 3, `exactly 3 original files stored, no orphans or copies (${files.length})`);
ok(scans === 3 && keys === 3, `charged once per invoice: ${scans} reads, ${keys} idempotency keys`);
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
await page.screenshot({ path: `${OUT}/pwa-after.png` });

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); server.close(); await db.end();
fs.rmSync(certDir, { recursive: true, force: true }); fs.rmSync(W52, { recursive: true, force: true });
process.exit(fail ? 1 : 0);

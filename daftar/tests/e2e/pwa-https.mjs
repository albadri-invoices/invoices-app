// اختبار تطبيق الجوال (PWA) عبر HTTPS حقيقي في بيئة معزولة، بالملفات الفعلية لكل إصدار (مو بس تغيير رقم الإصدار):
// ملفات 5.2 من git (backup-5.2-pre-p0) ← ملفات 5.3.3 من git (12f9064) ← ملفات 5.3.4 الحالية ← تراجع فعلي لملفات 5.2 ← رجوع لـ 5.3.4، بنفس المتصفح،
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

// 1) ملفات كل إصدار: 5.2 و5.3.3 الفعلية من git، و5.3.4 الحالية من المجلد
const W52 = fs.mkdtempSync(path.join(os.tmpdir(), 'web52-')), W533 = fs.mkdtempSync(path.join(os.tmpdir(), 'web533-'));
const REF52 = 'backup-5.2-pre-p0', REF533 = '12f9064cc274cf4dca329e0a0822a80f713649cf';
execSync(`git -C "${ROOT}" archive ${REF52} web | tar -x -C "${W52}"`);
execSync(`git -C "${ROOT}" archive ${REF533} web | tar -x -C "${W533}"`);
const DIR52 = path.join(W52, 'web'), DIR533 = path.join(W533, 'web'), DIRNOW = path.join(ROOT, 'web');
const v52 = (fs.readFileSync(path.join(DIR52, 'sw.js'), 'utf8').match(/kaydly-([\d.]+)/) || [])[1];
const v533 = (fs.readFileSync(path.join(DIR533, 'sw.js'), 'utf8').match(/const V = '([^']+)'/) || [])[1];
const fh = (d, f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(d, f))).digest('hex').slice(0, 16);
const head = execSync(`git -C "${ROOT}" rev-parse HEAD`).toString().trim();
for (const [n, d, ref] of [['5.2', DIR52, execSync(`git -C "${ROOT}" rev-parse ${REF52}`).toString().trim()], ['5.3.3', DIR533, REF533], [VER, DIRNOW, head + ' (+ working tree)']])
  console.log(`NOTE files ${n}: commit ${ref} app.js sha256:${fh(d, 'app.js')} sw.js sha256:${fh(d, 'sw.js')} index.html sha256:${fh(d, 'index.html')}`);
ok(v52 === '5.2.0' && v533 === '5.3.3' && VER === '5.3.6', `real release files: 5.2 (${v52}) and 5.3.3 (${v533}) from git, current ${VER}`);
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
// طابور 5.3.4 في قاعدة منفصلة (daftar-queue)؛ 5.2 و5.3.3 يكتبون في daftar/queue
const idbQueue2 = (p, store = 'items') => p.evaluate((st) => new Promise((r) => { const q = indexedDB.open('daftar-queue'); q.onupgradeneeded = () => {}; q.onsuccess = () => { try { const t = q.result.transaction(st).objectStore(st).getAll(); t.onsuccess = () => { r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, name: x.name, hash: x.hash || null }))); q.result.close(); }; } catch { q.result.close(); r([]); } }; q.onerror = () => r([]); }), store);
const idbQueue = (p) => p.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { try { const t = q.result.transaction('queue').objectStore('queue').getAll(); t.onsuccess = () => r(t.result.map((x) => ({ id: x.id, docId: x.docId, uid: x.uid || null, name: x.name }))); } catch { r([]); } }; q.onerror = () => r([]); }));
const idbCacheKeys = (p) => p.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { try { const t = q.result.transaction('cache').objectStore('cache').getAllKeys(); t.onsuccess = () => r(t.result); } catch { r([]); } }; q.onerror = () => r([]); }));
// يرجّع true لو وصلت الذاكرة للإصدار المطلوب، وfalse لو انتهى الوقت (انتهاء الوقت مو نجاح)
// (waitForFunction ما ينتظر الوعود، فنفحص من هنا كل نص ثانية)
const waitCache = async (p, v, ms = 30000) => { for (let t = 0; t < ms; t += 500) { try { const k = await p.evaluate(() => caches.keys()); if (k.length === 1 && k[0] === 'kaydly-' + v) return true; } catch (e) {} await new Promise((r) => setTimeout(r, 500)); } return false; };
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
webDir = DIR533;
page = await open(); await page.waitForTimeout(1500);

// 6) رجوع الاتصال: 5.3.3 يتثبت، والفاتورة A تنحفظ مرة وحدة بنفس الهوية ونفس البصمة
await ai([R({ invoice_no: 'PWA-A', date: '2026-12-01', vendor: 'مورد الجوال', amount: '9.500' })]);
await ctx.setOffline(false);
await reloadP(page); await page.waitForSelector('.hero');
const rowsA = await waitDoc('PWA-A');
await reloadP(page); await page.waitForSelector('.hero');
await waitCache(page, '5.3.3');
await reloadP(page); await page.waitForSelector('.hero');
ok(JSON.stringify(await cacheKeys(page)) === '["kaydly-5.3.3"]' && (await runsApp(page)) === '5.3.3', 'upgrade to the real 5.3.3 files: only cache kaydly-5.3.3, page runs app.js?v=5.3.3');
ok(rowsA.length === 1 && rowsA[0].id === qA.docId && rowsA[0].img_hash === sha(fileA.buffer) && rowsA[0].created_by === owner,
  'invoice A saved exactly once by 5.3.3, with the identity it got in 5.2 and the SHA-256 of its original');
console.log('NOTE 5.3.3 limitation: it gives an ownerless 5.2 item to whoever is signed in (here the real owner). 5.3.4 quarantines such items instead (step 12).');

// 6أ) فاتورة D معلقة في 5.3.3 (في المخزن القديم مع صاحبها)، ونشر ملفات 5.3.4 الحالية
await ctx.setOffline(true);
await page.click('.fab'); const fileD = await img(page, 'PWA-D', '#f0f0ff');
await page.setInputFiles('.drop input[data-up]', [fileD]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qD = (await idbQueue(page)).find((x) => x.name === 'PWA-D.jpg') || {};
ok(qD.docId && qD.uid === owner, 'invoice D pending offline in 5.3.3 (old store, with its owner)');
await page.close();
webDir = DIRNOW;
await ai([R({ invoice_no: 'PWA-D', date: '2026-12-04', vendor: 'مورد الجوال', amount: '1.750' })]);
await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
// التحديث التلقائي: التطبيق نفسه يطلب فحص sw.js عند التسجيل. ما نستدعي registration.update() هنا
const autoUp = await waitCache(page, VER, 30000);
console.log(`NOTE upgrade 5.3.3 -> ${VER} by the app's own update check (no manual registration.update()): ${autoUp ? 'cache switched' : 'did NOT switch within 30s'}`);
ok(autoUp, `the upgrade to ${VER} happens by itself (the app's own update check), not by a test-triggered update`);
await reloadP(page); await page.waitForSelector('.hero');
const rowsD = await waitDoc('PWA-D');
ok(JSON.stringify(await cacheKeys(page)) === `["kaydly-${VER}"]` && (await runsApp(page)) === VER, `upgrade to the real ${VER} files: only cache kaydly-${VER}, page runs app.js?v=${VER}`);
ok(rowsD.length === 1 && rowsD[0].id === qD.docId && rowsD[0].img_hash === sha(fileD.buffer) && rowsD[0].created_by === owner,
  `invoice D (pending in 5.3.3) saved exactly once by ${VER}, same identity, fingerprint and owner`);
ok((await idbQueue(page)).length === 0, `${VER} moved the pending files out of the store that 5.2 reads`);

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
const qC = (await idbQueue2(page)).find((x) => x.name === 'PWA-C.jpg') || {};
ok(qC.docId && qC.uid === owner && !(await idbQueue(page)).some((x) => x.name === 'PWA-C.jpg'), 'owner\'s invoice C pending offline, stored under the owner in the new queue (not where 5.2 reads)');
await ctx.setOffline(false);
await page.route('**/functions/v1/**', (r) => r.fulfill({ status: 503, body: '{}' })); // C تبقى معلقة وقت الخروج
await logout(page);
await page.unroute('**/functions/v1/**');
const afterOut = { q: await idbQueue2(page), c: await idbCacheKeys(page), wss: await page.evaluate((u) => localStorage.getItem('wss:' + u), owner), body: await page.textContent('body') };
ok(afterOut.q.some((x) => x.docId === qC.docId && x.uid === owner) && !afterOut.c.some((k) => String(k).endsWith(':' + owner)) && !afterOut.wss && !afterOut.body.includes('مورد الجوال'),
  'logout: nothing of the owner shown, owner\'s cached data and workspace list removed from the device, but the owner\'s pending invoice C is kept');
await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email: 'staff@test.om' }) });
await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email: 'staff@test.om', token: '123456', type: 'email' }) });
const staff = (await db.query("select id from auth.users where email = 'staff@test.om'")).rows[0].id;
await db.query(`insert into members (workspace_id, user_id, role, email, perms) values ($1, $2, 'editor', 'staff@test.om', '{"services":["utilities"],"upload":false,"edit":false}')`, [ws, staff]);
await login(page, 'staff@test.om'); await page.waitForSelector('.hero');
await page.waitForTimeout(2500);
const st = { body: await page.textContent('body'), q: await idbQueue2(page), c: await idbCacheKeys(page) };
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

// 11) تراجع فعلي لملفات 5.2 وفيه فاتورة B معلقة من 5.3.4
await ctx.setOffline(true);
await page.click('.fab'); const fileB = await img(page, 'PWA-B', '#fff0e6');
await page.setInputFiles('.drop input[data-up]', [fileB]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qB = (await idbQueue2(page)).find((x) => x.name === 'PWA-B.jpg') || {};
await page.close();
webDir = DIR52; // تراجع: ملفات 5.2 الفعلية
await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
const autoBack = await waitCache(page, '5.2.0', 20000);
console.log(`NOTE after rollback, by itself (no manual update): ${autoBack ? 'switched to 5.2' : 'still ' + JSON.stringify(await cacheKeys(page)) + ' app.js?v=' + (await runsApp(page))}`);
let manualBack = null;
if (!autoBack) {
  // 5.2 ما يطلب فحص تحديث بنفسه؛ المتصفح يفحص sw.js دورياً. هنا نسوي نفس الفحص يدوياً (registration.update) ونسجله منفصل
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {}));
  manualBack = await waitCache(page, '5.2.0', 20000);
  console.log(`NOTE after a manual registration.update(): ${manualBack ? 'switched to 5.2' : 'did NOT switch within 20s'}`);
}
const diag = async (t) => { if (process.env.PWA_DIAG) console.log('DIAG', t, JSON.stringify(await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); const one = async (w) => w ? w.state : null; return { keys: await caches.keys(), a: await one(r && r.active), w: await one(r && r.waiting), i: await one(r && r.installing), app: (([...document.scripts].find((s) => /app\.js\?v=/.test(s.src)) || {}).src || '').split('v=')[1] }; }))); };
await diag('after-auto');
// المستخدم يسكّر التطبيق ويفتحه (النسخة القديمة تخلّص طلباتها الجارية وتسلّم)
await page.close(); page = await open(); await page.waitForSelector('.hero');
await diag('reopen');
await reloadP(page); await page.waitForSelector('.hero');
await diag('reload');
const back = await waitCache(page, '5.2.0');
await diag('final');
{ const ck = await cacheKeys(page), ra = await runsApp(page);
  ok(back && JSON.stringify(ck) === '["kaydly-5.2.0"]' && ra === '5.2.0', `real rollback to the 5.2 files: back to cache kaydly-5.2.0 and app.js?v=5.2.0 (${JSON.stringify(ck)} ${ra}; automatic ${autoBack}, manual update ${manualBack})`); }
await new Promise((r) => setTimeout(r, 4000));
const rowsB52 = (await db.query('select id from documents where doc_no = $1', ['PWA-B'])).rows;
ok(rowsB52.length === 0 && (await idbQueue2(page)).some((x) => x.docId === qB.docId),
  'rollback is safe: 5.2 cannot see B (kept in the new queue), so it cannot upload it under whoever is signed in; B stays on the device');

// 12) في 5.2 بعد التراجع: فاتورة E معلقة بدون صاحب (طريقة 5.2)، ثم رجوع لـ 5.3.4
await ctx.setOffline(true);
await page.click('.fab'); const fileE = await img(page, 'PWA-E', '#e6fff7');
await page.setInputFiles('.drop input[data-up]', [fileE]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
const qE = (await idbQueue(page)).find((x) => x.name === 'PWA-E.jpg') || {};
ok(qE.docId && !qE.uid, 'invoice E queued offline by 5.2 after the rollback, with no owner (5.2 behaviour)');
await page.close();
webDir = DIRNOW;
await ai([R({ invoice_no: 'PWA-B', date: '2026-12-02', vendor: 'مورد الجوال', amount: '4.250' })]);
await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
const reUp = await waitCache(page, VER, 30000);
await reloadP(page); await page.waitForSelector('.hero');
ok(reUp && JSON.stringify(await cacheKeys(page)) === `["kaydly-${VER}"]` && (await runsApp(page)) === VER, `back to ${VER} by itself after the rollback`);
const rowsB = await waitDoc('PWA-B');
ok(rowsB.length === 1 && rowsB[0].id === qB.docId && rowsB[0].img_hash === sha(fileB.buffer) && rowsB[0].created_by === owner, `B (pending through the rollback) saved exactly once by ${VER}, same identity, fingerprint and owner`);
await new Promise((r) => setTimeout(r, 3000));
const qzE = await idbQueue2(page, 'quarantine');
ok((await db.query('select 1 from documents where id = $1', [qE.docId])).rows.length === 0 && qzE.some((x) => x.docId === qE.docId && x.hash === sha(fileE.buffer)),
  `E (ownerless, from 5.2) is quarantined by ${VER}: not uploaded under anyone, kept with its identity and fingerprint`);
await ai([R({ invoice_no: 'PWA-E', date: '2026-12-05', vendor: 'مورد الجوال', amount: '0.900' })]);
await page.click('.fab'); await page.setInputFiles('.drop input[data-up]', [fileE]);
const rowsE = await waitDoc('PWA-E');
// P0.6-06 (5.3.6): بدون إثبات ملكية من الخادم (E ما انرفع أصله باسم أحد) الهوية القديمة ما تنتقل: رفع جديد مرة وحدة، والنسخة القديمة تبقى في الحجر.
//   (قبل 5.3.6 كان الشرط «بنفس هوية 5.2»)
const qzE2 = await idbQueue2(page, 'quarantine');
ok(rowsE.length === 1 && rowsE[0].id !== qE.docId && rowsE[0].created_by === owner && rowsE[0].img_hash === sha(fileE.buffer) && qzE2.some((x) => x.docId === qE.docId && x.hash === sha(fileE.buffer)),
  'the owner re-selects the same original without server proof: E saved once as a NEW document (old 5.2 identity not moved), the old copy kept in the quarantine');

// 12) لكل فاتورة: سجل واحد، أصل واحد، خصم واحد
await new Promise((r) => setTimeout(r, 1500));
const files = (await (await fetch(UP + '/_test/state')).json()).files.filter((f) => f.startsWith('docs/' + ws + '/'));
const docs = (await db.query("select doc_no, image_path from documents where workspace_id = $1 and doc_no in ('PWA-A', 'PWA-B', 'PWA-C', 'PWA-D', 'PWA-E')", [ws])).rows;
const scans = (await db.query('select coalesce(sum(scans), 0)::int n from usage_monthly where workspace_id = $1', [ws])).rows[0].n;
const keys = (await db.query("select count(*)::int n from scan_keys where workspace_id = $1", [ws])).rows[0].n;
ok(docs.length === 5 && docs.every((d) => d.image_path && files.includes('docs/' + d.image_path)), 'each invoice has its record and its original file');
ok(files.length === 5, `exactly 5 original files stored, no orphans or copies (${files.length})`);
ok(scans === 5 && keys === 5, `charged once per invoice: ${scans} reads, ${keys} idempotency keys`);
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
await page.screenshot({ path: `${OUT}/pwa-after.png` });

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); server.close(); await db.end();
fs.rmSync(certDir, { recursive: true, force: true }); fs.rmSync(W52, { recursive: true, force: true }); fs.rmSync(W533, { recursive: true, force: true });
process.exit(fail ? 1 : 0);

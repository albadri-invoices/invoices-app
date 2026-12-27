// اختبار تطبيق الجوال (PWA) عبر HTTPS حقيقي في بيئة معزولة:
// فتح التطبيق بعد قطع الاتصال وإغلاقه، الترقية ثم التراجع وفيه فاتورة معلقة، وعودة الاتصال بحفظ سجل وأصل وخصم واحد لكل فاتورة.
// يحتاج: ./start.sh شغّال (الخادم الوهمي على 8090). يشغّل وسيط HTTPS على 8443 بشهادة ذاتية.
import { createRequire } from 'node:module';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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

// 1) وسيط HTTPS بشهادة ذاتية. «ver» = الإصدار المنشور حالياً (نغيّره عشان نحاكي ترقية ثم تراجع)
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwacert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost',
  '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
let ver = VER;
const deployed = (s) => s.replaceAll(`?v=${VER}`, `?v=${ver}`).replace(`const V = '${VER}'`, `const V = '${ver}'`).replace(`const APP_VER = '${VER}'`, `const APP_VER = '${ver}'`);
const server = https.createServer({ key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) }, async (req, res) => {
  try {
    const chunks = []; for await (const c of req) chunks.push(c);
    const h = { ...req.headers }; delete h.host; delete h['accept-encoding'];
    const r = await fetch(UP + req.url, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: 'manual' });
    const p = req.url.split('?')[0];
    let body = Buffer.from(await r.arrayBuffer());
    if (p === '/config.js') body = Buffer.from(body.toString('utf8').replaceAll(UP, HOST));
    if (['/', '/index.html', '/sw.js'].includes(p) || /^\/app\.js$/.test(p)) body = Buffer.from(deployed(body.toString('utf8')));
    const out = {}; r.headers.forEach((v, k) => { if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k)) out[k] = v; });
    if (p === '/sw.js' || p === '/' || p === '/index.html') out['cache-control'] = 'no-cache';
    res.writeHead(r.status, out); res.end(body);
  } catch (e) { res.writeHead(502); res.end(String(e)); }
});
await new Promise((r) => server.listen(8443, r));

const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', ignoreHTTPSErrors: true });
const errors = [];
const open = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(HOST + '/'); return p; };
const cacheKeys = (p) => p.evaluate(() => caches.keys());
async function img(p, label, color) {
  const url = await p.evaluate(([label, color]) => { const c = document.createElement('canvas'); c.width = 800; c.height = 1000; const x = c.getContext('2d');
    x.fillStyle = color; x.fillRect(0, 0, 800, 1000); x.fillStyle = '#000'; x.font = '60px sans-serif'; x.fillText(label, 60, 200);
    for (let i = 0; i < 25; i++) x.fillRect(60, 300 + i * 26, 200 + ((i * 89) % 480), 9); return c.toDataURL('image/jpeg', 0.9); }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
const waitDoc = async (no, ms = 40000) => { for (let t = 0; t < ms; t += 500) { const r = await db.query('select id, img_hash, image_path from documents where doc_no = $1', [no]); if (r.rows.length) return r.rows; await new Promise((x) => setTimeout(x, 500)); } return []; };

// 2) أول فتح عبر HTTPS: التسجيل، ويتسجل عامل الخدمة ويحفظ ملفات نفس الإصدار
let page = await open();
await page.waitForSelector('#em'); await page.fill('#em', 'pwa@test.om'); await page.click('button[type=submit]'); await page.fill('#code', '123456');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'جوال'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const ws = (await db.query("select id from workspaces where name = 'جوال'")).rows[0].id;
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload(); await page.waitForSelector('.hero');
ok(await page.evaluate(() => !!navigator.serviceWorker.controller && location.protocol === 'https:'), 'service worker registered and controlling the page over HTTPS');
ok(JSON.stringify(await cacheKeys(page)) === JSON.stringify([`kaydly-${VER}`]) && await page.evaluate((v) => caches.open('kaydly-' + v).then((c) => c.match(`app.js?v=${v}`)).then((r) => !!r), VER),
  `cache kaydly-${VER} holds app.js?v=${VER} (the same version index.html asks for)`);

// 3) قطع الاتصال وإغلاق التطبيق، ثم فتحه بدون إنترنت
await ctx.setOffline(true); await page.close();
page = await open();
await page.waitForSelector('.hero', { timeout: 15000 }).catch(() => {});
ok(!!(await page.$('.hero')) && (await page.textContent('.wsname')).includes('جوال'), 'app opens with no internet after being closed (shell from cache, data from device)');
await page.screenshot({ path: `${OUT}/pwa-offline.png` });

// 4) فاتورة معلقة بدون إنترنت، ثم إغلاق
await page.click('.fab'); const fileA = await img(page, 'PWA-A', '#e6f7ff');
await page.setInputFiles('.drop input[data-up]', [fileA]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
ok((await page.textContent('body')).includes('بانتظار الإنترنت'), 'invoice A queued offline');
await page.close();

// 5) ترقية منشورة وما زال بدون إنترنت: النسخة القديمة تفتح والفاتورة باقية معلقة
const NEXT = VER.replace(/\d+$/, (n) => String(+n + 1)); ver = NEXT;
page = await open(); await page.waitForSelector('.hero', { timeout: 15000 }).catch(() => {});
ok(await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('daftar'); q.onsuccess = () => { try { const t = q.result.transaction('queue').objectStore('queue').count(); t.onsuccess = () => r(t.result); } catch { r(-1); } }; q.onerror = () => r(-1); })) >= 1
  || (await page.textContent('body')).includes('بانتظار'), 'still offline after the upgrade was deployed: old cached app opens, invoice A still pending');

// 6) رجوع الاتصال: الإصدار الجديد يتثبت، والفاتورة تنحفظ مرة وحدة
await ai([R({ invoice_no: 'PWA-A', date: '2026-12-01', vendor: 'مورد الجوال', amount: '9.500' })]);
await ctx.setOffline(false);
await page.reload(); await page.waitForSelector('.hero');
const rowsA = await waitDoc('PWA-A');
await page.reload(); await page.waitForSelector('.hero');
await page.waitForFunction((v) => caches.keys().then((k) => k.length === 1 && k[0] === 'kaydly-' + v), NEXT, { timeout: 30000 }).catch(() => {});
{ const k = await cacheKeys(page); ok(JSON.stringify(k) === JSON.stringify([`kaydly-${NEXT}`]), `upgrade installed: only cache kaydly-${NEXT} remains (old one removed) ${JSON.stringify(k)}`); }
await page.reload(); await page.waitForSelector('.hero');
ok(await page.evaluate((v) => [...document.scripts].some((s) => s.src.includes('app.js?v=' + v)), NEXT), `page now runs app.js?v=${NEXT}`);
ok(rowsA.length === 1, 'back online after the upgrade: invoice A saved exactly once');

// 7) تراجع للإصدار السابق وفيه فاتورة معلقة
await ctx.setOffline(true);
await page.click('.fab'); const fileB = await img(page, 'PWA-B', '#fff0e6');
await page.setInputFiles('.drop input[data-up]', [fileB]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 8000 }).catch(() => {});
await page.close();
ver = VER; // تراجع
await ai([R({ invoice_no: 'PWA-B', date: '2026-12-02', vendor: 'مورد الجوال', amount: '4.250' })]);
await ctx.setOffline(false);
page = await open(); await page.waitForSelector('.hero');
const rowsB = await waitDoc('PWA-B');
await page.waitForFunction((v) => caches.keys().then((k) => k.length === 1 && k[0] === 'kaydly-' + v), VER, { timeout: 20000 }).catch(() => {});
await page.reload(); await page.waitForSelector('.hero');
await page.waitForFunction((v) => caches.keys().then((k) => k.length === 1 && k[0] === 'kaydly-' + v), VER, { timeout: 30000 }).catch(() => {});
{ const k = await cacheKeys(page); ok(JSON.stringify(k) === JSON.stringify([`kaydly-${VER}`]), `rollback installed: back to cache kaydly-${VER} only ${JSON.stringify(k)}`); }
ok(await page.evaluate((v) => [...document.scripts].some((s) => s.src.includes('app.js?v=' + v)), VER), `page runs app.js?v=${VER} again after the rollback`);
ok(rowsB.length === 1, 'invoice B queued before the rollback: saved exactly once after it');

// 8) لكل فاتورة: سجل واحد، أصل واحد، خصم واحد
await new Promise((r) => setTimeout(r, 1500));
const files = (await (await fetch(UP + '/_test/state')).json()).files.filter((f) => f.startsWith('docs/' + ws + '/'));
const docs = (await db.query("select doc_no, image_path from documents where workspace_id = $1 and doc_no in ('PWA-A', 'PWA-B')", [ws])).rows;
const scans = (await db.query('select coalesce(sum(scans), 0)::int n from usage_monthly where workspace_id = $1', [ws])).rows[0].n;
const keys = (await db.query("select count(*)::int n from scan_keys where workspace_id = $1", [ws])).rows[0].n;
ok(docs.length === 2 && docs.every((d) => d.image_path && files.includes('docs/' + d.image_path)), 'each invoice has its record and its original file');
ok(files.length === 2, `exactly 2 original files stored, no orphans or copies (${files.length})`);
ok(scans === 2 && keys === 2, `charged once per invoice: ${scans} reads, ${keys} idempotency keys`);
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
await page.screenshot({ path: `${OUT}/pwa-after.png` });

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); server.close(); await db.end();
fs.rmSync(certDir, { recursive: true, force: true });
process.exit(fail ? 1 : 0);

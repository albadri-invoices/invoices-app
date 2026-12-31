// P0.6-13 (5.3.6): سبب تأخر ترقية تطبيق الجوال (N12) — كل محاولة تنسجل.
// لكل إصدار قديم (ملفاته الفعلية من git): 5.2 و5.3.3 و5.3.4 و5.3.5 ← الإصدار الحالي، مرات متكررة (5.3.5 عشر مرات)،
// وبطريقتين لعنوان الخادم:
//   same-origin : طلبات الخادم على نفس عنوان التطبيق (مثل اختبار pwa-https: وسيط واحد على 8443)
//   cross-origin: الخادم على عنوان ثاني (8444)، مثل الإنتاج: التطبيق على نطاقه وSupabase على supabase.co
// في كل محاولة: سياق متصفح جديد، فتح الإصدار القديم مع تسجيل دخول وتشغيل فعلي، ثم نشر الحالي وفتح التطبيق،
// وقياس الوقت لين تصير الذاكرة kaydly-<الحالي> (حد 30 ثانية، وانتهاء الوقت = فشل)، مع حالة عامل الخدمة الجديد كل نص ثانية.
// المخرجات: OUT/pwa-attempts.jsonl و OUT/pwa-attempts.csv. يحتاج ./start.sh شغّال.
import { createRequire } from 'node:module';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/pwa-loop'; fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const REFS = { '5.2.0': 'backup-5.2-pre-p0', '5.3.3': '12f9064cc274cf4dca329e0a0822a80f713649cf', '5.3.4': '803d059', '5.3.5': '2282bc07bf836e440066ae71b8cf4eb306d21657' };
const DIRS = {};
for (const [v, ref] of Object.entries(REFS)) { const w = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-' + v + '-')); execSync(`git -C "${ROOT}" archive ${ref} web | tar -x -C "${w}"`); DIRS[v] = path.join(w, 'web'); }
const DIRNOW = path.join(ROOT, 'web');
const VER = (fs.readFileSync(path.join(DIRNOW, 'sw.js'), 'utf8').match(/const V = '([^']+)'/) || [])[1];
const cacheName = (v) => (v === '5.2.0' ? 'kaydly-5.2.0' : 'kaydly-' + v);

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem')], { stdio: 'ignore' });
const TLS = { key: fs.readFileSync(path.join(certDir, 'k.pem')), cert: fs.readFileSync(path.join(certDir, 'c.pem')) };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.svg': 'image/svg+xml' };
const API = /^\/(rest|auth|storage|functions|anthropic|_test|realtime)\//;
let webDir = DIRS['5.3.5'], mode = 'same-origin', apiCount = 0, nudgeCount = 0;
const APP = 'https://localhost:8443', APIHOST = 'https://localhost:8444';
const proxy = async (req, res, p) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const h = { ...req.headers }; for (const k of ['host', 'accept-encoding', 'connection', 'upgrade', 'keep-alive', 'transfer-encoding']) delete h[k];
  const r = await fetch(UP + req.url, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: 'manual' });
  let body = Buffer.from(await r.arrayBuffer());
  if (p === '/config.js') body = Buffer.from(body.toString('utf8').replaceAll(UP, mode === 'same-origin' ? APP : APIHOST));
  const out = {}; r.headers.forEach((v, k) => { if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k)) out[k] = v; });
  res.writeHead(r.status, out); res.end(body);
};
const app = https.createServer(TLS, async (req, res) => {
  try {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/sw-nudge.html') nudgeCount++;
    if (API.test(p)) { apiCount++; return await proxy(req, res, p); }
    if (p === '/config.js') return await proxy(req, res, p);
    const fp = path.join(webDir, p === '/' ? 'index.html' : p);
    if (!fp.startsWith(webDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': ['/', '/index.html', '/sw.js'].includes(p) ? 'no-cache' : 'max-age=0' });
    res.end(fs.readFileSync(fp));
  } catch (e) { res.writeHead(502); res.end(String(e)); }
});
const api = https.createServer(TLS, async (req, res) => { try { apiCount++; await proxy(req, res, decodeURIComponent(req.url.split('?')[0])); } catch (e) { res.writeHead(502); res.end(String(e)); } });
await new Promise((r) => app.listen(8443, r)); await new Promise((r) => api.listen(8444, r));

const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const swState = (p) => p.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration();
  const d = (w) => (w ? (w.scriptURL.split('/').pop() + ':' + w.state) : null);
  return { installing: d(r && r.installing), waiting: d(r && r.waiting), active: d(r && r.active), controller: !!navigator.serviceWorker.controller, caches: await caches.keys() };
}).catch((e) => ({ error: e.message.slice(0, 80) }));
const goto = async (p) => { for (let i = 0; i < 3; i++) { try { await p.goto(APP + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }); return; } catch (e) { if (i === 2) throw e; } } };

async function attempt(from, m, n, busy = false) {
  mode = m; webDir = DIRS[from];
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', ignoreHTTPSErrors: true });
  const rec = { from, to: VER, mode: m, n, busy, provoke: !!process.env.PROVOKE, ok: false, ms: null, states: [], oldReady: false, apiDuringWait: 0, afterReload: null, error: '' };
  try {
    let page = await ctx.newPage(); await goto(page);
    const email = `loop-${m}-${from}-${n}${busy ? '-busy' : ''}-${Date.now()}@test.om`;
    await page.waitForSelector('#em', { timeout: 20000 }); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
    await page.waitForSelector('.hero, #wsn', { timeout: 20000 });
    if (await page.$('#wsn')) { await page.fill('#wsn', 'حلقة ' + m); await page.click('#ob button[type=submit]'); await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero'); }
    await page.evaluate(() => navigator.serviceWorker.ready);
    await goto(page); await page.waitForSelector('.hero', { timeout: 20000 });
    const s0 = await swState(page);
    rec.oldReady = s0.controller && JSON.stringify(s0.caches) === JSON.stringify([cacheName(from)]);
    await page.close();
    // نشر الإصدار الحالي، والمستخدم يفتح التطبيق (التطبيق نفسه يطلب فحص التحديث)
    webDir = DIRNOW;
    page = await ctx.newPage(); const t0 = Date.now(); const a0 = apiCount, g0 = nudgeCount;
    // كل فتح للصفحة بعد أول فتح = إعادة فتح من التطبيق نفسه (5.3.6: لما تبقى النسخة الجديدة منتظرة)
    const navs = []; page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs.push(Date.now() - t0); });
    await goto(page);
    // PROVOKE=1: نعيد ظروف السبب عمداً: طلبات صغيرة من الصفحة لنفس الموقع كل 20ms في أول 3 ثواني، فيوصل طلب للعامل القديم
    //   في نفس لحظة إيقافه (هذا اللي يصير طبيعياً أحياناً مع طلبات التطبيق نفسه)
    if (process.env.PROVOKE) page.evaluate(() => { let i = 0; const t = setInterval(() => { fetch('manifest.webmanifest?p=' + (i++)).catch(() => {}); if (i > 150) clearInterval(t); }, 20); }).catch(() => {});
    if (busy) {
      // «عملية جارية»: المستخدم يكتب سؤال في المساعد وما أرسله. التطبيق ما لازم يعيد فتح الصفحة ويضيع اللي كتبه
      await page.waitForSelector('.askcard', { timeout: 20000 }); await page.click('.askcard'); await page.waitForSelector('#askq');
      await page.fill('#askq', 'سؤال ما انرسل للحين'); await page.focus('#askq');
      const n0 = navs.length; let waited = false;
      for (let t = 0; t < 8000; t += 500) { const s = await swState(page); if (s.waiting) waited = true; await sleep(500); }
      rec.busy = { waitingSeen: waited, reloadsWhileOpen: navs.length - n0, textKept: (await page.inputValue('#askq').catch(() => '')) === 'سؤال ما انرسل للحين' };
      await page.fill('#askq', ''); await page.evaluate(() => document.activeElement && document.activeElement.blur());
    }
    for (let t = 0; t < 30000; t += 500) {
      const s = await swState(page);
      if (rec.states.length === 0 || JSON.stringify(s) !== JSON.stringify(rec.states[rec.states.length - 1].s)) rec.states.push({ t: Date.now() - t0, s });
      if (s.caches && s.caches.length === 1 && s.caches[0] === 'kaydly-' + VER) { rec.ok = true; rec.ms = Date.now() - t0; break; }
      await sleep(500);
    }
    rec.apiDuringWait = apiCount - a0; rec.nudges = nudgeCount - g0; rec.waitingSeen = rec.states.some((x) => x.s && x.s.waiting); rec.appReloads = Math.max(0, navs.length - 1);
    if (!rec.ok) { await goto(page); await sleep(3000); const s = await swState(page); rec.afterReload = s; }
  } catch (e) { rec.error = e.message.split('\n')[0].slice(0, 200); }
  await ctx.close();
  fs.appendFileSync(OUT + '/pwa-attempts.jsonl', JSON.stringify(rec) + '\n');
  const last = rec.states.length ? rec.states[rec.states.length - 1].s : {};
  console.log(`${rec.ok ? 'ok  ' : 'FAIL'} ${from} -> ${VER} [${m}${busy ? ' busy' : ''}] #${n}: ${rec.ok ? rec.ms + 'ms' : 'no switch in 30s; last ' + JSON.stringify(last)} api=${rec.apiDuringWait} appReloads=${rec.appReloads} waitingSeen=${rec.waitingSeen} nudges=${rec.nudges}${rec.busy ? ' busy=' + JSON.stringify(rec.busy) : ''}${rec.error ? ' err=' + rec.error : ''}`);
  return rec;
}

fs.writeFileSync(OUT + '/pwa-attempts.jsonl', '');
const plan = (process.env.PLAN || '5.3.5:10,5.3.4:3,5.3.3:3,5.2.0:3').split(',').map((x) => x.split(':'));
const modes = (process.env.MODES || 'same-origin,cross-origin').split(',');
const all = [];
for (const m of modes) for (const [from, times] of plan) for (let i = 1; i <= +times; i++) all.push(await attempt(from, m, i));
// عملية جارية وقت التحديث (نافذة الرفع مفتوحة)، 5.3.5 ← الحالي
for (const m of modes) for (let i = 1; i <= +(process.env.BUSY ?? 4); i++) all.push(await attempt('5.3.5', m, i, true));
const rows = [['From', 'To', 'Mode', 'Attempt', 'Old version ready', 'Switched in 30s', 'Time ms', 'API requests while waiting', 'Last SW state', 'After one reload', 'Reloads by the app', 'Waiting state seen', 'Nudge page requests', 'Provoked', 'Busy check', 'Error']]
  .concat(all.map((r) => [r.from, r.to, r.mode, r.n, r.oldReady, r.ok, r.ms ?? '', r.apiDuringWait, JSON.stringify(r.states.length ? r.states[r.states.length - 1].s : {}), r.afterReload ? JSON.stringify(r.afterReload.caches) : '', r.appReloads, r.waitingSeen, r.nudges, r.provoke, r.busy ? JSON.stringify(r.busy) : '', r.error]));
fs.writeFileSync(OUT + '/pwa-attempts.csv', '\ufeff' + rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n'));
const sum = {};
for (const r of all) { const k = `${r.from}->${r.to} ${r.mode}${r.busy ? ' busy' : ''}`; sum[k] = sum[k] || { ok: 0, fail: 0, ms: [] }; if (r.ok) { sum[k].ok++; sum[k].ms.push(r.ms); } else sum[k].fail++; }
for (const [k, v] of Object.entries(sum)) { v.ms.sort((a, b) => a - b); console.log(`SUMMARY ${k}: ${v.ok}/${v.ok + v.fail} switched; median ${v.ms[Math.floor(v.ms.length / 2)] ?? '-'}ms max ${v.ms[v.ms.length - 1] ?? '-'}ms`); }
await browser.close(); app.close(); api.close();
const bad = all.filter((r) => !r.ok || (r.busy && (r.busy.reloadsWhileOpen > 0 || !r.busy.textKept))).length;
const busyHit = all.filter((r) => r.busy && r.busy.waitingSeen).length;
console.log(`BUSY: ${all.filter((r) => r.busy).length} attempts, waiting state seen while unsent text was in the box in ${busyHit}, reloads while typing: ${all.filter((r) => r.busy).reduce((a, r) => a + (r.busy.reloadsWhileOpen || 0), 0)}`);
console.log(bad ? `PWA_LOOP_FAILED ${bad}` : 'PWA_LOOP_PASSED');
process.exit(bad ? 1 : 0);

// P0.6-14 (5.3.6): الأداء حسب الحجم مع تكرار: 100 / 1k / 5k / 10k / 20k مستند (SIZES، REPEAT).
// لكل حجم: نفس خلطة perf_scale (فواتير وعقود وسندات إيجار، عملات مختلفة). ولكل تكرار:
//   cold = سياق متصفح جديد (بدون ذاكرة الجهاز ولا كاش)، warm = إعادة فتح نفس السياق (فيه نسخة الجهاز)
//   نقيس: فتح الرئيسية، قائمة المستندات، البحث، مركز الضريبة، تنزيل Excel.
// الذاكرة من Chrome DevTools (Performance.getMetrics): JSHeapUsedSize (المستخدم فعلاً) وJSHeapTotalSize (المحجوز)،
//   وأعلى قيمة أثناء العمليات (عينة كل 100ms)، وذاكرة عمليات Chromium كلها (RSS من /proc). عشان نفهم الفرق بين 215MB و600MB.
// المهام الطويلة (>50ms) من PerformanceObserver('longtask'). النتيجة: الوسيط وP95 لكل قياس.
// الأرقام من حاوية محلية بدون جهاز حقيقي ولا شبكة حقيقية: للمقارنة بين الأحجام فقط.
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/';
const SIZES = (process.env.SIZES || '100,1000,5000,10000,20000').split(',').map(Number);
const REPEAT = +(process.env.REPEAT || 5);
const OUT = process.env.OUT || '/tmp/perf-p06'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const browser = await chromium.launch();
const tag = Date.now().toString(36);
const now = () => performance.now();
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return null; return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };
const med = (a) => pct(a, 50);
// ذاكرة كل عمليات Chromium (RSS بالميجا) — مجموع كل العمليات: المتصفح والعارض والـ GPU والشبكة
const chromeRss = () => { try { return Math.round(+execSync("ps -eo rss,comm | awk '/chrom|headless_shell/ {s+=$1} END {print s+0}'").toString().trim() / 1024); } catch { return null; } };

async function seed(N) {
  const email = `p6perf${N}-${tag}@test.om`, name = `أداء P06 ${N} ${tag}`;
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
  const page = await ctx.newPage();
  await page.goto(BASE); await page.waitForSelector('#em');
  await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
  await page.waitForSelector('#wsn'); await page.fill('#wsn', name); await page.click('#ob button[type=submit]');
  await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
  const state = await ctx.storageState(); await ctx.close();
  const ws = (await db.query('select id from workspaces where name = $1', [name])).rows[0].id;
  await db.query("update workspaces set plan = 'office', services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [ws]);
  const inv = Math.round(N * 0.95), leases = Math.max(1, Math.round(N * 0.004)), rec = N - inv - leases;
  await db.query(`insert into documents (workspace_id, kind, doc_subtype, doc_no, party, vat_no, doc_date, amount, vat_amount, currency, currency_confirmed, paid_amount)
    select $1, 'invoice', case when g % 25 = 0 then 'credit_note' else 'invoice' end, 'P-' || g, 'مورد ' || (g % 200), 'VAT' || (g % 200),
      current_date - (g % 365), round((5 + (g * 37) % 500)::numeric, 3), round(((5 + (g * 37) % 500) * 0.05)::numeric, 3),
      (array['OMR', 'OMR', 'USD', 'AED'])[1 + g % 4], g % 50 <> 7, case when g % 3 = 2 then round((5 + (g * 37) % 500)::numeric, 3) end
    from generate_series(1, $2::int) g`, [ws, inv]);
  await db.query(`insert into documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, currency, currency_confirmed)
    select $1, 'lease', 'PS-' || g, 'مستأجر ' || g, date_trunc('year', current_date)::date - 180, date_trunc('year', current_date)::date + 365, 100 + g, 'OMR', true from generate_series(1, $2::int) g`, [ws, leases]);
  await db.query(`insert into documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
    select $1, 'receipt', 'rent', 'PR-' || g, 'PS-' || (1 + g % $3::int), 100 + (1 + g % $3::int), current_date - (g % 300), 'OMR', true from generate_series(1, $2::int) g`, [ws, rec, leases]);
  const count = (await db.query('select count(*)::int n from documents where workspace_id = $1', [ws])).rows[0].n;
  return { state, ws, count };
}

async function measure(page, cdp) {
  const r = {}; let peakUsed = 0, peakTotal = 0, sampling = true;
  const metric = async () => { const m = await cdp.send('Performance.getMetrics'); const g = (n) => (m.metrics.find((x) => x.name === n) || {}).value || 0; return { used: g('JSHeapUsedSize'), total: g('JSHeapTotalSize') }; };
  const sampler = (async () => { while (sampling) { try { const m = await metric(); peakUsed = Math.max(peakUsed, m.used); peakTotal = Math.max(peakTotal, m.total); } catch {} await new Promise((x) => setTimeout(x, 100)); } })();
  let rssPeak = 0; const rssSampler = setInterval(() => { const v = chromeRss(); if (v) rssPeak = Math.max(rssPeak, v); }, 250);
  const t = async (fn) => { const s = now(); await fn(); return Math.round(now() - s); };
  r.home = await t(async () => { await page.goto(BASE); await page.waitForSelector('.hero', { timeout: 240000 }); await page.waitForLoadState('networkidle', { timeout: 240000 }); });
  const steady = await metric(); r.heap_used_mb = Math.round(steady.used / 1048576); r.heap_total_mb = Math.round(steady.total / 1048576);
  r.docs = await t(async () => { await page.locator('[data-nav=docs]:visible').first().click(); await page.waitForSelector('#q'); await page.waitForSelector('.row[data-doc]', { timeout: 60000 }); });
  r.search = await t(async () => { await page.fill('#q', 'مورد 17'); await page.waitForTimeout(50); await page.waitForFunction(() => document.querySelectorAll('.row[data-doc]').length > 0, null, { timeout: 30000 }); });
  const toExport = async () => { await page.locator('[data-nav=more]:visible').first().click().catch(() => {}); await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click()); };
  r.vat = await t(async () => { await toExport(); await page.waitForSelector('[data-nav=vat]'); await page.click('[data-nav=vat]'); await page.waitForSelector('#vatt, .empty', { timeout: 120000 }); });
  r.xlsx = await t(async () => { await toExport(); await page.waitForSelector('#ey'); const [d] = await Promise.all([page.waitForEvent('download', { timeout: 240000 }), page.click('[data-act=xlsx]')]); await d.path(); });
  sampling = false; await sampler; clearInterval(rssSampler);
  r.heap_peak_used_mb = Math.round(peakUsed / 1048576); r.heap_peak_total_mb = Math.round(peakTotal / 1048576);
  r.chromium_rss_peak_mb = rssPeak;
  const lt = await page.evaluate(() => window.__lt || []);
  r.long_tasks = lt.length; r.long_task_ms = Math.round(lt.reduce((s, x) => s + x, 0)); r.long_task_max_ms = Math.round(Math.max(0, ...lt));
  return r;
}

const all = [];
for (const N of SIZES) {
  const { state, ws, count } = await seed(N);
  const runs = { cold: [], warm: [] };
  for (let i = 0; i < REPEAT; i++) {
    for (const kind of ['cold', 'warm']) {
      // cold: سياق جديد لكل تكرار. warm: نفس السياق بعد فتحة أولى كاملة (نسخة الجهاز موجودة)
      const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', storageState: state, acceptDownloads: true });
      await ctx.addInitScript(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {} });
      const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      if (kind === 'warm') { await page.goto(BASE); await page.waitForSelector('.hero', { timeout: 240000 }); await page.waitForLoadState('networkidle', { timeout: 240000 }); await page.waitForTimeout(500); }
      const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
      if (kind === 'warm') await page.evaluate(() => { window.__lt = []; });
      const r = await measure(page, cdp); r.page_errors = errors.length; r.page_error_messages = [...new Set(errors.map((m) => m.slice(0, 160)))].slice(0, 3);
      runs[kind].push(r);
      console.log(`${N} ${kind} #${i + 1} ${JSON.stringify(r)}`);
      await ctx.close();
    }
  }
  const q = async (sql) => { const out = []; for (let i = 0; i < REPEAT; i++) { const s = now(); await db.query(sql, [ws]); out.push(Math.round(now() - s)); } return { median: med(out), p95: pct(out, 95) }; };
  const summary = { size: N, documents: count, repeat: REPEAT };
  for (const kind of ['cold', 'warm']) {
    summary[kind] = {};
    for (const k of Object.keys(runs[kind][0])) { const vals = runs[kind].map((x) => x[k]); summary[kind][k] = { median: med(vals), p95: pct(vals, 95), max: Math.max(...vals) }; }
  }
  summary.db_ledger_ms = await q('select currency, sum(amount) from public.ledger where workspace_id = $1 group by currency');
  summary.db_rent_rows_ms = await q('select count(*) from public.rent_rows($1, current_date)');
  all.push({ summary, runs });
  fs.writeFileSync(OUT + '/perf-p06.json', JSON.stringify({ environment: 'حاوية محلية: supabase/postgres 17.11 + PostgREST في docker، Chromium headless بمحاكاة Pixel 7. مو جهاز حقيقي ولا شبكة حقيقية.', results: all }, null, 1));
}
const M = ['home', 'docs', 'search', 'vat', 'xlsx', 'heap_used_mb', 'heap_peak_used_mb', 'heap_peak_total_mb', 'chromium_rss_peak_mb', 'long_tasks', 'long_task_max_ms'];
const rows = [['Size', 'Mode', 'Metric', 'Median', 'P95', 'Max', 'Repeats']];
for (const { summary } of all) for (const kind of ['cold', 'warm']) for (const m of M) { const v = summary[kind][m]; rows.push([summary.size, kind, m, v.median, v.p95, v.max, REPEAT]); }
for (const { summary } of all) { rows.push([summary.size, 'db', 'ledger_ms', summary.db_ledger_ms.median, summary.db_ledger_ms.p95, '', REPEAT]); rows.push([summary.size, 'db', 'rent_rows_ms', summary.db_rent_rows_ms.median, summary.db_rent_rows_ms.p95, '', REPEAT]); }
fs.writeFileSync(OUT + '/performance-comparison.csv', '\ufeff' + rows.map((r) => r.join(',')).join('\n'));
await browser.close(); await db.end();
console.log('PERF_P06_DONE');

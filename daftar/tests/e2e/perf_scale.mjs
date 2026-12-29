// P0.5: الأداء حسب الحجم: 100 / 1,000 / 5,000 / 10,000 / 20,000 مستند (SIZES=... لتغييرها).
// لكل حجم: مساحة جديدة ببيانات وهمية (نفس خلطة load10k)، ونقيس في المتصفح (جوال Pixel 7):
// فتح الرئيسية، قائمة المستندات، البحث، مركز الضريبة، تنزيل Excel، وفي القاعدة: استعلام الدفتر وجدول الإيجار.
// الأرقام من هذي البيئة (حاوية سحابية بدون شبكة حقيقية)، فهي للمقارنة بين الأحجام، مو وعد بسرعة الإنتاج.
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/';
const SIZES = (process.env.SIZES || '100,1000,5000,10000,20000').split(',').map(Number);
const OUT = process.env.OUT_JSON || '/tmp/performance-results.json';
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const browser = await chromium.launch();
const results = [];
const ms = async (fn) => { const s = performance.now(); await fn(); return Math.round(performance.now() - s); };

for (const N of SIZES) {
  const email = `perf${N}@test.om`, name = `أداء ${N}`;
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE); await page.waitForSelector('#em');
  await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
  await page.waitForSelector('#wsn'); await page.fill('#wsn', name); await page.click('#ob button[type=submit]');
  await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
  const ws = (await db.query('select id from workspaces where name = $1', [name])).rows[0].id;
  await db.query("update workspaces set plan = 'office', services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [ws]);
  const inv = Math.round(N * 0.95), leases = Math.max(1, Math.round(N * 0.004)), rec = N - inv - leases;
  const insertMs = await ms(async () => {
    await db.query(`insert into documents (workspace_id, kind, doc_subtype, doc_no, party, vat_no, doc_date, amount, vat_amount, currency, currency_confirmed, paid_amount)
      select $1, 'invoice', case when g % 25 = 0 then 'credit_note' else 'invoice' end, 'P-' || g, 'مورد ' || (g % 200), 'VAT' || (g % 200),
        current_date - (g % 365), round((5 + (g * 37) % 500)::numeric, 3), round(((5 + (g * 37) % 500) * 0.05)::numeric, 3),
        (array['OMR', 'OMR', 'USD', 'AED'])[1 + g % 4], g % 50 <> 7, case when g % 3 = 2 then round((5 + (g * 37) % 500)::numeric, 3) end
      from generate_series(1, $2::int) g`, [ws, inv]);
    await db.query(`insert into documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, currency, currency_confirmed)
      select $1, 'lease', 'PS-' || g, 'مستأجر ' || g, date_trunc('year', current_date)::date - 180, date_trunc('year', current_date)::date + 365, 100 + g, 'OMR', true from generate_series(1, $2::int) g`, [ws, leases]);
    await db.query(`insert into documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency, currency_confirmed)
      select $1, 'receipt', 'rent', 'PR-' || g, 'PS-' || (1 + g % $3::int), 100 + (1 + g % $3::int), current_date - (g % 300), 'OMR', true from generate_series(1, $2::int) g`, [ws, rec, leases]);
  });
  const count = (await db.query('select count(*)::int n from documents where workspace_id = $1', [ws])).rows[0].n;
  const r = { documents: count, insert_ms: insertMs };
  r.home_ms = await ms(async () => { await page.goto(BASE); await page.waitForSelector('.hero', { timeout: 180000 }); await page.waitForLoadState('networkidle'); });
  r.docs_ms = await ms(async () => { await page.locator('[data-nav=docs]:visible').first().click(); await page.waitForSelector('#q'); await page.waitForSelector('.row[data-doc]', { timeout: 60000 }); });
  r.search_ms = await ms(async () => { await page.fill('#q', 'مورد 17'); await page.waitForTimeout(50); await page.waitForFunction(() => document.querySelectorAll('.row[data-doc]').length > 0, null, { timeout: 30000 }); });
  r.rows_rendered = await page.$$eval('.row[data-doc]', (x) => x.length);
  r.vat_ms = await ms(async () => {
    await page.goto(BASE); await page.waitForSelector('.hero');
    // مركز الضريبة ينفتح من زر داخل شاشة التصدير
    await page.locator('[data-nav=more]:visible').first().click().catch(() => {});
    await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
    await page.waitForSelector('[data-nav=vat]'); await page.click('[data-nav=vat]'); await page.waitForSelector('#vatt, .empty', { timeout: 60000 });
  });
  r.xlsx_ms = await ms(async () => {
    await page.goto(BASE); await page.waitForSelector('.hero');
    await page.locator('[data-nav=more]:visible').first().click().catch(() => {});
    await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
    await page.waitForSelector('#ey');
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click('[data-act=xlsx]')]);
    await d.path();
  });
  const q = async (sql) => { const s = performance.now(); await db.query(sql, [ws]); return Math.round(performance.now() - s); };
  r.db_ledger_ms = await q('select currency, sum(amount) from public.ledger where workspace_id = $1 group by currency');
  r.db_rent_schedule_ms = await q('select count(*) from public.rent_rows($1, current_date)');
  r.heap_mb = Math.round((await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0))) / 1048576);
  r.page_errors = errors.length;
  console.log(N, JSON.stringify(r));
  results.push({ size: N, ...r });
  await ctx.close();
}
fs.writeFileSync(OUT, JSON.stringify({ environment: 'حاوية محلية: Postgres 17.11 (supabase/postgres) + PostgREST 12.2 في docker، Chromium headless بمحاكاة Pixel 7. مو جهاز حقيقي ولا شبكة حقيقية', sizes: results }, null, 1));
await browser.close(); await db.end();
console.log('PERF_SCALE_DONE');

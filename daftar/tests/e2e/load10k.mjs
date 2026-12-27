// اختبار الحجم: 10,000 مستند بعملات مختلفة ومرتجعات وعملات غير مؤكدة وإيجارات
// يحتاج: ./start.sh شغّال. يقيس الرئيسية والمستندات ومركز الضريبة والإكسل والنسخة الكاملة، ويتأكد إن الأرقام تطابق القاعدة.
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const XLSX = require('../../web/vendor/xlsx-mini-0.18.5.js');

const BASE = 'http://127.0.0.1:8090/';
const OUT = process.env.OUT || '/tmp/load10k';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0; const times = {};
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const t = async (name, fn) => { const s = Date.now(); const r = await fn(); times[name] = Date.now() - s; console.log(`  ${name}: ${times[name]} ms`); return r; };
const num = (s) => +String(s).replace(/[^\d.\-]/g, '');

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE); await page.waitForSelector('#em');
await page.fill('#em', 'load@test.om'); await page.click('button[type=submit]'); await page.fill('#code', '123456');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'حمل'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid');
for (const k of ['rentals', 'receipts']) await page.click(`[data-svc=${k}]`);
await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const ws = (await db.query("select id from workspaces where name = 'حمل'")).rows[0].id;
await db.query("update workspaces set plan = 'office' where id = $1", [ws]);

// 10,000 مستند: خلال آخر 12 شهر، 3 عملات، كل 25 مرتجع، كل 50 عملة غير مؤكدة، 40 عقد إيجار مع سنداتها
await t('insert 10k (db)', async () => {
  await db.query(`insert into documents (workspace_id, kind, doc_subtype, doc_no, party, vat_no, doc_date, amount, vat_amount, currency, currency_confirmed, paid_amount, balance_due)
    select $1, 'invoice', case when g % 25 = 0 then 'credit_note' else 'invoice' end, 'L-' || g, 'مورد ' || (g % 200), 'VAT' || (g % 200),
      current_date - (g % 365), round((5 + (g * 37) % 500)::numeric, 3), round(((5 + (g * 37) % 500) * 0.05)::numeric, 3),
      (array['OMR', 'OMR', 'USD', 'AED'])[1 + g % 4], g % 50 <> 7,
      case when g % 3 = 0 then null when g % 3 = 1 then 0 else round((5 + (g * 37) % 500)::numeric, 3) end,
      case when g % 3 = 2 then 0 else null end
    from generate_series(1, 9500) g`, [ws]);
  await db.query(`insert into documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, currency)
    select $1, 'lease', 'LS-' || g, 'مستأجر ' || g, date_trunc('year', current_date)::date - 180, date_trunc('year', current_date)::date + 365, 100 + g, 'OMR' from generate_series(1, 40) g`, [ws]);
  await db.query(`insert into documents (workspace_id, kind, service, doc_no, contract_no, paid_amount, doc_date, currency)
    select $1, 'receipt', 'rent', 'RC-' || g, 'LS-' || (1 + g % 40), 100 + (1 + g % 40), current_date - (g % 300), 'OMR' from generate_series(1, 460) g`, [ws]);
});
const N = (await db.query('select count(*)::int n from documents where workspace_id = $1', [ws])).rows[0].n;
ok(N === 10000, `10,000 documents in the workspace (${N})`);

await t('home (reload → hero)', async () => { await page.reload(); await page.waitForFunction(() => document.querySelectorAll('[data-hero-out] [data-cur]').length >= 3, null, { timeout: 60000 }); });
const m0 = (await db.query("select to_char(current_date, 'YYYY-MM') m")).rows[0].m;
const exp = Object.fromEntries((await db.query(`select currency, sum(amount) s from ledger where workspace_id = $1 and direction = 'out' and to_char(on_date, 'YYYY-MM') = $2 group by 1`, [ws, m0])).rows.map((r) => [r.currency, +r.s]));
const hero = Object.fromEntries(await page.$$eval('[data-hero-out] [data-cur]', (els) => els.map((e) => [e.dataset.cur, e.firstChild.textContent])));
ok(Object.keys(exp).every((c) => Math.abs(num(hero[c]) - exp[c]) < 0.01), 'home totals per currency equal the database ledger at 10k docs: ' + JSON.stringify(hero));
ok(times['home (reload → hero)'] < 8000, 'home loads in under 8 s with 10k docs');
await page.screenshot({ path: `${OUT}/load-home.png` });

await t('documents list', async () => { await page.click('[data-nav=docs]'); await page.waitForSelector('.row[data-doc]', { timeout: 60000 }); });
await t('search', async () => { await page.fill('#q', 'L-9499'); await page.waitForFunction(() => document.querySelectorAll('.row[data-doc]').length === 1, null, { timeout: 20000 }); });
ok(true, 'search finds one document among 10k');

const openExport = async () => {
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
};
await openExport(); await page.waitForSelector('[data-nav=vat]');
await t('VAT center (year)', async () => { await page.click('[data-nav=vat]'); await page.waitForSelector('#vatf'); await page.waitForSelector('[data-vattotal]', { timeout: 60000 }); });
await page.click('[data-vm=y]').catch(() => {}); await page.waitForTimeout(500);
const vy = (await db.query("select to_char(current_date, 'YYYY') y")).rows[0].y;
await page.selectOption('#vy', vy).catch(() => {}); await page.selectOption('#vcur', 'OMR').catch(() => {}); await page.waitForTimeout(800);
const vexp = +(await db.query(`select coalesce(sum(case when doc_subtype = 'credit_note' then -vat_amount else vat_amount end), 0) s from documents where workspace_id = $1 and kind = 'invoice' and currency = 'OMR' and currency_confirmed and to_char(doc_date, 'YYYY') = $2`, [ws, vy])).rows[0].s;
const vgot = num(await page.$eval('[data-vatcur=OMR] [data-vattotal]', (e) => e.textContent).catch(() => 'NaN'));
ok(Math.abs(vgot - vexp) < 0.01, `VAT center net OMR VAT for the year matches the database (${vgot} = ${vexp.toFixed(3)})`);

await openExport(); await page.waitForSelector('#ey');
await page.selectOption('#ey', vy);
const xf = await t('Excel export (year)', async () => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('[data-act=xlsx]')]); const f = `${OUT}/load.xlsx`; await d.saveAs(f); return f; });
const wb = XLSX.read(fs.readFileSync(xf));
const docSheet = wb.SheetNames.find((n) => /المستندات|كل المستندات/.test(n)) || wb.SheetNames[0];
const rows = XLSX.utils.sheet_to_json(wb.Sheets[docSheet]).length;
const yN = (await db.query(`select count(*)::int n from documents where workspace_id = $1 and to_char(coalesce(doc_date, bill_month, start_date), 'YYYY') = $2`, [ws, vy])).rows[0].n;
ok(rows === yN, `Excel documents sheet has every document of the year (${rows} = ${yN})`);

await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=backup]');
const bk = await t('full backup (10k)', async () => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click('[data-act=backup]')]); const f = `${OUT}/load-backup.zip`; await d.saveAs(f); return f; });
{
  const { execFileSync } = await import('node:child_process');
  const j = JSON.parse(execFileSync('unzip', ['-p', bk, 'backup.json'], { maxBuffer: 1 << 28 }).toString());
  ok(j.documents.length === 10000 && j.counts.documents === 10000 && new Set(j.documents.map((d) => d.id)).size === 10000, `backup has exactly 10,000 unique documents (${j.documents.length})`);
}
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
fs.writeFileSync(`${OUT}/times.json`, JSON.stringify(times, null, 1));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

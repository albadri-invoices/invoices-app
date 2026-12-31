// P0.6-08 (5.3.6): تاريخ التقرير واحد في SQL (report_date) وExcel وCSV، تحت Asia/Muscat وUTC،
// وحتى لو الخادم رجّع طوابع الوقت بمنطقة +04:00 (نحاكيها بإعادة كتابة رد الخادم لنفس اللحظة).
// المرجع: report_date من قاعدة البيانات. والترتيب في التصدير ثابت (التاريخ ثم المعرّف). يحتاج ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import fs from 'node:fs';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const XL = require('../../web/vendor/xlsx-mini-0.18.5.js');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p06-dates'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const tag = Date.now().toString(36);
const browser = await chromium.launch();
const errors = [];

// المستخدم والمساحة (من الواجهة مرة وحدة)
const email = `dt6-${tag}@test.om`, wsName = 'تواريخ P06 ' + tag;
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' }); const p = await ctx.newPage();
  await p.goto(BASE); await p.waitForSelector('#em'); await p.fill('#em', email); await p.click('button[type=submit]'); await p.fill('#code', '123456');
  await p.waitForSelector('#wsn'); await p.fill('#wsn', wsName); await p.click('#ob button[type=submit]');
  await p.waitForSelector('.svc-grid'); await p.click('#svf button[type=submit]'); await p.waitForSelector('.hero'); await ctx.close();
}
const WS = (await db.query('select id from workspaces where name = $1', [wsName])).rows[0].id;
await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);
const ins = async (o) => {
  const cols = Object.keys(o);
  return (await db.query(`insert into documents (workspace_id, ${cols.join(',')}) values ($1, ${cols.map((_, i) => '$' + (i + 2)).join(',')}) returning id`, [WS, ...Object.values(o)])).rows[0].id;
};
const base = { kind: 'invoice', direction: 'out', amount: 10, currency: 'OMR', currency_confirmed: true };
const DOCS = {
  'DT-ADD-0100+04': { ...base, doc_no: 'DT-ADD-0100+04', created_at: '2026-01-01T01:00:00+04:00' },            // بلا تاريخ، أضيف 1 يناير 1 الفجر مسقط
  'DT-ADD-0400+04': { ...base, doc_no: 'DT-ADD-0400+04', created_at: '2026-01-01T04:00:00+04:00' },            // 1 يناير 4 الفجر مسقط = منتصف الليل UTC
  'DT-ISSUE-1231':  { ...base, doc_no: 'DT-ISSUE-1231', doc_date: '2025-12-31', bill_month: '2026-01-01' },    // إصدار 31 ديسمبر وخدمة يناير
  'DT-MONTH-01':    { kind: 'electricity', direction: 'out', amount: 7, currency: 'OMR', currency_confirmed: true, account_no: 'DT-EL', doc_no: 'DT-MONTH-01', bill_month: '2026-01-01' },
  'DT-LEAP':        { ...base, doc_no: 'DT-LEAP', doc_date: '2024-02-29' },
  'DT-RESTORED':    { ...base, doc_no: 'DT-RESTORED', orig_created_at: '2024-02-29T23:30:00+04:00', created_at: '2026-06-01T10:00:00Z' },
  'DT-REC-NODATE':  { kind: 'receipt', direction: 'out', paid_amount: 5, currency: 'OMR', currency_confirmed: true, doc_no: 'DT-REC-NODATE', created_at: '2026-03-01T02:00:00+04:00' },
  'DT-SAME-A':      { ...base, doc_no: 'DT-SAME-A', doc_date: '2026-05-05' },
  'DT-SAME-B':      { ...base, doc_no: 'DT-SAME-B', doc_date: '2026-05-05' },
};
for (const o of Object.values(DOCS)) await ins(o);
const ref = Object.fromEntries((await db.query(`select doc_no, public.report_date(d)::text as rd, id::text from documents d where workspace_id = $1`, [WS])).rows.map((r) => [r.doc_no, r]));
console.log('NOTE SQL report_date: ' + Object.entries(ref).map(([k, v]) => `${k}=${v.rd}`).join(' '));
ok(ref['DT-ADD-0100+04'].rd === '2025-12-31' && ref['DT-ADD-0400+04'].rd === '2026-01-01' && ref['DT-RESTORED'].rd === '2024-02-29' && ref['DT-REC-NODATE'].rd === '2026-02-28',
  'SQL reference: added-at days are UTC days (01:00+04 → 2025-12-31, 04:00+04 → 2026-01-01), restored keeps its original added-at date');

// يكتب كل طوابع الوقت في رد الخادم بمنطقة +04:00 (نفس اللحظة)
const toPlus4 = (v) => { const t = new Date(v); if (isNaN(t)) return v; const l = new Date(t.getTime() + 4 * 3600e3).toISOString().slice(0, 19); return l + '+04:00'; };
const sheetRows = (wb, pred) => { const n = wb.SheetNames.find((x) => pred(XL.utils.sheet_to_json(wb.Sheets[x], { header: 1 })[0] || [])); return n ? XL.utils.sheet_to_json(wb.Sheets[n], { defval: null }) : []; };

for (const tz of ['Asia/Muscat', 'UTC']) for (const plus4 of [false, true]) {
  const label = `${tz}${plus4 ? ', server timestamps as +04:00' : ''}`;
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', timezoneId: tz, acceptDownloads: true });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  if (plus4) await page.route('**/rest/v1/documents*', async (route) => {
    const r = await route.fetch(); const txt = await r.text(); let j;
    try { j = JSON.parse(txt); } catch { return route.fulfill({ response: r, body: txt }); }
    if (Array.isArray(j)) for (const d of j) for (const k of ['created_at', 'orig_created_at', 'updated_at']) if (d && d[k]) d[k] = toPlus4(d[k]);
    return route.fulfill({ response: r, json: j });
  });
  await page.goto(BASE); await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
  await page.waitForSelector('.hero');
  const exp = async (year, kind) => {
    await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
    await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
    await page.waitForSelector('#ey'); await page.selectOption('#ey', year);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`[data-act=${kind}]`)]);
    const f = `${OUT}/${tz.replace('/', '-')}${plus4 ? '-p4' : ''}-${year}.${kind}`; await dl.saveAs(f); return f;
  };
  // كل سنة فيها مستندات: الملف يحمل بس مستنداتها، وبتاريخ التقرير نفسه اللي في SQL
  const years = [...new Set(Object.values(ref).map((r) => r.rd.slice(0, 4)))].sort();
  const bad = [], seen = {};
  for (const y of years) {
    const wb = XL.read(fs.readFileSync(await exp(y, 'xlsx')));
    const all = sheetRows(wb, (h) => h.includes('رقم المستند') && h.includes('يُحسب كـ'));
    for (const r of all) { const no = r['رقم المستند']; if (!ref[no]) continue; seen[no] = (seen[no] || 0) + 1; if (r['تاريخ التقرير'] !== ref[no].rd) bad.push(`xlsx ${no}=${r['تاريخ التقرير']}≠${ref[no].rd}`); }
    // الترتيب في ورقة كل المستندات: تاريخ التقرير ثم المعرّف
    const order = all.filter((r) => ref[r['رقم المستند']]).map((r) => r['رقم المستند']);
    const want = [...order].sort((a, b) => ref[a].rd.localeCompare(ref[b].rd) || ref[a].id.localeCompare(ref[b].id));
    if (order.join() !== want.join()) bad.push(`xlsx order ${y}: ${order.join(' ')} ≠ ${want.join(' ')}`);
    const csv = fs.readFileSync(await exp(y, 'csv'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
    for (const c of csv) { const no = c[4]; if (!ref[no]) continue; if (c[0] !== ref[no].rd) bad.push(`csv ${no}=${c[0]}≠${ref[no].rd}`); }
    const corder = csv.filter((c) => ref[c[4]]).map((c) => c[4]);
    const cwant = [...corder].sort((a, b) => ref[a].rd.localeCompare(ref[b].rd) || ref[a].id.localeCompare(ref[b].id));
    if (corder.join() !== cwant.join()) bad.push(`csv order ${y}: ${corder.join(' ')}`);
  }
  const missing = Object.keys(ref).filter((k) => seen[k] !== 1);
  ok(bad.length === 0 && missing.length === 0, `${label}: every document is in exactly one year's export, with SQL's report date, in the same order in Excel and CSV (${[...bad, ...missing.map((m) => 'missing/dup ' + m)].slice(0, 4).join(' | ') || 'all match'})`);
  await ctx.close();
}
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

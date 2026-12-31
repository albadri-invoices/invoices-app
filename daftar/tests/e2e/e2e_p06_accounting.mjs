// P0.6-07 (5.3.6): الحسابات بدقة كل عملة — OMR AED SAR USD EUR KWD BHD JPY.
// لكل عملة: فواتير بالحالات الإلزامية، وبعدين نصدّر Excel وCSV من التطبيق ونقرا الخلايا نفسها، ونقارنها بمرجع حسابي مستقل
// (أعداد صحيحة بأصغر وحدة في العملة، محسوب هنا بدون منطق التطبيق).
// يحتاج: ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import fs from 'node:fs';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const XL = require('../../web/vendor/xlsx-mini-0.18.5.js');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p06-accounting'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);

// ---------- المرجع المستقل ----------
// خانات كل عملة حسب ISO 4217 (مكتوبة هنا مستقلة عن التطبيق)
const ISO = { OMR: 3, KWD: 3, BHD: 3, AED: 2, SAR: 2, USD: 2, EUR: 2, JPY: 0 };
const M = (v, c) => Math.round(Math.abs(v) * 10 ** ISO[c] + 1e-7) * Math.sign(v); // مبلغ ← أصغر وحدة (عدد صحيح)
const U = (n, c) => n / 10 ** ISO[c];                                               // أصغر وحدة ← مبلغ
const unit = (c) => U(1, c);                                                        // أصغر وحدة: 0.001 / 0.01 / 1

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const email = `acc6-${tag}@test.om`;
await page.goto(BASE);
await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'محاسبة P06 ' + tag); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const WS = (await db.query('select id from workspaces where name = $1', ['محاسبة P06 ' + tag])).rows[0].id;
await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);
const ins = async (o) => {
  const cols = Object.keys(o);
  return (await db.query(`insert into documents (workspace_id, ${cols.join(',')}) values ($1, ${cols.map((_, i) => '$' + (i + 2)).join(',')}) returning id`, [WS, ...Object.values(o)])).rows[0].id;
};

// ---------- البيانات: سنة لكل عملة ----------
const CURS = ['OMR', 'AED', 'SAR', 'USD', 'EUR', 'KWD', 'BHD', 'JPY'];
const expect = {};
for (const [i, c] of CURS.entries()) {
  const y = String(2001 + i), u = unit(c), d = (no, o) => ins({ kind: 'invoice', direction: 'out', doc_no: `${c}-${no}`, party: `مورد ${c}`, description: `${c} ${no}`,
    amount: 105, currency: c, doc_date: `${y}-03-10`, currency_confirmed: true, vat_no: 'OM1100000000', ...o });
  // A) إجمالي 105 ومدفوع 40 وتقريب +أصغر وحدة×100 (0.100 / 0.10 / 100 ين ← نخليه 1 ين للين) ← المتبقي
  const rndA = c === 'JPY' ? 1 : 0.1;
  await d('A', { net_amount: 100, vat_amount: 5, paid_amount: 40, rounding_amount: rndA });
  // B) صافي + ضريبة يختلف عن الإجمالي بأصغر وحدة×10 (100.010 + 5 = 105.010 للريال العماني) ← لازم يطلع تعارض
  const netB = c === 'JPY' ? 99 : 100 + 10 * u;
  await d('B', { net_amount: netB, vat_amount: 5 });
  // B0) مطابق تماماً ← بدون تعارض
  await d('B0', { net_amount: 100, vat_amount: 5 });
  // C) تقريب سالب
  const rndC = c === 'JPY' ? -1 : -0.1;
  await d('C', { net_amount: 100, vat_amount: 5, paid_amount: 40, rounding_amount: rndC });
  // D) دفع زائد
  await d('D', { net_amount: 100, vat_amount: 5, paid_amount: 120 });
  // E) المدفوع فاضي، المستحق مكتوب ← المدفوع مستنتج
  await d('E', { net_amount: 100, vat_amount: 5, balance_due: 65 });
  expect[c] = {
    y,
    A: { left: U(M(105, c) + M(rndA, c) - M(40, c), c), paid: 40 },
    C: { left: U(M(105, c) + M(rndC, c) - M(40, c), c), paid: 40 },
    E: { paid: U(M(105, c) - M(65, c), c), left: 65 },
    B: { mismatch: M(netB, c) + M(5, c) !== M(105, c) },
  };
}

// ---------- القراءة من التطبيق ----------
const exportPage = async () => {
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('#ey');
};
const sheetRows = (wb, pred) => {
  const name = wb.SheetNames.find((n) => { const sh = wb.Sheets[n]; return sh && sh['!ref'] && pred(XL.utils.sheet_to_json(sh, { header: 1 })[0] || []); });
  return name ? { name, rows: XL.utils.sheet_to_json(wb.Sheets[name], { defval: null }), sheet: wb.Sheets[name] } : { rows: [] };
};
const xlsxOf = async (year) => {
  await exportPage(); await page.selectOption('#ey', year);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
  const f = `${OUT}/acc-${year}.xlsx`; await dl.saveAs(f);
  const wb = XL.read(fs.readFileSync(f), { cellFormula: true });
  const v = sheetRows(wb, (h) => h.includes('رقم الفاتورة') && h.includes('المدفوع المثبت'));
  return { vat: Object.fromEntries(v.rows.map((r) => [r['رقم الفاتورة'], r])), sheet: v.sheet, wb };
};
const csvOf = async (year) => {
  await exportPage(); await page.selectOption('#ey', year);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=csv]')]);
  const f = `${OUT}/acc-${year}.csv`; await dl.saveAs(f);
  return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
};
const eq = (a, b, c) => a != null && b != null && M(+a, c) === M(+b, c);

for (const c of CURS) {
  const e = expect[c];
  const x = await xlsxOf(e.y);
  const A = x.vat[`${c}-A`] || {}, B = x.vat[`${c}-B`] || {}, B0 = x.vat[`${c}-B0`] || {}, C = x.vat[`${c}-C`] || {}, D = x.vat[`${c}-D`] || {}, E = x.vat[`${c}-E`] || {};
  ok(eq(A['المتبقي'], e.A.left, c) && eq(A['المدفوع المثبت'], 40, c) && A['العملة'] === c,
    `${c}: 105 − 40 + rounding ${c === 'JPY' ? '+1' : '+0.1'} → remaining ${e.A.left} (Excel cell: ${A['المتبقي']}, paid ${A['المدفوع المثبت']})`);
  ok(eq(C['المتبقي'], e.C.left, c), `${c}: negative rounding → remaining ${e.C.left} (Excel cell: ${C['المتبقي']})`);
  ok(e.B.mismatch && String(B['ملاحظات'] || '').includes('المجموع ما يطابق') && !String(B0['ملاحظات'] || '').includes('المجموع ما يطابق'),
    `${c}: net + VAT off by ${c === 'JPY' ? '1 yen' : '10 minor units'} from the total is shown as a conflict; an exact one is not (B: "${B['ملاحظات'] || ''}")`);
  ok(String(D['ملاحظات'] || '').includes('مدفوع أكثر') && eq(D['المدفوع المثبت'], 120, c), `${c}: overpayment is shown (D: paid ${D['المدفوع المثبت']}, "${D['ملاحظات'] || ''}")`);
  ok(eq(E['المدفوع المثبت'], e.E.paid, c) && eq(E['المتبقي'], 65, c), `${c}: empty paid_amount, balance due written → paid inferred ${e.E.paid} (Excel: ${E['المدفوع المثبت']} / ${E['المتبقي']})`);
  // كل خلية مبلغ في ورقة الضريبة بخانات العملة بالضبط (ما فيه 0.30000000000000004 ولا ين بكسور)
  const money = ['قبل الضريبة', 'الضريبة', 'الإجمالي', 'المدفوع المثبت', 'المتبقي', 'التقريب', 'ضريبة المدفوع (تقديري)', 'دفعات غير مؤكدة'];
  const bad = [];
  for (const r of Object.values(x.vat)) if (r['العملة'] === c) for (const k of money) { const v = r[k]; if (typeof v === 'number' && Math.abs(v * 10 ** ISO[c] - Math.round(v * 10 ** ISO[c])) > 1e-6) bad.push(`${r['رقم الفاتورة']}.${k}=${v}`); }
  ok(bad.length === 0, `${c}: every money cell in the VAT sheet has at most ${ISO[c]} decimals (${bad.slice(0, 4).join(' ') || 'all clean'})`);
  // ما فيه صيغ (formula) في الخلايا: قيم فعلية
  const formulas = Object.entries(x.sheet || {}).filter(([k, v]) => !k.startsWith('!') && v && v.f).length;
  ok(formulas === 0, `${c}: VAT sheet cells are values, not formulas (${formulas})`);
  // CSV: صف الفاتورة A موجود بالعملة الصحيحة والمبلغ الصحيح
  const lines = await csvOf(e.y);
  const rowA = lines.find((l) => l.includes(`${c}-A`)) || '';
  ok(rowA.includes(c) && rowA.split(',').some((v) => eq(v, 105, c)), `${c}: CSV has invoice A with currency ${c} and amount 105 (${rowA.slice(0, 120)})`);
}
// ما فيه خلط عملات: مجاميع كل سنة بعملة وحدة
{
  const x = await xlsxOf(expect.SAR.y);
  const curs = new Set(Object.values(x.vat).map((r) => r['العملة']));
  ok(curs.size === 1 && curs.has('SAR'), `no currency mixing in the SAR year's VAT sheet (${[...curs].join(',')})`);
}
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

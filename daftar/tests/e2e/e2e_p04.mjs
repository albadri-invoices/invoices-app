// اختبارات انحدار P0.4 (نسخة 5.3.4) في متصفح بحجم جوال: السداد والتواريخ في التقارير الفعلية (الشاشة + خلايا Excel + CSV)
// يحتاج: ./start.sh شغّال. بيانات وهمية فقط، مساحة جديدة معزولة
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const XL = require('../../web/vendor/xlsx-mini-0.18.5.js');

const BASE = 'http://127.0.0.1:8090/';
const OUT = process.env.OUT || '/tmp/e2e-p04';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const J = (o) => JSON.stringify(o);

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());

async function login(email) {
  await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
}
await page.goto(BASE); await page.waitForSelector('#em');
await login('pay04@test.om');
await page.waitForSelector('#wsn');
await page.fill('#wsn', 'مساحة سداد P04');
await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('[data-svc=rentals]'); await page.click('[data-svc=receipts]'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const wsId = (await db.query("select id from workspaces where name = 'مساحة سداد P04'")).rows[0].id;
ok(!!wsId, 'fresh isolated workspace');

const ins = async (rows) => {
  for (const r of rows) {
    const k = Object.keys(r);
    await db.query(`insert into documents (workspace_id, ${k.join(', ')}) values ($1, ${k.map((_, i) => '$' + (i + 2)).join(', ')})`, [wsId, ...k.map((x) => r[x])]);
  }
};
// ---------- البيانات ----------
await ins([
  // التواريخ: فاتورة أصلها 31 ديسمبر استرجعت 2 يناير بدون تاريخ مستند
  { kind: 'invoice', doc_no: 'D-REST', party: 'مورد التواريخ', amount: 11, currency: 'OMR', orig_created_at: '2025-12-31T10:00:00Z', created_at: '2026-01-02T08:00:00Z' },
  // تاريخ المستند والشهر متعارضين: تاريخ المستند هو المرجع في كل التقارير
  { kind: 'invoice', doc_no: 'D-CONF', party: 'مورد التواريخ', amount: 13, currency: 'OMR', doc_date: '2026-01-05', bill_month: '2025-12-01' },
  // 105 / مدفوع 40 / تقريب +0.100 / مستحق 65.100
  { kind: 'invoice', doc_no: 'P-RND', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-10', net_amount: 100, vat_amount: 5, amount: 105, paid_amount: 40, rounding_amount: 0.1, balance_due: 65.1, currency: 'OMR' },
  // مدفوع 40 مع سند مستقل 20 (بدون تحديد)
  { kind: 'invoice', doc_no: 'P-IND', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-11', amount: 105, vat_amount: 5, paid_amount: 40, currency: 'OMR' },
  // سندات متعددة بدون مدفوع مكتوب
  { kind: 'invoice', doc_no: 'P-MUL', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-12', amount: 100, vat_amount: 5, currency: 'OMR' },
  // دفع زايد
  { kind: 'invoice', doc_no: 'P-OVER', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-13', amount: 50, vat_amount: 2.5, currency: 'OMR' },
  // إشعار دائن وإشعار مدين مربوطين
  { kind: 'invoice', doc_no: 'P-CRN', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-14', amount: 100, vat_amount: 5, paid_amount: 40, currency: 'OMR' },
  // سند بعملة ثانية
  { kind: 'invoice', doc_no: 'P-CUR', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-15', amount: 100, vat_amount: 5, currency: 'OMR' },
  // فاتورة 31 ديسمبر، سند بدون تاريخ: أصله 30 ديسمبر واسترجع 2 يناير؛ وسند بدون تاريخ أضيف 3 يناير
  { kind: 'invoice', doc_no: 'P-D31', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-31', amount: 100, vat_amount: 5, currency: 'OMR' },
  // تعارضات
  { kind: 'invoice', doc_no: 'C-BAL', party: 'مورد التعارض', vat_no: 'OM2', doc_date: '2025-12-16', amount: 105, vat_amount: 5, paid_amount: 40, balance_due: 5, currency: 'OMR' },
  { kind: 'invoice', doc_no: 'C-REF', party: 'مورد التعارض', vat_no: 'OM2', doc_date: '2025-12-17', amount: 105, vat_amount: 5, paid_amount: 40, prepaid_ref: 'PAY-77', currency: 'OMR' },
  { kind: 'invoice', doc_no: 'C-XREF', party: 'مورد التعارض', vat_no: 'OM2', doc_date: '2025-12-18', amount: 105, vat_amount: 5, paid_amount: 40, prepaid_ref: 'PAY-88', currency: 'OMR' },
  // المدفوع ما مكتوب، المستحق 65 مكتوب (يعني المدفوع 40)، وسند محتمل 20
  { kind: 'invoice', doc_no: 'C-INF', party: 'مورد التعارض', vat_no: 'OM2', doc_date: '2025-12-19', amount: 105, vat_amount: 5, balance_due: 65, currency: 'OMR' },
  // آخر دفعة مثبتة غير آخر سند مشكوك فيه
  { kind: 'invoice', doc_no: 'L-LAST', party: 'مورد آخر دفعة', vat_no: 'OM3', doc_date: '2025-12-20', amount: 200, vat_amount: 10, currency: 'OMR' },
  // دقة العملة: ريال سعودي بخانتين
  { kind: 'invoice', doc_no: 'S-PREC', party: 'مورد سعودي', vat_no: 'SA1', doc_date: '2025-12-21', amount: 100, vat_amount: 13.04, currency: 'SAR' },
]);
await ins([
  { kind: 'receipt', doc_no: 'P-IND-R', ref_no: 'P-IND', party: 'مورد السداد', doc_date: '2025-12-11', paid_amount: 20, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'P-MUL-R1', ref_no: 'P-MUL', party: 'مورد السداد', doc_date: '2025-12-12', paid_amount: 30, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'P-MUL-R2', ref_no: 'P-MUL', party: 'مورد السداد', doc_date: '2025-12-20', paid_amount: 50, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'P-OVER-R', ref_no: 'P-OVER', party: 'مورد السداد', doc_date: '2025-12-13', paid_amount: 70, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'P-CUR-R', ref_no: 'P-CUR', party: 'مورد السداد', doc_date: '2025-12-15', paid_amount: 100, currency: 'USD' },
  { kind: 'receipt', doc_no: 'P-D31-R1', ref_no: 'P-D31', party: 'مورد السداد', paid_amount: 60, currency: 'OMR', orig_created_at: '2025-12-30T09:00:00Z', created_at: '2026-01-02T09:00:00Z' },
  { kind: 'receipt', doc_no: 'P-D31-R2', ref_no: 'P-D31', party: 'مورد السداد', paid_amount: 15, currency: 'OMR', created_at: '2026-01-03T09:00:00Z' },
  { kind: 'receipt', doc_no: 'PAY-77', ref_no: 'C-REF', party: 'مورد التعارض', doc_date: '2025-12-17', paid_amount: 60, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'PAY-88', ref_no: 'C-XREF', party: 'مورد التعارض', doc_date: '2025-12-18', paid_amount: 25, pay_role: 'extra', currency: 'OMR' },
  { kind: 'receipt', doc_no: 'C-INF-R', ref_no: 'C-INF', party: 'مورد التعارض', doc_date: '2025-12-19', paid_amount: 20, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'L-R23', ref_no: 'L-LAST', party: 'مورد آخر دفعة', doc_date: '2025-12-23', paid_amount: 50, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'L-R30', ref_no: 'L-LAST', party: 'مورد آخر دفعة', doc_date: '2025-12-30', paid_amount: 30, currency: 'OMR' },
  { kind: 'receipt', doc_no: 'S-PREC-R', ref_no: 'S-PREC', party: 'مورد سعودي', doc_date: '2025-12-21', paid_amount: 99.996, currency: 'SAR' },
]);
// الإشعارات المربوطة بالفاتورة
const crn = (await db.query("select id from documents where workspace_id = $1 and doc_no = 'P-CRN'", [wsId])).rows[0].id;
await ins([
  { kind: 'invoice', doc_subtype: 'credit_note', doc_no: 'P-CRN-CN', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-14', amount: -10, vat_amount: -0.5, currency: 'OMR', linked_id: crn, link_manual: true },
  { kind: 'invoice', doc_subtype: 'debit_note', doc_no: 'P-CRN-DN', party: 'مورد السداد', vat_no: 'OM1', doc_date: '2025-12-14', amount: 5, vat_amount: 0.25, currency: 'OMR', linked_id: crn, link_manual: true },
]);
// سند 30 ديسمبر «قد يكون مكرر» وما راجعه أحد
{ const c = await db.connect(); await c.query("set session_replication_role = replica");
  await c.query("update documents set review_reasons = array['قد يكون مكرر: نفس المبلغ من نفس المورد'], reviewed = false where workspace_id = $1 and doc_no = 'L-R30'", [wsId]);
  await c.query("set session_replication_role = origin"); c.release(); }
const linkedN = (await db.query("select count(*)::int n from documents where workspace_id = $1 and kind = 'receipt' and linked_id is not null", [wsId])).rows[0].n;
ok(linkedN === 12, '12 same-currency receipts linked to their invoices (' + linkedN + ')');
const curR = (await db.query("select linked_id, link_issue from documents where workspace_id = $1 and doc_no = 'P-CUR-R'", [wsId])).rows[0];
ok(!curR.linked_id && /عملة/.test(curR.link_issue || ''), 'USD receipt on an OMR invoice is not linked, with a visible reason (' + J(curR) + ')');
// عقار للتقارير السنوية (الدخل والمصاريف حسب السنة)
const pid = (await db.query("insert into properties (workspace_id, name) values ($1, 'عقار التواريخ') returning id", [wsId])).rows[0].id;
await db.query("update documents set property_id = $2 where workspace_id = $1 and doc_no in ('D-REST', 'D-CONF')", [wsId, pid]);

// ---------- أدوات القراءة من التطبيق الفعلي ----------
const vatOpen = async (mode, setup, cur = 'OMR') => {
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('[data-nav=vat]'); await page.click('[data-nav=vat]'); await page.waitForSelector('#vatf');
  await page.click(`[data-vm=${mode}]`); if (setup) await setup();
  await page.selectOption('#vcur', cur).catch(() => {}); await page.waitForTimeout(350);
};
const vatMonth = (m, cur) => vatOpen('m', () => page.fill('#vmo', m).then(() => page.dispatchEvent('#vmo', 'change')), cur);
const rowsOf = () => page.$$eval('#vatt tbody tr', (trs) => Object.fromEntries(trs.map((t) => [t.dataset.no, {
  pay: t.querySelector('[data-pay]').dataset.pay, doubt: (t.querySelector('[data-doubt]') || { dataset: {} }).dataset.doubt || null,
  paid: t.children[8].textContent.trim(), left: t.children[9].textContent.trim(), warn: t.children[10].textContent.trim() }])));
const exportPage = async () => {
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('#ey');
};
const xlsxOf = async (year) => {
  await exportPage();
  const years = await page.$$eval('#ey option', (o) => o.map((x) => x.value));
  if (!years.includes(year)) return { years, sheets: null };
  await page.selectOption('#ey', year);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
  const f = `${OUT}/p04-${year}.xlsx`; await d.saveAs(f);
  const wb = XL.read(fs.readFileSync(f));
  const cells = (name, key) => {
    const sh = wb.Sheets[name]; if (!sh || !sh['!ref']) return {};
    const rng = XL.utils.decode_range(sh['!ref']); const head = {};
    for (let c = rng.s.c; c <= rng.e.c; c++) head[(sh[XL.utils.encode_cell({ r: 0, c })] || {}).v] = c;
    const out = {};
    for (let r = 1; r <= rng.e.r; r++) {
      const row = {}; for (const h of Object.keys(head)) { const c = sh[XL.utils.encode_cell({ r, c: head[h] })]; row[h] = c ? c.v : null; }
      if (row[key]) out[row[key]] = row;
    }
    return out;
  };
  return { years, names: wb.SheetNames, vat: cells('الضريبة لكل فاتورة', 'رقم الفاتورة'), all: cells(wb.SheetNames.find((n) => { const sh = wb.Sheets[n]; return sh && sh['!ref'] && Object.keys(sh).some((k) => /^[A-Z]+1$/.test(k) && sh[k].v === 'رقم المستند'); }), 'رقم المستند') };
};
const csvOf = async (year) => {
  await exportPage();
  const years = await page.$$eval('#ey option', (o) => o.map((x) => x.value));
  if (!years.includes(year)) return { years, rows: [] };
  await page.selectOption('#ey', year);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=csv]')]);
  const f = `${OUT}/p04-${year}.csv`; await d.saveAs(f);
  const rows = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(','));
  return { years, rows };
};
const payRole = async (docNo, role) => {
  const r0 = (await db.query('select r.id, i.doc_no, i.doc_date::text as d, i.currency from documents r join documents i on i.id = r.linked_id where r.workspace_id = $1 and r.doc_no = $2', [wsId, docNo])).rows[0];
  await vatMonth(r0.d.slice(0, 7), r0.currency);
  await page.click(`#vatt tr[data-no="${r0.doc_no}"]`); await page.waitForSelector(`#sheet [data-open="${r0.id}"]`);
  await page.click(`#sheet [data-open="${r0.id}"]`);
  const box = await page.waitForSelector('[data-payrolebox]', { timeout: 4000 }).then(() => true, () => false);
  if (!box) return { box: false };
  const info = await page.$eval('[data-payrolebox]', (e) => ({ before: e.dataset.payrolebox, conflict: e.dataset.payconflict || '', btns: [...e.querySelectorAll('[data-payrole]')].map((b) => b.dataset.payrole) }));
  const btn = info.btns.find((b) => b.startsWith(role));
  if (btn) { await page.click(`[data-payrole=${btn}]`); await page.waitForTimeout(500); }
  return { box: true, ...info, after: (await db.query('select pay_role from documents where id = $1', [r0.id])).rows[0].pay_role };
};

// ---------- 1) التاريخ الموحد ----------
const x25 = await xlsxOf('2025'), x26 = await xlsxOf('2026');
const dr = (x25.all || {})['D-REST'] || {};
ok(dr['تاريخ التقرير'] === '2025-12-31' && dr['التاريخ'] === '', 'orig_created_at loaded by the real loading path: restored doc without doc_date is dated 2025-12-31 in Excel (' + J({ r: dr['تاريخ التقرير'], d: dr['التاريخ'] }) + ')');
ok(x25.years.includes('2025'), 'year list built from the unified report date includes 2025 (' + x25.years + ')');
ok(!!(x25.all && x25.all['D-REST']) && !(x26.all && x26.all['D-REST']), 'Excel: the Dec 31 doc restored on Jan 2 is in 2025, not 2026 (' + J([!!(x25.all || {})['D-REST'], !!(x26.all || {})['D-REST']]) + ')');
ok(!!(x26.all && x26.all['D-CONF']) && !(x25.all && x25.all['D-CONF']), 'Excel: doc_date 2026-01-05 wins over a conflicting bill_month 2025-12 (in 2026 only)');
const dc = (x26.all || {})['D-CONF'] || {};
ok(dc['تاريخ التقرير'] === '2026-01-05' && dc['التاريخ'] === '2026-01-05' && dc['الشهر'] === '2025-12', 'Excel keeps the raw dates separately next to the report date (' + J({ r: dc['تاريخ التقرير'], d: dc['التاريخ'], m: dc['الشهر'] }) + ')');
const c25 = await csvOf('2025'), c26 = await csvOf('2026');
const csvHas = (c, no) => c.rows.some((r) => r.includes(no));
const csvDate = (c, no) => (c.rows.find((r) => r.includes(no)) || [])[0];
ok(csvHas(c25, 'D-REST') && !csvHas(c26, 'D-REST') && csvDate(c25, 'D-REST') === '2025-12-31', 'CSV 2025 has the restored doc dated 2025-12-31; CSV 2026 does not (' + csvDate(c25, 'D-REST') + ')');
ok(csvHas(c26, 'D-CONF') && !csvHas(c25, 'D-CONF') && csvDate(c26, 'D-CONF') === '2026-01-05', 'CSV uses the same report date for the conflicting doc (' + csvDate(c26, 'D-CONF') + ')');
const propExp = async (year) => {
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=props]'); await page.click(`[data-prop="${pid}"]`);
  await page.click(`[data-year="${year}"]`).catch(() => {}); await page.waitForTimeout(250);
  return page.$eval('.kpis[data-cur=OMR]', (e) => e.children[1].querySelector('.v').textContent.trim()).catch(() => null);
};
const pe = { y25: await propExp('2025'), y26: await propExp('2026') };
ok(pe.y25 === '11.000' && pe.y26 === '13.000', 'yearly income/expense totals (property screen) use the same report date: 2025 = 11 (restored), 2026 = 13 (conflicting month) (' + J(pe) + ')');
const groupOf = async (no) => {
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=docs]'); await page.fill('#q', no); await page.waitForTimeout(500);
  return page.$$eval('.month-h h3', (h) => h.map((x) => x.textContent.trim()));
};
const g1 = await groupOf('D-CONF'), g2 = await groupOf('D-REST');
ok(g1.length === 1 && /2026/.test(g1[0]) && g2.length === 1 && /2025/.test(g2[0]), 'documents list groups by the same report date (' + J([g1, g2]) + ')');

// ---------- 2) السداد ----------
await vatMonth('2025-12');
let dec = await rowsOf();
ok(dec['P-RND'] && dec['P-RND'].paid === '40.000' && dec['P-RND'].left === '65.100' && dec['P-RND'].pay === 'partial', '105 / paid 40 / rounding +0.100 / due 65.100 (' + J(dec['P-RND']) + ')');
ok(dec['P-IND'] && dec['P-IND'].paid === '40.000' && dec['P-IND'].doubt === '20.000' && dec['P-IND'].pay === 'doubt', 'independent receipt 20 not yet decided: proven 40, 20 unconfirmed (' + J(dec['P-IND']) + ')');
ok(dec['P-MUL'] && dec['P-MUL'].paid === '80.000' && dec['P-MUL'].left === '20.000' && dec['P-MUL'].pay === 'partial', 'multiple receipts 30 + 50 = 80, due 20 (' + J(dec['P-MUL']) + ')');
ok(dec['P-OVER'] && dec['P-OVER'].pay === 'over' && dec['P-OVER'].left === '-20.000', 'overpayment 70 on 50: over by 20 (' + J(dec['P-OVER']) + ')');
ok(dec['P-CUR'] && dec['P-CUR'].pay === 'unknown' && dec['P-CUR'].paid === '—', 'receipt in USD on an OMR invoice: not added to the OMR payment (' + J(dec['P-CUR']) + ')');
ok(dec['P-D31'] && dec['P-D31'].paid === '60.000' && dec['P-D31'].left === '40.000', 'Dec cut-off: undated receipt originally from Dec 30 (restored Jan 2) counts; undated receipt added Jan 3 does not (' + J(dec['P-D31']) + ')');
ok(dec['C-BAL'] && dec['C-BAL'].pay === 'conflict' && /ما يطابق/.test(dec['C-BAL'].warn), 'paid 40 + due 5 on total 105: shown as a conflict, not silently trusted (' + J(dec['C-BAL']) + ')');
ok(dec['C-REF'] && dec['C-REF'].paid === '40.000' && dec['C-REF'].doubt === '20.000' && dec['C-REF'].pay === 'conflict', 'prepaid_ref PAY-77 paid 40 vs receipt PAY-77 of 60: the 20 difference is not hidden (' + J(dec['C-REF']) + ')');
ok(dec['C-XREF'] && dec['C-XREF'].paid === '40.000' && dec['C-XREF'].pay === 'conflict' && /أكّد/.test(dec['C-XREF'].warn), '«extra» chosen although the number = prepaid ref: conflict, not added until confirmed (' + J(dec['C-XREF']) + ')');
ok(dec['C-INF'] && dec['C-INF'].paid === '40.000' && dec['C-INF'].doubt === '20.000' && dec['C-INF'].left === '65.000', 'paid not written, due 65 written: inferred paid 40, receipt 20 unconfirmed (' + J(dec['C-INF']) + ')');
await vatMonth('2025-12', 'SAR'); const sar = await rowsOf();
ok(sar['S-PREC'] && sar['S-PREC'].pay === 'paid', 'currency precision: SAR 100.00 paid by 99.996 is paid (2 decimals) (' + J(sar['S-PREC']) + ')');
await vatMonth('2026-01');
const jan = await rowsOf();
ok(!jan['P-D31'], 'January period does not list the December invoice again');
await vatOpen('c', async () => { await page.fill('#vfr', '2025-12-01'); await page.dispatchEvent('#vfr', 'change'); await page.fill('#vto', '2026-01-31'); await page.dispatchEvent('#vto', 'change'); });
const cj = (await rowsOf())['P-D31'];
ok(cj && cj.paid === '75.000' && cj.left === '25.000', 'period ending Jan 31: both undated receipts count (60 + 15) (' + J(cj) + ')');

// المستخدم يقرر من شاشة السند
const r1 = await payRole('C-INF-R', 'extra');
ok(r1.box && r1.before === '' && r1.after === 'extra', 'paid_amount = null, due 65: the receipt screen still asks «same or independent?» (' + J(r1) + ')');
const r2 = await payRole('P-IND-R', 'extra');
ok(r2.box && r2.after === 'extra', 'user marks the 20 receipt independent');
const r3 = await payRole('PAY-88', 'extra');
ok(r3.box && r3.conflict === 'role_ref' && r3.btns.includes('extra_ref') && r3.after === 'extra_ref', 'matching reference + «extra»: conflict shown, the decision needs explicit confirmation and is recorded as extra_ref (' + J(r3) + ')');
const r4 = await payRole('PAY-77', 'prepaid');
ok(r4.box && r4.conflict === 'same_more', 'receipt PAY-77 (60) marked as the prepaid 40: screen says the difference is unconfirmed (' + J(r4) + ')');
await vatMonth('2025-12');
dec = await rowsOf();
ok(dec['C-INF'] && dec['C-INF'].paid === '60.000' && dec['C-INF'].left === '45.000' && dec['C-INF'].pay === 'partial', 'after confirming independent: 40 + 20 = 60 paid, 45 due (' + J(dec['C-INF']) + ')');
ok(dec['P-IND'] && dec['P-IND'].paid === '60.000' && dec['P-IND'].left === '45.000', 'independent receipt 20: 60 / 45 (' + J(dec['P-IND']) + ')');
ok(dec['C-XREF'] && dec['C-XREF'].paid === '65.000' && dec['C-XREF'].pay === 'partial', 'after the explicit decision: 40 + 25 = 65 (' + J(dec['C-XREF']) + ')');

// خلايا Excel الفعلية: صافي الالتزام بعد الإشعارات، وآخر دفعة مثبتة غير آخر سند مشكوك فيه
const xe = await xlsxOf('2025');
const v = xe.vat || {};
ok(v['P-CRN'] && v['P-CRN']['المتبقي'] === 60 && v['P-CRN']['إشعارات دائنة مربوطة'] === 10 && v['P-CRN']['إشعارات مدينة مربوطة'] === 5 && v['P-CRN']['صافي الالتزام'] === 55,
  'invoice balance 60 vs net obligation 60 − credit 10 + debit 5 = 55, each in its own cell (' + J(v['P-CRN'] && { l: v['P-CRN']['المتبقي'], c: v['P-CRN']['إشعارات دائنة مربوطة'], d: v['P-CRN']['إشعارات مدينة مربوطة'], n: v['P-CRN']['صافي الالتزام'] }) + ')');
ok(v['L-LAST'] && v['L-LAST']['آخر دفعة مثبتة'] === '2025-12-23' && v['L-LAST']['آخر سند غير مؤكد'] === '2025-12-30' && v['L-LAST']['المدفوع المثبت'] === 50 && v['L-LAST']['دفعات غير مؤكدة'] === 30,
  'last confirmed payment Dec 23 separate from last doubtful receipt Dec 30 (' + J(v['L-LAST'] && { p: v['L-LAST']['آخر دفعة مثبتة'], d: v['L-LAST']['آخر سند غير مؤكد'] }) + ')');
ok(v['P-RND'] && v['P-RND']['المدفوع المثبت'] === 40 && v['P-RND']['المتبقي'] === 65.1 && v['P-RND']['التقريب'] === 0.1, 'Excel cells 40 / 65.1 / rounding 0.1');
ok(v['C-BAL'] && /ما يطابق/.test(v['C-BAL']['ملاحظات'] || '') && v['C-BAL']['حالة السداد'] === 'أرقام السداد متعارضة', 'Excel shows the paid/due conflict (' + J(v['C-BAL'] && v['C-BAL']['حالة السداد']) + ')');
ok(v['C-REF'] && v['C-REF']['دفعات غير مؤكدة'] === 20, 'Excel: PAY-77 difference 20 stays visible as unconfirmed');
ok(v['C-INF'] && v['C-INF']['المدفوع المثبت'] === 60 && v['C-INF']['المتبقي'] === 45, 'Excel: inferred paid + confirmed receipt = 60 / 45');

// ---------- 3) الفاتورة الإلكترونية UBL ----------
{
  const NS = 'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';
  const sup = (n) => `<cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>300099990000003</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${n}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>`;
  const doc = (root, inner) => `<?xml version="1.0"?><${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" ${NS}>${inner}</${root}>`;
  const head = (id, d = '2026-09-01', extra = '') => `<cbc:ID>${id}</cbc:ID><cbc:IssueDate>${d}</cbc:IssueDate>${extra}<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>${sup('مورد P04')}`;
  const tax = (v, c = 'SAR', subs = '') => `<cac:TaxTotal><cbc:TaxAmount${c ? ` currencyID="${c}"` : ''}>${v}</cbc:TaxAmount>${subs}</cac:TaxTotal>`;
  const sub = (v) => `<cac:TaxSubtotal><cbc:TaxAmount currencyID="SAR">${v}</cbc:TaxAmount></cac:TaxSubtotal>`;
  const mt = (tag, o = {}) => { const c = o.c === undefined ? ' currencyID="SAR"' : o.c ? ` currencyID="${o.c}"` : '';
    return `<cac:${tag}><cbc:TaxExclusiveAmount${c}>${o.net ?? '100.00'}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount${c}>${o.inc ?? '105.00'}</cbc:TaxInclusiveAmount>${o.pre ? `<cbc:PrepaidAmount${c}>${o.pre}</cbc:PrepaidAmount>` : ''}<cbc:PayableAmount${c}>${o.pay ?? '105.00'}</cbc:PayableAmount></cac:${tag}>`; };
  const pp = (id, v) => `<cac:PrepaidPayment><cbc:ID>${id}</cbc:ID><cbc:PaidAmount currencyID="SAR">${v}</cbc:PaidAmount></cac:PrepaidPayment>`;
  const ref = (n) => `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${n}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`;
  const files = [
    ['U-DNLEG', doc('DebitNote', head('U-DNLEG') + ref('X-1') + tax('1.50') + mt('LegalMonetaryTotal', { net: '10.00', inc: '11.50', pay: '11.50' }))],
    ['U-BOTH', doc('Invoice', head('U-BOTH') + tax('5.00') + mt('LegalMonetaryTotal') + mt('RequestedMonetaryTotal', { net: '90.00', inc: '94.50', pay: '94.50' }))],
    ['U-NOCID', doc('Invoice', head('U-NOCID') + tax('5.00', '') + mt('LegalMonetaryTotal', { c: '' }))],
    ['U-2TAX', doc('Invoice', head('U-2TAX') + tax('5.00', 'SAR', sub('3.00') + sub('1.00')) + tax('3.00') + mt('LegalMonetaryTotal'))],
    ['U-2PP', doc('Invoice', head('U-2PP') + pp('PAY-A', '20.00') + pp('PAY-B', '20.00') + tax('5.00') + mt('LegalMonetaryTotal', { pre: '40.00', pay: '65.00' }))],
    ['U-PPSUM', doc('Invoice', head('U-PPSUM') + pp('PAY-C', '20.00') + tax('5.00') + mt('LegalMonetaryTotal', { pre: '50.00', pay: '55.00' }))],
    ['U-2REF', doc('Invoice', head('U-2REF') + ref('ORD-1') + ref('ORD-2') + tax('5.00') + mt('LegalMonetaryTotal'))],
    ['U-DATEJUNK', doc('Invoice', head('U-DATEJUNK', '2026-01-05xyz', '<cbc:DueDate>2026-02-01junk</cbc:DueDate>') + tax('5.00') + mt('LegalMonetaryTotal'))],
    ['U-DATETZ', doc('Invoice', head('U-DATETZ', '2026-01-05+03:00') + tax('5.00') + mt('LegalMonetaryTotal'))],
    ['U-PREC', doc('Invoice', head('U-PREC') + tax('5.005') + mt('LegalMonetaryTotal', { inc: '105.005', pay: '105.005' }))],
    ['U-HUGE', doc('Invoice', head('U-HUGE') + tax('5.00') + mt('LegalMonetaryTotal', { net: '123456789012.00', inc: '123456789017.00', pay: '123456789017.00' }))],
  ];
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('.nav .fab'); await page.waitForSelector('.drop input[type=file]', { state: 'attached' });
  await page.setInputFiles('.drop input[type=file]', files.map(([n, b]) => ({ name: n + '.xml', mimeType: 'text/xml', buffer: Buffer.from(b, 'utf8') })));
  await page.waitForFunction(() => !document.querySelector('.q-item.work, .q-item.wait'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(800);
  const u = Object.fromEntries((await db.query(`select doc_no, amount, net_amount, vat_amount, paid_amount, prepaid_ref, doc_date::text, due_date::text, review_reasons, extracted from documents where workspace_id = $1 and doc_no like 'U-%'`, [wsId])).rows.map((r) => [r.doc_no, r]));
  const has = (k, t) => !!(u[k] && (u[k].review_reasons || []).some((x) => x.includes(t)));
  const rr = (k) => J(u[k] ? u[k].review_reasons : 'not saved');
  ok(u['U-DNLEG'] && u['U-DNLEG'].amount === '11.500' && has('U-DNLEG', 'RequestedMonetaryTotal'), 'DebitNote without RequestedMonetaryTotal: warns that the expected totals block is missing (' + rr('U-DNLEG') + ')');
  ok(u['U-BOTH'] && u['U-BOTH'].amount === '105.000' && has('U-BOTH', 'متعارض'), 'Invoice with both totals blocks that disagree: uses LegalMonetaryTotal and warns (' + rr('U-BOTH') + ')');
  ok(u['U-NOCID'] && has('U-NOCID', 'currencyID'), 'amounts without currencyID: warned, not silently accepted (' + rr('U-NOCID') + ')');
  ok(u['U-2TAX'] && has('U-2TAX', 'أكثر من مجموع ضريبة') && has('U-2TAX', 'تفاصيل الضريبة'), 'two TaxTotal in the same currency and subtotals not matching: warned (' + rr('U-2TAX') + ')');
  ok(u['U-2PP'] && u['U-2PP'].prepaid_ref == null && J((u['U-2PP'].extracted || {}).prepaid_refs) === J(['PAY-A', 'PAY-B']) && has('U-2PP', 'أكثر من دفعة مقدمة'),
    'two PrepaidPayment: none chosen silently, both kept in the stored data (' + J(u['U-2PP'] && [u['U-2PP'].prepaid_ref, (u['U-2PP'].extracted || {}).prepaid_refs]) + ')');
  ok(u['U-PPSUM'] && has('U-PPSUM', 'مجموع الدفعات المقدمة'), 'PrepaidPayment total 20 vs PrepaidAmount 50: warned (' + rr('U-PPSUM') + ')');
  ok(u['U-2REF'] && J((u['U-2REF'].extracted || {}).billing_refs) === J(['ORD-1', 'ORD-2']), 'all BillingReference IDs kept structured, none lost (' + J(u['U-2REF'] && (u['U-2REF'].extracted || {}).billing_refs) + ')');
  ok(u['U-DATEJUNK'] && u['U-DATEJUNK'].doc_date == null && u['U-DATEJUNK'].due_date == null && has('U-DATEJUNK', 'التاريخ غير مقروء'), 'date validated in full before cutting: "2026-01-05xyz" is not read as 2026-01-05 (' + J(u['U-DATEJUNK'] && [u['U-DATEJUNK'].doc_date, u['U-DATEJUNK'].due_date]) + ')');
  ok(u['U-DATETZ'] && u['U-DATETZ'].doc_date === '2026-01-05' && !has('U-DATETZ', 'التاريخ غير مقروء'), 'xsd:date with a time zone is accepted (' + J(u['U-DATETZ'] && u['U-DATETZ'].doc_date) + ')');
  ok(u['U-PREC'] && has('U-PREC', 'خانات'), 'SAR amount with 3 decimals: currency precision warning (' + rr('U-PREC') + ')');
  ok(u['U-HUGE'] && u['U-HUGE'].amount == null && has('U-HUGE', 'أكبر من الحد'), 'amount beyond numeric(14,3): not stored, review, and the file is still saved (' + rr('U-HUGE') + ')');
}

ok(errors.length === 0, 'no page errors (' + errors.slice(0, 3).join(' | ') + ')');
console.log(`\nP04_E2E: ${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

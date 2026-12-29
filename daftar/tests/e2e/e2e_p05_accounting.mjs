// اختبار انحدار P0.5 (نسخة 5.3.5): المصروف ما ينحسب مرتين. فاتورة 105 + سند دفع مربوط 40 = مصروف 105 (مو 145)
// نقرا الخلايا الفعلية من Excel وCSV والشاشات، ونقارنها مع مرجع SQL مستقل ومع نتيجة أداة المساعد كما حسبها الخادم.
// كل حالة في سنة لحالها عشان المجاميع ما تختلط. يحتاج: ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const XL = require('../../web/vendor/xlsx-mini-0.18.5.js');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p05-accounting';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0; const results = [];
const ok = (c, msg, data) => { results.push({ ok: !!c, msg, data }); if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r3 = (v) => v == null ? null : Math.round(+v * 1000) / 1000;
const ai = (arr) => fetch(UP + '/_test/ai', { method: 'POST', body: JSON.stringify(arr) });
const otp = async (email) => { await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email }) }); await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) }); return (await db.query('select id from auth.users where email = $1', [email])).rows[0].id; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const login = async (email) => { await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456'); };
const logout = async () => { await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=logout]'); await page.click('[data-act=logout]'); await page.waitForSelector('#em', { timeout: 15000 }); };

await page.goto(BASE);
await login('own5a@test.om');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'مساحة محاسبة P05'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const WS = (await db.query("select id from workspaces where name = 'مساحة محاسبة P05'")).rows[0].id;
const PROP = (await db.query("insert into properties (workspace_id, name) values ($1, 'عمارة المحاسبة') returning id", [WS])).rows[0].id;
await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);

// ---------- البيانات ----------
const ins = async (o) => {
  const cols = Object.keys(o); const vals = Object.values(o).map((v) => (Array.isArray(v) ? v : v));
  const q = `insert into documents (workspace_id, ${cols.join(',')}) values ($1, ${cols.map((_, i) => '$' + (i + 2)).join(',')}) returning id`;
  return (await db.query(q, [WS, ...vals])).rows[0].id;
};
const INV = (y, no, o = {}) => ins({ kind: 'invoice', direction: 'out', doc_no: no, party: 'مورد ' + no, description: 'فاتورة ' + no, amount: 105, currency: 'OMR', doc_date: `${y}-03-10`, currency_confirmed: true, ...o });
// السند «يُحسب كمصروف» (المستخدم غيّر الاتجاه بيده، أو بيانات قديمة) ومربوط بفاتورته يدوياً: هذي الحالة اللي تطلع 145
const REC = (y, no, inv, amt, o = {}) => ins({ kind: 'receipt', direction: 'out', direction_manual: true, doc_no: no, party: 'مورد', description: 'سند ' + no, paid_amount: amt, currency: 'OMR', doc_date: `${y}-03-20`, linked_id: inv, link_manual: true, currency_confirmed: true, ...o });
const TY = '2026', TM = '2026-12';
// A) 105 + سند 40 (في الشهر الحالي، مع عقار)
const A = await INV(TY, 'A-105', { doc_date: TM + '-05', property_id: PROP }); await REC(TY, 'A-R40', null, 40, { doc_date: TM + '-06', property_id: PROP, link_manual: false, ref_no: 'A-105' }); // ينربط من رقم الفاتورة (المشغل)
// B) + تقريب 0.100
const B = await INV('2012', 'B-105', { rounding_amount: 0.1 }); await REC('2012', 'B-R40', B, 40);
// C) + سند مستقل 20
const C = await INV('2013', 'C-105', { rounding_amount: 0.1 }); await REC('2013', 'C-R40', C, 40); await REC('2013', 'C-R20', C, 20, { pay_role: 'extra' });
// D) سند بنفس مرجع الدفعة المقدمة 40 والمدفوع مكتوب 40
const D = await INV('2014', 'D-105', { paid_amount: 40, prepaid_ref: 'PP-D' }); await REC('2014', 'PP-D', D, 40);
// E) سند بنفس المرجع 60 والمدفوع مكتوب 40
const E = await INV('2015', 'E-105', { paid_amount: 40, prepaid_ref: 'PP-E' }); await REC('2015', 'PP-E', E, 60);
// F) إشعار دائن 10 / G) إشعار مدين 10
const F = await INV('2016', 'F-105'); await INV('2016', 'F-CN10', { amount: 10, doc_subtype: 'credit_note', ref_no: 'F-105', party: 'مورد F-105' });
const G = await INV('2017', 'G-105'); await INV('2017', 'G-DN10', { amount: 10, doc_subtype: 'debit_note', ref_no: 'G-105', party: 'مورد G-105' });
// H) دفع أكثر  I) أصفار  J) سندات متعددة
const H = await INV('2018', 'H-105'); await REC('2018', 'H-R120', H, 120);
const I = await INV('2019', 'I-0', { amount: 0 }); await REC('2019', 'I-R0', I, 0);
const J = await INV('2020', 'J-105'); await REC('2020', 'J-R30a', J, 30); await REC('2020', 'J-R30b', J, 30); await REC('2020', 'J-R45', J, 45);
// K) فاتورة دخل (اتجاه متغيّر يدوياً) + سند مربوط
const K = await INV('2021', 'K-105', { direction: 'in', direction_manual: true }); await REC('2021', 'K-R40', K, 40, { direction: 'in' });
// L) عملات مختلطة: سند بالدولار على فاتورة بالريال
const L = await INV('2022', 'L-105'); const LR = await REC('2022', 'L-R40USD', L, 40, { currency: 'USD' });
// M) سند بدون تاريخ مربوط بفاتورة 2023 (تاريخه يرجع لتاريخ الإنشاء = 2026)
const M = await INV('2023', 'M-105'); await REC('2023', 'M-R40', M, 40, { doc_date: null });
// N) بدون مدفوع ولا سندات  O) مدفوع مستنتج من المستحق المكتوب
await INV('2024', 'N-105');
await INV('2025', 'O-105', { balance_due: 65 });
// P) سند إيجار مربوط بعقد مالك
const P = await ins({ kind: 'lease', lease_role: 'landlord', contract_no: 'P-LEASE', tenant: 'مستأجر P', amount: 300, currency: 'OMR', start_date: '2010-01-01', end_date: '2010-12-31', currency_confirmed: true });
await ins({ kind: 'receipt', direction: 'in', direction_manual: true, doc_no: 'P-RENT', tenant: 'مستأجر P', paid_amount: 300, currency: 'OMR', doc_date: '2010-02-01', linked_id: P, link_manual: true, currency_confirmed: true });
// R) سند مشكوك إنه مكرر (قبل وبعد المراجعة)
const Rv = await INV('2008', 'R-105'); const RR = await REC('2008', 'R-R40', Rv, 40, { review_reasons: ['قد يكون مكرر: نفس المبلغ والجهة'], reviewed: false });
// Q) سند مربوط بمستند مخفي عن موظف (الفاتورة كهرباء، والموظف يشوف الفواتير العامة والسندات بس)
const Qe = await ins({ kind: 'electricity', direction: 'out', account_no: 'Q-EL', party: 'كهرباء Q', amount: 105, currency: 'OMR', bill_month: '2009-03-01', currency_confirmed: true });
const QR = await REC('2009', 'Q-R40', Qe, 40);

// ما غيّرته المشغلات (الربط) نسجله كما هو
const links = (await db.query("select doc_no, direction, linked_id is not null as linked, link_issue, review_reasons, reviewed from documents where workspace_id = $1 and kind = 'receipt' order by doc_no", [WS])).rows;
fs.writeFileSync(`${OUT}/links.json`, JSON.stringify(links, null, 1));

// ---------- المرجع المستقل (SQL) ----------
const sqlRef = async () => (await db.query(`
  with d as (select x.*, coalesce(x.doc_date, x.bill_month, x.start_date, x.orig_created_at::date, x.created_at::date) as rd,
    (x.kind = 'receipt' and x.linked_id is not null and coalesce((select l.kind from documents l where l.id = x.linked_id), 'hidden') <> 'lease') as is_pay
    from documents x where x.workspace_id = $1 and x.currency_confirmed is not false and x.direction in ('in','out'))
  select extract(year from rd)::int y, currency c, direction dir,
    round(sum(case when kind = 'receipt' then paid_amount when kind = 'invoice' and doc_subtype = 'credit_note' then -abs(amount) else amount end)::numeric, 3)::float v
  from d where not is_pay group by 1, 2, 3 order by 1, 2, 3`, [WS])).rows;

// ---------- القراءة من التطبيق ----------
const exportPage = async () => {
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('#ey');
};
const sheetRows = (wb, pred) => {
  const name = wb.SheetNames.find((n) => { const sh = wb.Sheets[n]; return sh && sh['!ref'] && pred(XL.utils.sheet_to_json(sh, { header: 1 })[0] || []); });
  return name ? XL.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : [];
};
const xlsxOf = async (year, tag = '') => {
  await exportPage(); await page.selectOption('#ey', year);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
  const f = `${OUT}/acc-${year}${tag}.xlsx`; await d.saveAs(f);
  const wb = XL.read(fs.readFileSync(f));
  const mon = sheetRows(wb, (h) => h.includes('المصاريف') && h.includes('الشهر'));
  const exp = {}, inc = {};
  for (const r of mon) { exp[r['العملة']] = r3((exp[r['العملة']] || 0) + (r['المصاريف'] || 0)); inc[r['العملة']] = r3((inc[r['العملة']] || 0) + (r['الدخل'] || 0)); }
  const vat = Object.fromEntries(sheetRows(wb, (h) => h.includes('رقم الفاتورة') && h.includes('المدفوع المثبت')).map((r) => [r['رقم الفاتورة'], r]));
  const all = Object.fromEntries(sheetRows(wb, (h) => h.includes('رقم المستند') && h.includes('يُحسب كـ')).map((r) => [r['رقم المستند'] || r['رقم العقد'], r]));
  return { exp, inc, vat, all };
};
const csvOf = async (year, tag = '') => {
  await exportPage(); await page.selectOption('#ey', year);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=csv]')]);
  const f = `${OUT}/acc-${year}${tag}.csv`; await d.saveAs(f);
  const lines = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const exp = {}, inc = {};
  for (const c of lines) { if (c.length < 10) continue; const m = c[1] === 'Income' ? inc : exp; m[c[9]] = r3((m[c[9]] || 0) + +c[6]); }
  return { exp, inc, n: lines.length, refs: lines.map((c) => c[4]) };
};
// المساعد: أداة البحث تنفذ على الخادم فعلياً، ونقرا نتيجتها من الطلب الثاني للذكاء
const askTotals = async (y, dir = 'out') => {
  await ai([{ raw: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu' + y, name: 'query_documents', input: { direction: dir, date_from: `${y}-01-01`, date_to: `${y}-12-31` } }] } },
            { raw: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'تم' }] } }]);
  // حد القراءات الشهري وحد الطلبات بالدقيقة (حماية حقيقية، مجرّبة في اختبارات ثانية) ما يوقفون اختبار الأرقام
  await db.query('delete from usage_monthly where workspace_id = $1', [WS]); await db.query('delete from rate_hits');
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('[data-nav=ask]').catch(() => page.click('.askcard')); await page.waitForSelector('#askq');
  await page.fill('#askq', 'كم المصاريف ' + y); await page.click('#askf button[type=submit]');
  await page.waitForFunction(() => { const m = [...document.querySelectorAll('.msg.bot')].pop(); return m && !m.querySelector('.typing'); }, null, { timeout: 20000 }).catch(() => {});
  const reqs = await (await fetch(UP + '/_test/aireqs')).json();
  for (const rq of reqs.reverse()) for (const m of (rq.messages || []).slice().reverse()) for (const c of (Array.isArray(m.content) ? m.content : [])) {
    if (c.type === 'tool_result' && c.tool_use_id === 'tu' + y) { const t = Array.isArray(c.content) ? c.content.map((x) => x.text).join('') : c.content; try { return JSON.parse(t).totals || {}; } catch { return { raw: String(t).slice(0, 200) }; } }
  }
  const bot = await page.$$eval('.msg.bot', (m) => m.map((x) => x.textContent).slice(-1)[0] || '').catch(() => '');
  const st = await (await fetch(UP + '/_test/state')).json();
  console.log(`   (assistant ${y}: no tool result; last answer: ${String(bot).slice(0, 120)}; ai queue left ${st.aiQueue})`);
  return null;
};

const ref = await sqlRef();
const refOf = (y, c = 'OMR', dir = 'out') => (ref.find((r) => r.y === +y && r.c === c && r.dir === dir) || {}).v ?? 0;
fs.writeFileSync(`${OUT}/sql-reference.json`, JSON.stringify(ref, null, 1));

const CASES = [
  { y: TY, key: 'A-105', label: 'A 105 + linked receipt 40', exp: 105, paid: 40, left: 65 },
  { y: '2012', key: 'B-105', label: 'B + rounding 0.100', exp: 105, paid: 40, left: 65.1 },
  { y: '2013', key: 'C-105', label: 'C + standalone receipt 20', exp: 105, paid: 60, left: 45.1 },
  { y: '2014', key: 'D-105', label: 'D receipt with the prepaid ref (40)', exp: 105, paid: 40, left: 65 },
  { y: '2015', key: 'E-105', label: 'E same-ref receipt 60 vs written 40', exp: 105, paid: 40, left: 65, doubt: 20 },
  { y: '2016', key: 'F-105', label: 'F credit note 10', exp: 95 },
  { y: '2017', key: 'G-105', label: 'G debit note 10', exp: 115 },
  { y: '2018', key: 'H-105', label: 'H overpayment 120', exp: 105, paid: 120, left: -15 },
  { y: '2019', key: 'I-0', label: 'I zero amounts', exp: 0 },
  { y: '2020', key: 'J-105', label: 'J three receipts 30+30+45', exp: 105, paid: 105, left: 0 },
  { y: '2021', key: 'K-105', label: 'K income invoice + linked receipt (direction in)', exp: 0, inc: 105 },
  { y: '2022', key: 'L-105', label: 'L USD receipt on an OMR invoice', exp: 105 },
  { y: '2023', key: 'M-105', label: 'M undated linked receipt', exp: 105 },
  { y: '2024', key: 'N-105', label: 'N no paid amount, no receipt', exp: 105 },
  { y: '2025', key: 'O-105', label: 'O paid inferred from written balance 65', exp: 105, paid: 40, left: 65 },
  { y: '2010', key: null, label: 'P rent receipt linked to an owner lease', exp: 0, inc: 300 },
  { y: '2008', key: 'R-105', label: 'R suspected duplicate receipt, before review', exp: 105, paid: 0, left: 105, doubt: 40 },
];
const report = [];
for (const k of CASES) {
  const x = await xlsxOf(k.y), cs = await csvOf(k.y), as = await askTotals(k.y), asIn = k.inc != null ? await askTotals(k.y, 'in') : null;
  const sq = refOf(k.y), sqIn = refOf(k.y, 'OMR', 'in');
  const v = k.key ? x.vat[k.key] : null;
  const row = { case: k.label, year: k.y, expected: { expense: k.exp, income: k.inc ?? null, paid: k.paid ?? null, left: k.left ?? null, doubt: k.doubt ?? null },
    sql: { expense: sq, income: sqIn }, excel: { expense: x.exp.OMR ?? 0, income: x.inc.OMR ?? 0, paid: v ? v['المدفوع المثبت'] : null, left: v ? v['المتبقي'] : null, doubt: v ? v['دفعات غير مؤكدة'] : null, net: v ? v['صافي الالتزام'] : null },
    csv: { expense: cs.exp.OMR ?? 0, income: cs.inc.OMR ?? 0, rows: cs.n }, ask: { expense: as ? (as.OMR ?? 0) : null, income: asIn ? (asIn.OMR ?? 0) : null } };
  report.push(row);
  const same = [row.sql.expense, row.excel.expense, row.csv.expense, row.ask.expense].every((z) => r3(z) === r3(k.exp));
  ok(same, `${k.label}: expense ${k.exp} everywhere (SQL ${row.sql.expense} / Excel ${row.excel.expense} / CSV ${row.csv.expense} / assistant ${row.ask.expense})`, row);
  if (k.inc != null) ok([row.sql.income, row.excel.income, row.csv.income, row.ask.income].every((z) => r3(z) === r3(k.inc)), `${k.label}: income ${k.inc} everywhere (SQL ${row.sql.income} / Excel ${row.excel.income} / CSV ${row.csv.income} / assistant ${row.ask.income})`);
  if (k.paid != null) ok(r3(row.excel.paid) === r3(k.paid) && r3(row.excel.left) === r3(k.left) && (k.doubt == null || r3(row.excel.doubt) === r3(k.doubt)),
    `${k.label}: paid ${k.paid}, balance ${k.left}${k.doubt != null ? ', unconfirmed ' + k.doubt : ''} (Excel: ${row.excel.paid} / ${row.excel.left} / ${row.excel.doubt})`);
}
// العملة الثانية في L: سند الدولار غير مربوط (المشغل رفض الربط) فينحسب لحاله بالدولار، ما ينجمع مع الريال
{
  const lr = links.find((l) => l.doc_no === 'L-R40USD'); const x = await xlsxOf('2022', '-usd'), cs = await csvOf('2022', '-usd');
  ok(lr && (x.exp.USD ?? 0) === (lr.linked ? 0 : 40) && (cs.exp.USD ?? 0) === (lr.linked ? 0 : 40) && x.exp.OMR === 105,
    `L currencies stay separate: OMR 105, USD ${x.exp.USD ?? 0} (receipt linked: ${lr && lr.linked}, reason: ${lr && lr.link_issue})`);
}
// M: السند بدون تاريخ تاريخه يرجع لسنة الإنشاء (2026)، وما يزيد مصروف 2026 (A = 105 بالضبط)
ok(report[0].excel.expense === 105 && report[0].csv.expense === 105 && report[0].ask.expense === 105, 'M the undated payment does not add to the year it falls back to (2026 stays 105)');
// شاشة الرئيسية (هالشهر) وملف العقار
await page.goto(BASE); await page.waitForSelector('.hero');
const hero = await page.textContent('.hero');
ok(hero.includes('105.000') && !hero.includes('145.000'), 'home: this month\'s expenses show 105.000, not 145.000');
await page.click('[data-nav=props]'); await page.waitForSelector('[data-prop]'); await page.click(`[data-prop="${PROP}"]`).catch(() => page.click('[data-prop]'));
await page.waitForSelector('.kpis'); const kp = await page.textContent('.kpis');
ok(kp.includes('105.000') && !kp.includes('145.000'), 'property file: expenses 105.000, not 145.000 (' + kp.replace(/\s+/g, ' ').slice(0, 120) + ')');
await page.screenshot({ path: `${OUT}/accounting-property.png` });
// R بعد المراجعة: السند يصير مؤكد ويدخل المدفوع، والمصروف يبقى 105
await db.query("update documents set reviewed = true where id = $1", [RR]);
{
  const x = await xlsxOf('2008', '-reviewed'), cs = await csvOf('2008', '-reviewed'), as = await askTotals('2008'); const v = x.vat['R-105'] || {};
  ok(x.exp.OMR === 105 && cs.exp.OMR === 105 && as && as.OMR === 105 && v['المدفوع المثبت'] === 40 && v['المتبقي'] === 65, `R after review: expense still 105, paid 40, balance 65 (Excel ${x.exp.OMR} / CSV ${cs.exp.OMR} / assistant ${as && as.OMR} / paid ${v['المدفوع المثبت']} / left ${v['المتبقي']})`);
}
// Excel: السند المربوط يطلع في قائمة المستندات وموضح إنه ما دخل المجموع
{ const x = await xlsxOf(TY, '-list'); const r = x.all['A-R40'] || {};
  ok(!!x.all['A-R40'] && /دفعة/.test(String(r['يدخل المجاميع'] || '')), `Excel documents sheet lists the linked receipt and marks it "not in totals: payment" (${r['يدخل المجاميع']})`); }
// Q: موظف ما يشوف فاتورة الكهرباء، يشوف السند: السند دفعة لمستند مخفي، ما ينحسب عنده ولا عند المساعد
await logout();
const staff = await otp('stf5a@test.om');
await db.query(`insert into members (workspace_id, user_id, role, email, perms) values ($1, $2, 'editor', 'stf5a@test.om', '{"services":["invoices","receipts"],"upload":false,"edit":false}')`, [WS, staff]);
await page.goto(BASE); await login('stf5a@test.om'); await page.waitForSelector('.hero');
{
  const seen = await db.query(`select (select count(*) from documents where id = $1)::int el, (select count(*) from documents where id = $2)::int rc from (select set_config('request.jwt.claims', json_build_object('sub', $3::text, 'role', 'authenticated')::text, true)) s`, [Qe, QR, staff]).catch(() => null);
  const x = await xlsxOf('2009', '-staff'), cs = await csvOf('2009', '-staff'), as = await askTotals('2009');
  const listed = !!x.all['Q-R40'];
  ok((x.exp.OMR ?? 0) === 0 && (cs.exp.OMR ?? 0) === 0 && as && (as.OMR ?? 0) === 0, `Q receipt linked to a document hidden from this staff member: not counted as an expense anywhere (Excel ${x.exp.OMR ?? 0} / CSV ${cs.exp.OMR ?? 0} / assistant ${as && (as.OMR ?? 0)}; receipt listed: ${listed})`);
}
ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));
fs.writeFileSync(`${OUT}/accounting-consistency.json`, JSON.stringify({ cases: report, sql_reference: ref, links, results }, null, 1));
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

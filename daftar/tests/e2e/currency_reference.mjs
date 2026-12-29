// P0.5: مرجع مستقل للعملات: عدد الخانات (ISO 4217) والتنسيق والجمع لكل عملة لحالها في قاعدة البيانات
import fs from 'node:fs';
import pg from 'pg';
const src = fs.readFileSync(new URL('../../web/app.js', import.meta.url), 'utf8');
const line = (re) => src.split('\n').find((l) => re.test(l));
const DEC = new Function(line(/^const DEC = /) + '\nreturn DEC;')();
const fmtN = new Function('DEC', 'DEF_CUR', line(/^const fmtN = /) + '\n' + src.split('\n')[src.split('\n').findIndex((l) => /^const fmtN = /.test(l)) + 1] + '\nreturn fmtN;')(DEC, 'OMR');
// المرجع: جدول ISO 4217 (خانات العملة الصغرى) مكتوب هنا يدوياً، مو منقول من التطبيق
const ISO = { OMR: 3, BHD: 3, KWD: 3, SAR: 2, AED: 2, USD: 2, EUR: 2, JPY: 0 };
let pass = 0, fail = 0; const rows = [];
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
for (const [c, d] of Object.entries(ISO)) {
  ok(DEC(c) === d, `${c}: ${d} خانات (التطبيق ${DEC(c)})`);
  const shown = fmtN(1234.5678, c);
  const expect = (Math.round(1234.5678 * 10 ** d) / 10 ** d).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  ok(shown === expect, `${c}: 1234.5678 يطلع ${shown}`);
  rows.push({ currency: c, iso_minor_units: d, app_decimals: DEC(c), format_1234_5678: shown });
}
// قاعدة البيانات: فواتير بثمان عملات، والمجموع لكل عملة لحاله (ولا عملة تنجمع مع ثانية)
const db = new pg.Client({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
await db.connect();
await db.query('begin');
await db.query("insert into auth.users (id, email, aud, role) values ('99999999-9999-9999-9999-999999999992','cur5@test.om','authenticated','authenticated')");
await db.query(`select set_config('request.jwt.claims', '{"sub":"99999999-9999-9999-9999-999999999992","role":"authenticated"}', true)`);
const ws = (await db.query("select public.create_workspace('عملات') as id")).rows[0].id;
const amounts = { OMR: [1.005, 2.125], BHD: [10.001, 0.999], KWD: [3.333, 3.334], SAR: [100.10, 0.05], AED: [7.77, 2.23], USD: [0.10, 0.20], EUR: [19.99, 0.01], JPY: [1500, 250] };
let i = 0;
for (const [c, list] of Object.entries(amounts)) for (const a of list) {
  await db.query(`insert into public.documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, currency_confirmed) values ($1, 'invoice', $2, 'مورد', '2026-05-10', $3, $4, true)`, [ws, 'C-' + (++i), a, c]);
}
const sums = Object.fromEntries((await db.query('select currency, sum(amount)::text s, count(*)::int n from public.ledger where workspace_id = $1 group by currency', [ws])).rows.map((r) => [r.currency, r]));
for (const [c, list] of Object.entries(amounts)) {
  const expect = list.reduce((x, y) => x + Math.round(y * 10 ** ISO[c]), 0) / 10 ** ISO[c]; // جمع بالخانات الصغرى (بدون أخطاء الكسور)
  ok(sums[c] && +sums[c].s === expect && sums[c].n === list.length, `الدفتر ${c}: ${sums[c] && sums[c].s} = ${expect}`);
  rows.find((r) => r.currency === c).ledger_sum = sums[c] && sums[c].s; rows.find((r) => r.currency === c).expected_sum = expect;
}
ok(Object.keys(sums).length === 8, 'ثمان عملات، ثمان مجاميع منفصلة');
await db.query('rollback'); await db.end();
fs.writeFileSync(process.env.OUT_JSON || '/tmp/currency-reference.json', JSON.stringify({ pass, fail, rows }, null, 1));
console.log(`CURRENCY_REFERENCE pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);

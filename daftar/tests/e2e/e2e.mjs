// اختبار شامل للتطبيق في متصفح بحجم جوال
// يحتاج: ./start.sh شغّال
import { createRequire } from 'node:module';
import QRCode from 'qrcode';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = 'http://127.0.0.1:8090/';
const OUT = process.env.OUT || '/tmp/e2e-shots';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const ai = (arr) => fetch(BASE + '_test/ai', { method: 'POST', body: JSON.stringify(arr) });
const state = () => fetch(BASE + '_test/state').then((r) => r.json());
const R = (o) => ({ doc_type: 'invoice', confidence: 0.95, issues: [], not_invoice: false, currency: 'OMR', ...o });

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let quiet = false; // أخطاء متعمدة في اختبار سلامة الرفع
page.on('console', (m) => { if (m.type() === 'error' && !quiet && !/WebSocket|realtime|ERR_CONNECTION|ERR_INTERNET_DISCONNECTED|websocket|status of 409/i.test(m.text())) errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 500 || r.status() === 403) console.log('HTTP ' + r.status() + ' ' + r.request().method() + ' ' + r.url().slice(0, 140)); });
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });

async function img(label, color) {
  const url = await page.evaluate(([label, color]) => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 1200;
    const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 900, 1200);
    x.fillStyle = '#000'; x.font = '60px sans-serif'; x.fillText(label, 60, 200);
    for (let i = 0; i < 30; i++) x.fillRect(60, 300 + i * 28, 300 + ((i * 97) % 500), 10);
    return c.toDataURL('image/jpeg', 0.9);
  }, [label, color]);
  return { name: label + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(url.split(',')[1], 'base64') };
}
async function waitQueueDone() {
  await page.waitForFunction(() => !document.querySelector('.q-item.work, .q-item.wait'), null, { timeout: 30000 });
  await page.waitForTimeout(600);
}
async function login(email) {
  await page.fill('#em', email);
  await page.click('button[type=submit]');
  await page.fill('#code', '123456');
}

// ---------- 1) الدخول وإنشاء المساحة ----------
await page.goto(BASE);
await page.waitForSelector('#em');
await shot('01-login');
await login('ali@test.om');
await page.waitForSelector('#wsn');
ok(true, 'login by email code reached onboarding');
await page.fill('#wsn', 'عقارات العائلة');
await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid');
ok(await page.$eval('[data-svc=invoices]', (b) => b.getAttribute('aria-pressed') === 'true'), 'services step shown with defaults');
for (const k of ['rentals', 'receipts', 'warranties']) await page.click(`[data-svc=${k}]`);
await page.click('[data-idea="صيانة"]');
await page.fill('#catn', 'سيارات');
await page.click('[data-act=catadd]');
await shot('01b-services');
await page.click('#svf button[type=submit]');
await page.waitForSelector('.hero');
{
  const w = await db.query("select services from workspaces where name = 'عقارات العائلة'");
  ok(w.rows[0].services.length === 5, 'chosen services saved');
  const c = await db.query('select name from categories order by created_at');
  ok(c.rows.map((r) => r.name).join(',') === 'صيانة,سيارات', 'custom services added at signup');
}
ok((await page.textContent('.wsname')).includes('عقارات العائلة'), 'workspace created and opened');
await shot('02-home-empty');

// ---------- 2) عقار ووحدة ----------
await page.click('[data-nav=props]');
await page.click('[data-act=addp]');
await page.fill('#pf [name=name]', 'عمارة الخوض');
await page.fill('#pf [name=city]', 'مسقط');
await page.click('[data-s]');
await page.waitForSelector('[data-act=addu]');
await page.click('[data-act=addu]');
await page.fill('#uf [name=name]', 'شقة 1');
await page.fill('#uf [name=elec_account]', '١٢٣٤٥٦٧٨');
await page.click('[data-s]');
await page.waitForFunction(() => (document.querySelector('h1') || {}).textContent?.includes('شقة 1'), null, { timeout: 10000 }).catch(() => {});
ok((await page.textContent('h1')).includes('شقة 1'), 'property + unit created (Arabic digits accepted)');

// ---------- 3) رفع: فاتورة كهرباء ثم عقد ثم سند إيجار ----------
const up = async (files) => {
  await page.click('.nav .fab');
  await page.setInputFiles('.drop input[type=file]', files);
  await waitQueueDone();
};
await ai([R({ doc_type: 'electricity', invoice_no: 'B-1001', account_no: '12345678', bill_month: '2026-11', current_month_dues: '25.500', total_payable: '25.500', vendor: 'نماء' })]);
await up([await img('elec-nov', '#fff7d6')]);
let txt = await page.textContent('.rows');
ok(txt.includes('انربط بـ') && txt.includes('شقة 1'), 'electricity bill auto-linked to unit by account number');

await ai([R({ doc_type: 'lease', contract_no: '9001', tenant: 'أحمد سالم', landlord: 'علي', property: 'الخوض شقة 1', start_date: '2026-06-01', end_date: '2027-05-31', monthly_rent: '200', account_no: '12345678' })]);
await up([await img('lease', '#efe8ff')]);
await ai([R({ doc_type: 'receipt', service: 'rent', invoice_no: 'R-1', tenant: 'أحمد سالم', paid_amount: '400', date: '2026-07-02', contract_no: '9001' })]);
await up([await img('rent-receipt', '#e0fff6')]);
await shot('03-upload-queue');

// ---------- 4) ملف الوحدة وجدول الإيجار ----------
await page.click('[data-nav=props]');
await page.click('[data-prop]');
await page.click('[data-unit]');
await page.waitForSelector('#sched table');
const sched = await page.$$eval('#sched tbody tr .st', (els) => els.map((e) => e.className.replace('st ', '')));
ok(sched.length === 12, `rent schedule has 12 installments (got ${sched.length})`);
ok(sched.filter((s) => s === 'paid').length === 2, 'two installments paid from 400 receipt');
ok(sched.filter((s) => s === 'late').length === 5, `five installments late (got ${sched.filter((s) => s === 'late').length})`);
ok((await page.textContent('.panel')).includes('أحمد سالم'), 'unit file shows current tenant');
await shot('04-unit-file');
await page.evaluate(() => window.scrollTo(0, 600));
await shot('04b-unit-schedule');

// ---------- 5) التنبيهات في الرئيسية ----------
await page.click('[data-nav=home]');
await page.waitForSelector('.alerts');
txt = await page.textContent('.alerts');
ok(txt.includes('إيجار متأخر') && txt.includes('أحمد سالم'), 'home shows late rent alert');
await shot('05-home-alerts');

// ---------- 6) رفع جماعي: فاتورتين + تكرار بالصورة + تكرار بالمحتوى ----------
const inv1 = await img('inv-1', '#ffffff');
await ai([
  R({ invoice_no: 'INV-77', date: '2026-11-03', vendor: 'محلات الصيانة', amount: '52.500', vat_amount: '2.500' }),
  R({ invoice_no: 'INV-78', date: '2026-11-04', vendor: 'محلات الصيانة', amount: '10.000' }),
]);
await up([inv1, await img('inv-2', '#f2f2f2')]);
const before = (await state()).log.filter((l) => l.startsWith('AI ')).length;
await ai([R({ invoice_no: 'INV-77', date: '2026-11-03', vendor: 'محلات الصيانة', amount: '52.500' })]);
await page.click('[data-act=qclear]');
await page.setInputFiles('.drop input[type=file]', [inv1, await img('inv-1-photo-again', '#fafafa')]);
await waitQueueDone();
const after = (await state()).log.filter((l) => l.startsWith('AI ')).length;
const dups = await page.$$eval('.q-item.dup .dupcard', (els) => els.map((e) => e.textContent));
ok(dups.length === 2, `both duplicates rejected (got ${dups.length})`);
ok(dups.some((t) => t.includes('نفس الصورة')), 'same image rejected before AI call');
ok(dups.some((t) => /نفس الرقم|موجود/.test(t)), 'same invoice number+amount rejected with reason: ' + dups.join(' | '));
ok(after - before === 1, `duplicate image cost no AI read (AI calls ${after - before})`);
await shot('06-duplicates');

// ---------- 7) فاتورة سعودية برمز QR بدون ذكاء اصطناعي ----------
const tlv = (t, v) => { const b = Buffer.from(v, 'utf8'); return Buffer.concat([Buffer.from([t, b.length]), b]); };
const qrText = Buffer.concat([tlv(1, 'مؤسسة التموين'), tlv(2, '300000000000003'), tlv(3, '2026-11-20T10:00:00Z'), tlv(4, '115.00'), tlv(5, '15.00')]).toString('base64');
const qrPng = await QRCode.toBuffer(qrText, { width: 700, margin: 4 });
const aiBefore = (await state()).log.filter((l) => l.startsWith('AI ')).length;
await page.setInputFiles('.drop input[type=file]', [{ name: 'zatca.png', mimeType: 'image/png', buffer: qrPng }]);
await waitQueueDone();
const aiAfter = (await state()).log.filter((l) => l.startsWith('AI ')).length;
const r = await db.query("select source, amount, vat_no, currency from documents where vat_no = '300000000000003'");
ok(r.rows[0] && r.rows[0].source === 'qr' && +r.rows[0].amount === 115 && r.rows[0].currency === 'SAR', 'ZATCA QR invoice saved from QR');
ok(aiAfter === aiBefore, 'QR invoice used no AI read');

// ---------- 7ب) ملف الفاتورة الإلكترونية XML (UBL) بدون ذكاء اصطناعي، والأصل ينحفظ ----------
const ubl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>INV-XML-7781</cbc:ID><cbc:UUID>3cf5ee18-ee25-44ea-a444-2c37ba7f28be</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate>
  <cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>310122393500003</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>شركة الصيانة المتقدمة</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="SAR">200.00</cbc:TaxableAmount></cac:TaxSubtotal></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">200.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">230.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="SAR">230.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cac:Item><cbc:Name>صيانة مكيفات</cbc:Name></cac:Item></cac:InvoiceLine>
</Invoice>`;
const aiB2 = (await state()).log.filter((l) => l.startsWith('AI ')).length;
await page.setInputFiles('.drop input[type=file]', [{ name: 'invoice.xml', mimeType: 'text/xml', buffer: Buffer.from(ubl, 'utf8') }]);
await waitQueueDone();
const aiA2 = (await state()).log.filter((l) => l.startsWith('AI ')).length;
const rx = await db.query("select id, source, amount, vat_amount, vat_no, doc_no, doc_date::text, currency, party, image_path from documents where doc_no = 'INV-XML-7781'");
const x0 = rx.rows[0] || {};
ok(x0.source === 'xml' && +x0.amount === 230 && +x0.vat_amount === 30 && x0.vat_no === '310122393500003' && x0.doc_date === '2026-12-01' && x0.currency === 'SAR' && x0.party === 'شركة الصيانة المتقدمة',
  'UBL XML e-invoice read correctly: ' + JSON.stringify(x0));
ok(aiA2 === aiB2, 'XML e-invoice used no AI read');
ok(/\.xml$/.test(x0.image_path || '') && (await db.query('select 1 from storage.objects where name = $1', [x0.image_path])).rows.length === 1, 'original XML file stored next to the document');
await page.setInputFiles('.drop input[type=file]', [{ name: 'not-invoice.xml', mimeType: 'text/xml', buffer: Buffer.from('<root><a>1</a></root>', 'utf8') }]);
await waitQueueDone();
ok(await page.$$eval('.q-item.bad .q-msg', (els) => els.some((e) => /UBL/.test(e.textContent))), 'non-invoice XML rejected with a clear reason');

// ---------- 7ج) 5.3: أصل الفاتورة ما يضيع، العملات منفصلة، مركز الضريبة، العقد الحالي ----------
{
  const wsId = (await db.query("select id from workspaces where name = 'عقارات العائلة'")).rows[0].id;
  const aiCount = async () => (await state()).log.filter((l) => l.startsWith('AI ')).length;
  // أ) سند 150 انحفظ بس أصله ضاع (انقطاع قبل اكتمال الرفع في النسخ القديمة)
  const f150 = await img('receipt-150', '#eef7ff');
  await ai([R({ invoice_no: 'S-150', date: '2026-12-02', vendor: 'مؤسسة الأمل', amount: '150.000' })]);
  await page.setInputFiles('.drop input[type=file]', [f150]);
  await waitQueueDone();
  const d150 = (await db.query("select id, image_path from documents where doc_no = 'S-150'")).rows[0];
  ok(d150 && d150.image_path && (await state()).files.includes('docs/' + d150.image_path), 'original uploaded before the record is saved');
  const token = await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/auth-token/.test(k)) return JSON.parse(localStorage.getItem(k)).access_token; });
  await fetch(BASE + 'storage/v1/object/docs', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [d150.image_path] }) });
  await db.query('update documents set image_path = null where id = $1', [d150.id]);
  ok(!(await state()).files.includes('docs/' + d150.image_path), 'simulated: record saved without its original');
  const a0 = await aiCount();
  await page.click('[data-act=qclear]');
  await page.setInputFiles('.drop input[type=file]', [f150]);
  await waitQueueDone();
  const r150 = (await db.query("select id, image_path from documents where doc_no = 'S-150'")).rows;
  ok(r150.length === 1 && r150[0].id === d150.id && r150[0].image_path && (await state()).files.includes('docs/' + r150[0].image_path),
    'same file again repaired the same record (one record, original attached): ' + JSON.stringify(r150));
  ok((await aiCount()) === a0, 'repair used no AI read');
  ok(await page.$$eval('.q-item.ok', (els) => els.some((e) => e.textContent.includes('انصلح'))), 'upload list says the record was repaired');

  // ب) عقار فيه دخل بالريال العماني ومصروف بالدولار: ما ينجمعون
  const pc = (await db.query("insert into properties (workspace_id, name) values ($1, 'عقار العملات') returning id", [wsId])).rows[0].id;
  const uc = (await db.query("insert into units (workspace_id, property_id, name) values ($1, $2, 'C-1') returning id", [wsId, pc])).rows[0].id;
  await db.query(`insert into documents (workspace_id, kind, direction, direction_manual, amount, currency, doc_date, unit_id, description)
    values ($1, 'invoice', 'in', true, 180, 'OMR', '2026-12-05', $2, 'دخل'), ($1, 'invoice', 'out', true, 20, 'USD', '2026-12-06', $2, 'مصروف')`, [wsId, uc]);
  // ج) عقد مستقبلي لوحدة ثانية: ما يعتبر عقد حالي
  const uf = (await db.query("insert into units (workspace_id, property_id, name) values ($1, $2, 'C-2') returning id", [wsId, pc])).rows[0].id;
  await db.query(`insert into documents (workspace_id, kind, contract_no, tenant, start_date, end_date, monthly_rent, unit_id)
    values ($1, 'lease', 'FUT-1', 'مستأجر قادم', current_date + 40, current_date + 400, 90, $2)`, [wsId, uf]);
  // د) فواتير ضريبة: 100 + 5 = 105، مدفوع مقدماً 40 والمتبقي 65، وإشعار دائن 10 + 0.5
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, paid_amount, balance_due, currency)
    values ($1, 'invoice', 'VAT-105', 'مورد الضريبة', 'OM1100099999', '2026-12-08', 100, 5, 105, 40, 65, 'OMR')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, currency, doc_subtype)
    values ($1, 'invoice', 'CN-105', 'مورد الضريبة', 'OM1100099999', '2026-12-09', 10, 0.5, 10.5, 'OMR', 'credit_note')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, doc_date, vat_amount, amount, currency)
    values ($1, 'invoice', 'NOVAT-1', 'مورد بدون رقم', '2026-12-10', 1, 21, 'OMR')`, [wsId]);
  ok((await db.query("select d.direction, l.amount from documents d join ledger l on l.id = d.id where d.doc_no = 'CN-105'")).rows.every((r) => r.direction === 'out' && +r.amount === -10.5),
    'credit note is not cash income: it reduces expenses (-10.5 in the ledger)');
  await page.reload(); await page.waitForSelector('.hero');
  await page.click('[data-nav=props]');
  await page.click(`[data-prop="${pc}"]`);
  await page.waitForSelector('.kpis');
  const kp = await page.$$eval('.kpis[data-cur]', (els) => els.map((e) => [e.dataset.cur, e.innerText]));
  const pt = await page.textContent('#main');
  ok(kp.length === 2 && kp.some(([c, t]) => c === 'OMR' && t.includes('180.000')) && kp.some(([c, t]) => c === 'USD' && t.includes('20.00')) && !pt.includes('160.000'),
    'OMR 180 income and USD 20 expense shown separately, not 160: ' + JSON.stringify(kp));
  const c2 = await page.$eval(`[data-unit="${uf}"]`, (e) => e.textContent);
  ok(c2.includes('بدون عقد حالي'), 'future lease is not shown as the current lease');
  await shot('24-currencies');
  // مركز الضريبة
  await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('[data-nav=vat]');
  await page.click('[data-nav=vat]');
  await page.waitForSelector('#vatf');
  await page.click('[data-vm=y]');
  await page.selectOption('#vy', '2026').catch(() => {});
  await page.waitForSelector('[data-vatcur=OMR]');
  const vt = await page.$eval('[data-vatcur=OMR] [data-vattotal]', (e) => e.textContent.trim());
  const vp = await page.$eval('[data-vatcur=OMR] [data-vatpaid]', (e) => +e.textContent.replace(/,/g, ''));
  const rowsTxt = await page.textContent('#vatt');
  ok(rowsTxt.includes('VAT-105') || rowsTxt.includes('مورد الضريبة'), 'VAT center lists each invoice');
  ok(rowsTxt.includes('مرتجع') && rowsTxt.includes('ضريبة بدون رقم ضريبي'), 'VAT center marks the credit note and the invoice missing a VAT number');
  const vRow = await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => t.innerText).find((t) => t.includes('65.000')) || '');
  ok(/100\.000/.test(vRow) && /5\.000/.test(vRow) && /105\.000/.test(vRow) && /40\.000/.test(vRow) && /65\.000/.test(vRow) && /\b5\b/.test(vRow),
    'invoice row: 100 before VAT, 5%, VAT 5, total 105, paid 40, remaining 65: ' + vRow.replace(/\s+/g, ' '));
  // المتوقع من البيانات: فقط الفواتير اللي سدادها مكتوب (مقدماً/متبقي)، بنسبة المدفوع. السداد غير المعروف ما ينحسب
  const kn = (await db.query(`select amount, vat_amount, paid_amount, balance_due from documents where workspace_id = $1 and kind = 'invoice' and currency = 'OMR'
    and coalesce(doc_subtype, 'invoice') <> 'credit_note' and direction = 'out' and currency_confirmed and vat_amount is not null and doc_date between '2026-01-01' and '2026-12-31'`, [wsId])).rows;
  const expPaid = kn.reduce((s, r) => { const paid = r.balance_due != null ? r.amount - r.balance_due : r.paid_amount != null ? +r.paid_amount : null; return paid == null ? s : s + r.vat_amount * Math.min(1, Math.max(0, paid) / r.amount); }, 0);
  ok(Math.abs(vp - expPaid) < 0.01 && Math.abs(vp - 5 * 40 / 105) < 0.01, `VAT on payments counts only invoices with a known payment (105 invoice: 5×40/105 = ${vp})`);
  ok((await page.$eval('[data-vatcur=OMR] [data-vatunknown]', (e) => e.parentElement.innerText).catch(() => '')).includes('سدادها غير معروف'), 'invoices with unknown payment are shown separately, not counted as paid');
  await shot('25-vat-center');
  await page.screenshot({ path: `${OUT}/25b-vat-center-full.png`, fullPage: true });
  await page.click('#vatt tbody tr');
  await page.waitForSelector('#df');
  ok(true, 'opening an invoice from the VAT report works');
  await shot('25c-vat-invoice');
  await page.click('.sheet .x, [data-close]').catch(() => page.keyboard.press('Escape'));
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('.nav .fab');
  console.log('  VAT total shown: ' + vt);
}


// ---------- 7د) 5.3.1: المراجعة المستقلة — عملات، سداد، مرتجعات، XML، سلامة الرفع ----------
{
  const wsId = (await db.query("select id from workspaces where name = 'عقارات العائلة'")).rows[0].id;
  const aiCount = async () => (await state()).log.filter((l) => l.startsWith('AI ')).length;
  const numOf = (t) => +String(t).replace(/[^\d.\-]/g, '');
  const m0 = (await db.query("select to_char(current_date, 'YYYY-MM') m")).rows[0].m;
  const led = async (cur) => +(await db.query(`select coalesce(sum(amount), 0) s from ledger where workspace_id = $1 and direction = 'out' and currency = $2 and to_char(on_date, 'YYYY-MM') = $3`, [wsId, cur, m0])).rows[0].s;

  // (1) الرئيسية: 100 ريال + 20 دولار هذا الشهر ما يصيرون 120
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, description) values
    ($1, 'invoice', 'H-100', 'مورد الرئيسية', current_date, 100, 'OMR', 'رئيسية 100'), ($1, 'invoice', 'H-20', 'مورد الرئيسية', current_date, 20, 'USD', 'رئيسية 20')`, [wsId]);
  await page.goto(BASE); await page.waitForSelector('.hero');
  const hero = async () => Object.fromEntries(await page.$$eval('[data-hero-out] [data-cur]', (els) => els.map((e) => [e.dataset.cur, e.firstChild.textContent])));
  const eO = await led('OMR'), eU = await led('USD');
  await page.waitForFunction(([o, u]) => { const m = Object.fromEntries([...document.querySelectorAll('[data-hero-out] [data-cur]')].map((e) => [e.dataset.cur, +e.firstChild.textContent.replace(/[^\d.\-]/g, '')]));
    return Math.abs((m.OMR || 0) - o) < 0.001 && Math.abs((m.USD || 0) - u) < 0.001; }, [eO, eU], { timeout: 15000 }).catch(() => {});
  const h1 = await hero();
  ok(Math.abs(numOf(h1.OMR) - eO) < 0.001 && Math.abs(numOf(h1.USD) - eU) < 0.001 && eU >= 20,
    `home hero shows each currency separately (OMR ${h1.OMR} = ${eO}, USD ${h1.USD} = ${eU}), never added together`);
  ok(!Object.values(h1).some((v) => Math.abs(numOf(v) - (eO + eU)) < 0.001), 'home hero never shows OMR+USD as one number');
  ok(await page.$('[data-chart-cur=USD]') && await page.$('[data-chart-cur=OMR]'), 'six-month chart has a separate chart per currency');
  ok((await page.$$('.tiles [data-c=USD]')).length >= 1, 'service tiles show the USD amount separately');
  await shot('26-home-currencies');

  // (1ب) عملة غير مؤكدة: ما تدخل المجاميع لين يأكدها المستخدم
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, currency_confirmed, description)
    values ($1, 'invoice', 'H-UNC', 'مورد مجهول العملة', current_date, 999, 'OMR', false, 'عملة مجهولة 999')`, [wsId]);
  await page.reload(); await page.waitForSelector('.hero');
  const h2 = await hero();
  ok(Math.abs(numOf(h2.OMR) - eO) < 0.001, `unconfirmed-currency document (999) is not in the totals (OMR still ${h2.OMR})`);
  ok(!!(await page.waitForSelector('[data-unconf]', { timeout: 15000 }).catch(() => null)), 'home shows how many documents have an unconfirmed currency');
  await page.click('[data-unconf]');
  await page.waitForSelector('.row[data-doc]');
  await page.click('.row[data-doc]:has-text("عملة مجهولة 999")');
  await page.waitForSelector('#df [name=currency_confirmed]');
  await page.check('#df [name=currency_confirmed]');
  await page.click('[data-save]');
  await page.waitForSelector('#sheet', { state: 'detached' });
  const cc = (await db.query("select currency_confirmed, needs_review from documents where doc_no = 'H-UNC'")).rows[0];
  ok(cc.currency_confirmed && Math.abs(await led('OMR') - eO - 999) < 0.001, 'after the user confirms the currency it enters the OMR totals');
  await db.query("delete from documents where doc_no in ('H-UNC')");

  // (1ج) تنبيه المبلغ المكرر بعملة مستنده، و33 دولار ما تطابق 33 ريال
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, doc_date, amount, currency) values
    ($1, 'invoice', 'AL-1', 'مورد التنبيه', current_date - 3, 33, 'USD'), ($1, 'invoice', 'AL-2', 'مورد التنبيه', current_date - 1, 33, 'USD'), ($1, 'invoice', 'AL-3', 'مورد التنبيه', current_date, 33, 'OMR')`, [wsId]);
  // التنبيهات تنقرأ بصلاحية المالك (مثل التطبيق)
  const owner = (await db.query("select user_id from members where workspace_id = $1 and role = 'owner' limit 1", [wsId])).rows[0].user_id;
  const cl = await db.connect();
  let al;
  try {
    await cl.query('begin'); await cl.query('set local role authenticated');
    await cl.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner, role: 'authenticated' })]);
    al = (await cl.query("select a.currency, d.doc_no from alerts a join documents d on d.id = a.doc_id where a.alert = 'dup_amount' and d.party = 'مورد التنبيه'")).rows;
    await cl.query('commit');
  } finally { cl.release(); }
  ok(al.length === 1 && al[0].doc_no === 'AL-2' && al[0].currency === 'USD', 'duplicate-amount alert matches only the same currency, and carries it: ' + JSON.stringify(al));
  await page.reload(); await page.waitForSelector('.hero');
  await page.waitForFunction(() => (document.querySelector('.alerts') || {}).textContent?.includes('$'), null, { timeout: 15000 }).catch(() => {});
  ok(((await page.textContent('.alerts').catch(() => '')) || '').includes('$'), 'the alert amount is shown in its own currency ($)');

  // (2) حالات السداد والضريبة (بالدينار الكويتي عشان تكون معزولة)
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, paid_amount, balance_due, currency) values
    ($1, 'invoice', 'K-UNPAID', 'مورد الكويت', 'KW1', '2026-10-05', 100, 5, 105, 0, 105, 'KWD'),
    ($1, 'invoice', 'K-PART', 'مورد الكويت', 'KW1', '2026-10-06', 100, 5, 105, 40, 65, 'KWD'),
    ($1, 'invoice', 'K-FULL', 'مورد الكويت', 'KW1', '2026-10-07', 100, 5, 105, null, 0, 'KWD'),
    ($1, 'invoice', 'K-UNK', 'مورد الكويت', 'KW1', '2026-10-08', 100, 5, 105, null, null, 'KWD'),
    ($1, 'invoice', 'K-OVER', 'مورد الكويت', 'KW1', '2026-10-09', 100, 5, 105, 120, null, 'KWD'),
    ($1, 'invoice', 'K-RCPT', 'مورد الكويت', 'KW1', '2026-10-10', 100, 5, 105, null, null, 'KWD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, currency) values ($1, 'receipt', 'K-PAY', 'K-RCPT', 'مورد الكويت', '2026-11-15', 105, 'KWD')`, [wsId]);
  const kz = (await db.query("select doc_no, paid_amount from documents where doc_no in ('K-UNPAID', 'K-PAY')")).rows;
  ok(kz.find((r) => r.doc_no === 'K-UNPAID').paid_amount === '0.000', 'zero paid stays 0, not null');
  const vatOpen = async (mode, setup) => {
    await page.goto(BASE); await page.waitForSelector('.hero');
    await page.click('[data-nav=more]').catch(() => {});
    await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
    await page.waitForSelector('[data-nav=vat]'); await page.click('[data-nav=vat]'); await page.waitForSelector('#vatf');
    await page.click(`[data-vm=${mode}]`); if (setup) await setup();
    await page.selectOption('#vcur', 'KWD').catch(() => {}); await page.waitForTimeout(300);
  };
  await vatOpen('y', () => page.selectOption('#vy', '2026'));
  const pay = Object.fromEntries(await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => [t.children[1].textContent + '|' + t.innerText.match(/K-\w+|105\.000/)?.[0], t.querySelector('[data-pay]')?.dataset.pay])));
  const st = await page.$$eval('#vatt tbody tr [data-pay]', (els) => els.map((e) => e.dataset.pay).sort());
  ok(JSON.stringify(st) === JSON.stringify(['over', 'paid', 'paid', 'partial', 'unknown', 'unpaid']), 'payment states: unpaid, partial, paid, unknown, overpaid, and paid by a linked receipt: ' + JSON.stringify(st));
  const kv = async (a) => numOf(await page.$eval(`[data-vatcur=KWD] [${a}]`, (e) => e.textContent));
  ok(Math.abs(await kv('data-vatpaid') - (0 + 5 * 40 / 105 + 5 + 5 + 5)) < 0.002 && Math.abs(await kv('data-vatunknown') - 5) < 0.002 && Math.abs(await kv('data-vattotal') - 30) < 0.002,
    `year: VAT on proven payments ${await kv('data-vatpaid')} (unpaid 0 + partial 1.905 + full 5 + overpaid capped 5 + receipt 5), unknown 5 not counted`);
  ok((await page.textContent('#vatt')).includes('مدفوع أكثر من الفاتورة'), 'overpaid invoice is flagged');
  await vatOpen('m', () => page.fill('#vmo', '2026-10').then(() => page.dispatchEvent('#vmo', 'change')));
  ok(Math.abs(await kv('data-vatpaid') - (5 * 40 / 105 + 5 + 5)) < 0.002 && Math.abs(await kv('data-vatunknown') - 10) < 0.002,
    'October: a payment dated in November does not count as paid in October');
  await shot('27-vat-payment-states');

  // (3) المرتجع: فاتورة 105 ضريبة 5 ومرتجع 21 ضريبة 1 (مدخل بالسالب) = ضريبة صافية 4، بدون دخل نقدي
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, currency) values ($1, 'invoice', 'B-105', 'مورد البحرين', 'BH1', '2026-09-03', 100, 5, 105, 'BHD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_subtype, doc_no, ref_no, party, vat_no, doc_date, net_amount, vat_amount, amount, currency) values ($1, 'invoice', 'credit_note', 'B-CN', 'B-105', 'مورد البحرين', 'BH1', '2026-09-10', -20, -1, -21, 'BHD')`, [wsId]);
  const bcn = (await db.query("select d.amount, d.direction, d.linked_id = (select id from documents where doc_no = 'B-105') as linked from documents d where d.doc_no = 'B-CN'")).rows[0];
  ok(+bcn.amount === 21 && bcn.direction === 'out' && bcn.linked, 'credit note entered as -21 is stored once as 21 (no double sign flip), not income, linked to its invoice');
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('[data-nav=vat]'); await page.click('[data-nav=vat]'); await page.waitForSelector('#vatf');
  await page.click('[data-vm=y]'); await page.selectOption('#vy', '2026'); await page.selectOption('#vcur', 'BHD'); await page.waitForTimeout(300);
  ok(Math.abs(numOf(await page.$eval('[data-vatcur=BHD] [data-vattotal]', (e) => e.textContent)) - 4) < 0.0005, 'VAT center: net VAT 4 (5 − 1)');
  await page.goto(BASE); await page.waitForSelector('.hero');
  await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('#ey'); await page.selectOption('#ey', '2026');
  const [xd] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
  const xf = `${OUT}/vat-credit.xlsx`; await xd.saveAs(xf);
  const XLSX = require('../../web/vendor/xlsx-mini-0.18.5.js');
  const wb = XLSX.read(fs.readFileSync(xf));
  const sheet = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n] || {});
  const mon = sheet('الملخص الشهري').find((r) => r['الشهر'] === '2026-09' && r['العملة'] === 'BHD') || {};
  const qt = sheet('الضريبة ربع سنوي').find((r) => String(r['الفترة']).startsWith('2026') && String(r['الفترة']).endsWith('3') && r['العملة'] === 'BHD') || {};
  ok(mon['ضريبة المشتريات'] === 4 && mon['المصاريف'] === 84 && mon['الدخل'] === 0, 'Excel monthly: VAT 4, expenses 84, no income: ' + JSON.stringify(mon));
  ok(qt['ضريبة المشتريات'] === 4 && qt['إجمالي المشتريات'] === 84, 'Excel quarterly: VAT 4 on purchases 84: ' + JSON.stringify(qt));
  const usdMon = sheet('الملخص الشهري').filter((r) => r['الشهر'] === m0);
  ok(usdMon.some((r) => r['العملة'] === 'USD') && usdMon.some((r) => r['العملة'] === 'OMR'), 'Excel monthly summary keeps OMR and USD in separate rows');

  // (4) XML: عملة ناقصة، غير مدعومة، ضريبة بعملة ثانية، مدفوع مقدماً صفر وكامل، مرتجع ومدين
  const U = (o) => `<?xml version="1.0" encoding="UTF-8"?><${o.root || 'Invoice'} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${o.root || 'Invoice'}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
    <cbc:ID>${o.id}</cbc:ID><cbc:IssueDate>2026-08-0${o.day || 1}</cbc:IssueDate>${o.type ? `<cbc:InvoiceTypeCode>${o.type}</cbc:InvoiceTypeCode>` : ''}${o.cur ? `<cbc:DocumentCurrencyCode>${o.cur}</cbc:DocumentCurrencyCode>` : ''}
    <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>مورد XML ${o.id}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
    <cac:TaxTotal><cbc:TaxAmount currencyID="${o.taxCur || o.cur || 'SAR'}">5.00</cbc:TaxAmount></cac:TaxTotal>
    <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount>105.00</cbc:TaxInclusiveAmount>${o.pre != null ? `<cbc:PrepaidAmount>${o.pre}</cbc:PrepaidAmount>` : ''}<cbc:PayableAmount>${o.pay ?? 105}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  </${o.root || 'Invoice'}>`;
  const xs = [{ id: 'X-NOCUR' }, { id: 'X-XYZ', cur: 'XYZ' }, { id: 'X-TAXCUR', cur: 'USD', taxCur: 'SAR' }, { id: 'X-PRE0', cur: 'SAR', pre: '0.00', pay: '105.00' },
    { id: 'X-PREFULL', cur: 'SAR', pre: '105.00', pay: '0.00' }, { id: 'X-CN', cur: 'SAR', root: 'CreditNote' }, { id: 'X-DN', cur: 'SAR', type: '383' }, { id: 'X-BADSUM', cur: 'SAR', pre: '40.00', pay: '60.00' }];
  await page.click('.nav .fab').catch(() => {}); await page.waitForSelector('.drop input[type=file]');
  await page.setInputFiles('.drop input[type=file]', xs.map((o, i) => ({ name: o.id + '.xml', mimeType: 'text/xml', buffer: Buffer.from(U({ ...o, day: (i % 9) + 1 }), 'utf8') })));
  await waitQueueDone();
  const xr = Object.fromEntries((await db.query(`select doc_no, currency, currency_confirmed, vat_amount, paid_amount, balance_due, doc_subtype, direction, review_reasons from documents where doc_no like 'X-%'`)).rows.map((r) => [r.doc_no, r]));
  ok(xr['X-NOCUR'] && !xr['X-NOCUR'].currency_confirmed && xr['X-NOCUR'].review_reasons.some((x) => x.includes('العملة غير مكتوبة')), 'XML without currency: not silently defaulted (unconfirmed + review)');
  ok(xr['X-XYZ'] && !xr['X-XYZ'].currency_confirmed && xr['X-XYZ'].review_reasons.some((x) => x.includes('XYZ')), 'XML with unsupported currency XYZ: unconfirmed + review');
  ok(xr['X-TAXCUR'] && xr['X-TAXCUR'].vat_amount == null && xr['X-TAXCUR'].review_reasons.some((x) => x.includes('بعملة غير عملة الفاتورة')), 'XML tax in another currency is not taken as the invoice VAT');
  ok(xr['X-PRE0'] && xr['X-PRE0'].paid_amount === '0.000' && xr['X-PRE0'].balance_due === '105.000', 'XML PrepaidAmount=0 / PayableAmount=105 stored as written');
  ok(xr['X-PREFULL'] && xr['X-PREFULL'].paid_amount === '105.000' && xr['X-PREFULL'].balance_due === '0.000', 'XML fully prepaid 105 stored as written');
  ok(xr['X-CN'] && xr['X-CN'].doc_subtype === 'credit_note' && xr['X-CN'].direction === 'out', 'XML CreditNote: credit note, reduces expenses');
  ok(xr['X-DN'] && xr['X-DN'].doc_subtype === 'debit_note', 'XML type 383: debit note');
  ok(xr['X-BADSUM'] && xr['X-BADSUM'].review_reasons.some((x) => x.includes('المدفوع مقدماً')), 'XML totals checked independently (105 − 40 ≠ 60 → review)');
  // 5.3.2: الإجمالي المفقود ما ينعوض بالمستحق، وعملة كل مبلغ تنفحص، والمرتجع يرتبط من BillingReference
  const NS = 'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';
  const sup = (n) => `<cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>300099990000003</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${n}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>`;
  const x2 = [
    { name: 'X-NOTOT.xml', body: `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ${NS}><cbc:ID>X-NOTOT</cbc:ID><cbc:IssueDate>2026-08-11</cbc:IssueDate><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>${sup('مورد الإجمالي')}<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">5.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">100.00</cbc:TaxExclusiveAmount><cbc:PrepaidAmount currencyID="SAR">40.00</cbc:PrepaidAmount><cbc:PayableAmount currencyID="SAR">65.00</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>` },
    { name: 'X-TOTCUR.xml', body: `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ${NS}><cbc:ID>X-TOTCUR</cbc:ID><cbc:IssueDate>2026-08-12</cbc:IssueDate><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>${sup('مورد العملات')}<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">5.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="USD">28.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="SAR">105.00</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>` },
    { name: 'X-ORIG.xml', body: `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ${NS}><cbc:ID>X-ORIG-77</cbc:ID><cbc:IssueDate>2026-08-13</cbc:IssueDate><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>${sup('مورد المرتجع')}<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">15.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">115.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="SAR">115.00</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>` },
    { name: 'X-CNREF.xml', body: `<?xml version="1.0"?><CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" ${NS}><cbc:ID>X-CNREF</cbc:ID><cbc:IssueDate>2026-08-20</cbc:IssueDate><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode><cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>X-ORIG-77</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>${sup('مورد المرتجع')}<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">3.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">20.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">23.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="SAR">23.00</cbc:PayableAmount></cac:LegalMonetaryTotal></CreditNote>` },
  ];
  await page.setInputFiles('.drop input[type=file]', x2.slice(0, 3).map((x) => ({ name: x.name, mimeType: 'text/xml', buffer: Buffer.from(x.body, 'utf8') })));
  await waitQueueDone();
  await page.setInputFiles('.drop input[type=file]', x2.slice(3).map((x) => ({ name: x.name, mimeType: 'text/xml', buffer: Buffer.from(x.body, 'utf8') })));
  await waitQueueDone();
  const x3 = Object.fromEntries((await db.query(`select doc_no, amount, paid_amount, balance_due, net_amount, ref_no, linked_id, link_note, review_reasons, (select id from documents where doc_no = 'X-ORIG-77') as orig from documents where doc_no in ('X-NOTOT', 'X-TOTCUR', 'X-CNREF')`)).rows.map((r) => [r.doc_no, r]));
  ok(x3['X-NOTOT'] && x3['X-NOTOT'].amount == null && x3['X-NOTOT'].balance_due === '65.000' && x3['X-NOTOT'].paid_amount === '40.000'
    && x3['X-NOTOT'].review_reasons.some((x) => x.includes('الإجمالي (شامل الضريبة) غير مكتوب')), 'XML without TaxInclusiveAmount: total stays empty (not the 65 due), review with 100+5 hint');
  ok((await db.query("select count(*)::int n from ledger where id = (select id from documents where doc_no = 'X-NOTOT')")).rows[0].n === 0, 'and the unreliable figure does not enter the reports');
  ok(x3['X-TOTCUR'] && x3['X-TOTCUR'].amount == null && x3['X-TOTCUR'].review_reasons.some((x) => x.includes('بعملة غير عملة الفاتورة')), 'XML total in USD on a SAR invoice: not taken, review');
  ok(x3['X-CNREF'] && x3['X-CNREF'].ref_no === 'X-ORIG-77' && x3['X-CNREF'].linked_id === x3['X-CNREF'].orig, 'XML credit note: original invoice number read from BillingReference and linked');

  // 5.3.3: إشعار مدين بـ RequestedMonetaryTotal، أرقام وتواريخ غير صحيحة، أكثر من مرجع، تقريب، عملات متضاربة، إشعار بدون مرجع
  {
    const doc = (root, inner) => `<?xml version="1.0"?><${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" ${NS}>${inner}</${root}>`;
    const head = (id, d, extra = '') => `<cbc:ID>${id}</cbc:ID><cbc:IssueDate>${d}</cbc:IssueDate>${extra}<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>${sup('مورد 533')}`;
    const tax = (v, c = 'SAR') => `<cac:TaxTotal><cbc:TaxAmount currencyID="${c}">${v}</cbc:TaxAmount></cac:TaxTotal>`;
    const mt = (tag, o) => `<cac:${tag}><cbc:TaxExclusiveAmount currencyID="${o.c1 || 'SAR'}">${o.net ?? '100.00'}</cbc:TaxExclusiveAmount>${o.inc === null ? '' : `<cbc:TaxInclusiveAmount currencyID="${o.c2 || 'SAR'}">${o.inc ?? '105.00'}</cbc:TaxInclusiveAmount>`}${o.pre ? `<cbc:PrepaidAmount currencyID="SAR">${o.pre}</cbc:PrepaidAmount>` : ''}${o.rnd ? `<cbc:PayableRoundingAmount currencyID="SAR">${o.rnd}</cbc:PayableRoundingAmount>` : ''}<cbc:PayableAmount currencyID="${o.c3 || 'SAR'}">${o.pay ?? '105.00'}</cbc:PayableAmount></cac:${tag}>`;
    const ref = (n) => `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${n}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`;
    const x5 = [
      ['X5-DN', doc('DebitNote', head('X5-DN', '2026-08-21') + ref('X-ORIG-77') + tax('1.50') + mt('RequestedMonetaryTotal', { net: '10.00', inc: '11.50', pay: '11.50' }))],
      ['X5-DNNOREF', doc('DebitNote', head('X5-DNNOREF', '2026-08-22') + tax('1.50') + mt('RequestedMonetaryTotal', { net: '10.00', inc: '11.50', pay: '11.50' }))],
      ['X5-BADNUM', doc('Invoice', head('X5-BADNUM', '2026-08-23') + tax('5,00') + mt('LegalMonetaryTotal', { inc: '1O5.00', pay: '105.00' }))],
      ['X5-BADDATE', doc('Invoice', head('X5-BADDATE', '2026-02-30', '<cbc:DueDate>2026-13-01</cbc:DueDate>') + tax('5.00') + mt('LegalMonetaryTotal', {}))],
      ['X5-MREF', doc('CreditNote', head('X5-MREF', '2026-08-24') + ref('X-ORIG-77') + ref('X-ORIG-78') + tax('1.50') + mt('LegalMonetaryTotal', { net: '10.00', inc: '11.50', pay: '11.50' }))],
      ['X5-RND', doc('Invoice', head('X5-RND', '2026-08-25') + '<cac:PrepaidPayment><cbc:ID>PAY-X5</cbc:ID><cbc:PaidAmount currencyID="SAR">40.00</cbc:PaidAmount></cac:PrepaidPayment>' + tax('5.00') + mt('LegalMonetaryTotal', { pre: '40.00', rnd: '0.10', pay: '65.10' }))],
      ['X5-MIXCUR', doc('Invoice', head('X5-MIXCUR', '2026-08-26') + tax('5.00') + mt('LegalMonetaryTotal', { c3: 'USD', pay: '28.00' }) + '<cac:InvoiceLine><cbc:LineExtensionAmount currencyID="AED">100.00</cbc:LineExtensionAmount></cac:InvoiceLine>')],
      ['X5-NOMT', doc('Invoice', head('X5-NOMT', '2026-08-27') + tax('5.00'))],
    ];
    await page.setInputFiles('.drop input[type=file]', x5.map(([n, b]) => ({ name: n + '.xml', mimeType: 'text/xml', buffer: Buffer.from(b, 'utf8') })));
    await waitQueueDone();
    const r5 = Object.fromEntries((await db.query(`select doc_no, amount, net_amount, vat_amount, paid_amount, balance_due, rounding_amount, prepaid_ref, doc_subtype, doc_date::text, due_date::text, ref_no, linked_id, review_reasons, (select id from documents where doc_no = 'X-ORIG-77') as orig from documents where doc_no like 'X5-%'`)).rows.map((r) => [r.doc_no, r]));
    const has = (k, t) => r5[k] && r5[k].review_reasons.some((x) => x.includes(t));
    ok(r5['X5-DN'] && r5['X5-DN'].doc_subtype === 'debit_note' && r5['X5-DN'].amount === '11.500' && r5['X5-DN'].net_amount === '10.000' && r5['X5-DN'].linked_id === r5['X5-DN'].orig,
      'UBL DebitNote: totals read from RequestedMonetaryTotal (11.500), linked to its original (' + JSON.stringify(r5['X5-DN'] && [r5['X5-DN'].amount, r5['X5-DN'].doc_subtype]) + ')');
    ok(r5['X5-DNNOREF'] && r5['X5-DNNOREF'].linked_id == null && has('X5-DNNOREF', 'الإشعار المدين ما فيه رقم الفاتورة الأصلية'), 'debit note without a reference: not linked, review reason');
    ok(r5['X5-BADNUM'] && r5['X5-BADNUM'].amount == null && r5['X5-BADNUM'].vat_amount == null && has('X5-BADNUM', 'مو مكتوبة كرقم صحيح'), 'numbers like "1O5.00" / "5,00" are not guessed: left empty + review (' + JSON.stringify(r5['X5-BADNUM'] && r5['X5-BADNUM'].review_reasons) + ')');
    ok(r5['X5-BADDATE'] && r5['X5-BADDATE'].doc_date == null && r5['X5-BADDATE'].due_date == null && has('X5-BADDATE', 'التاريخ غير مقروء') && has('X5-BADDATE', 'تاريخ الاستحقاق غير مقروء'), 'impossible dates 2026-02-30 / month 13: not stored, review');
    ok(r5['X5-MREF'] && r5['X5-MREF'].linked_id == null && has('X5-MREF', 'أكثر من رقم فاتورة أصلية'), 'credit note with two BillingReferences: not auto-linked, review lists both');
    ok(r5['X5-RND'] && r5['X5-RND'].amount === '105.000' && r5['X5-RND'].paid_amount === '40.000' && r5['X5-RND'].rounding_amount === '0.100' && r5['X5-RND'].balance_due === '65.100' && r5['X5-RND'].prepaid_ref === 'PAY-X5' && !has('X5-RND', 'ما يساوي'),
      'rounding kept separately: 105 − 40 + 0.100 = 65.100, prepaid payment ID kept as reference (' + JSON.stringify(r5['X5-RND'] && [r5['X5-RND'].rounding_amount, r5['X5-RND'].prepaid_ref]) + ')');
    ok(r5['X5-MIXCUR'] && r5['X5-MIXCUR'].balance_due == null && has('X5-MIXCUR', 'بعملات ثانية') && has('X5-MIXCUR', 'غير عملة الفاتورة'), 'conflicting currencies (USD payable, AED line): not stored, clear review reason (' + JSON.stringify(r5['X5-MIXCUR'] && r5['X5-MIXCUR'].review_reasons) + ')');
    ok(r5['X5-NOMT'] && r5['X5-NOMT'].amount == null && has('X5-NOMT', 'مجاميع الفاتورة غير موجودة'), 'XML without any monetary total: no amount invented, review');
    ok((await db.query("select count(*)::int n from ledger where id in (select id from documents where doc_no in ('X5-BADNUM', 'X5-NOMT'))")).rows[0].n === 0, 'documents without a reliable total stay out of the reports');
  }
  // 5.3.2: تاريخ القطع في كل تقرير، وما نجمع نفس الدفعة مرتين (بالريال القطري عشان تكون معزولة)
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, currency) values ($1, 'invoice', 'Q-DEC', 'مورد قطر', 'QA1', '2025-12-10', 100, 5, 105, 'QAR')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, currency) values ($1, 'receipt', 'Q-JAN', 'Q-DEC', 'مورد قطر', '2026-01-15', 50, 'QAR')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, paid_amount, currency) values
    ($1, 'invoice', 'Q-PRE', 'مورد قطر', 'QA1', '2026-02-01', 100, 5, 105, 50, 'QAR'), ($1, 'invoice', 'Q-PRE2', 'مورد قطر', 'QA1', '2026-02-02', 100, 5, 105, 50, 'QAR')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, currency) values
    ($1, 'receipt', 'Q-PRE-R', 'Q-PRE', 'مورد قطر', '2026-02-01', 50, 'QAR'), ($1, 'receipt', 'Q-PRE2-R', 'Q-PRE2', 'مورد قطر', '2026-03-01', 55, 'QAR')`, [wsId]);
  ok((await db.query("select count(*)::int n from documents where doc_no in ('Q-JAN', 'Q-PRE-R', 'Q-PRE2-R') and linked_id is not null")).rows[0].n === 3, 'payment receipts linked to their invoices');
  const vatRowsOf = async (mode, setup) => { await vatOpen(mode, setup); await page.selectOption('#vcur', 'QAR').catch(() => {}); await page.waitForTimeout(300);
    return Object.fromEntries(await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => [t.querySelector('[data-pay]').dataset.pay + '', t.children[8].textContent.trim()]))); };
  await vatOpen('m', () => page.fill('#vmo', '2025-12').then(() => page.dispatchEvent('#vmo', 'change')));
  await page.selectOption('#vcur', 'QAR').catch(() => {}); await page.waitForTimeout(300);
  const decRow = await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => ({ pay: t.querySelector('[data-pay]').dataset.pay, paid: t.children[8].textContent.trim() })));
  ok(decRow.length === 1 && decRow[0].pay === 'unknown' && decRow[0].paid === '—', 'VAT center, December: a January payment is not counted (' + JSON.stringify(decRow) + ')');
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
  await page.waitForSelector('#ey'); await page.selectOption('#ey', '2025');
  const [qd] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
  const qf = `${OUT}/pay-cutoff-2025.xlsx`; await qd.saveAs(qf);
  const XL = require('../../web/vendor/xlsx-mini-0.18.5.js');
  const qrow = XL.utils.sheet_to_json(XL.read(fs.readFileSync(qf)).Sheets['الضريبة لكل فاتورة']).find((r) => r['رقم الفاتورة'] === 'Q-DEC') || {};
  ok(qrow['المدفوع المثبت'] == null && qrow['حالة السداد'] === 'السداد غير معروف', 'Excel 2025 uses the same cut-off: January payment not counted (' + JSON.stringify({ s: qrow['حالة السداد'], p: qrow['المدفوع المثبت'] }) + ')');
  await vatOpen('m', () => page.fill('#vmo', '2026-02').then(() => page.dispatchEvent('#vmo', 'change')));
  await page.selectOption('#vcur', 'QAR').catch(() => {}); await page.waitForTimeout(300);
  const febRows = await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => t.children[8].textContent.trim()).sort());
  ok(JSON.stringify(febRows) === JSON.stringify(['50.00', '50.00']), 'prepaid 50 + the same 50 as a receipt on the invoice date = 50, not 100; a later receipt is not counted in February (' + febRows + ')');
  await vatOpen('m', () => page.fill('#vmo', '2026-02').then(() => page.dispatchEvent('#vmo', 'change')));
  await vatOpen('y', () => page.selectOption('#vy', '2026'));
  await page.selectOption('#vcur', 'QAR').catch(() => {}); await page.waitForTimeout(300);
  const yRows = await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => t.querySelector('[data-pay]').dataset.pay + ':' + t.children[8].textContent.trim()).sort());
  ok(JSON.stringify(yRows) === JSON.stringify(['doubt:50.00', 'doubt:50.00']), '5.3.3: receipts on invoices that already say «prepaid 50» are NOT added by date alone: proven stays 50, the receipt shows as unconfirmed (' + yRows + ')');
  const kpiL = await page.$eval('[data-vatcur=QAR] [data-vatpaid]', (e) => e.parentElement.innerText);
  ok(/2 فاتورة سدادها مثبت/.test(kpiL), 'proven / estimated / unknown shown separately: ' + kpiL.replace(/\s+/g, ' '));
  // المستخدم يحدد: سند Q-PRE هو نفس المقدم، وسند Q-PRE2 دفعة مستقلة
  // نفتح الفاتورة من مركز الضريبة، ومنها السند المربوط (نفس طريق المستخدم)
  const payRole = async (docNo, role) => {
    const r0 = (await db.query('select r.id, i.doc_no, coalesce(i.doc_date, i.bill_month)::text as d, i.currency from documents r join documents i on i.id = r.linked_id where r.doc_no = $1', [docNo])).rows[0];
    const id = r0.id;
    await vatOpen('m', () => page.fill('#vmo', r0.d.slice(0, 7)).then(() => page.dispatchEvent('#vmo', 'change')));
    await page.selectOption('#vcur', r0.currency).catch(() => {}); await page.waitForTimeout(300);
    await page.click(`#vatt tr[data-no="${r0.doc_no}"]`); await page.waitForSelector(`#sheet [data-open="${id}"]`);
    await page.click(`#sheet [data-open="${id}"]`); await page.waitForSelector('[data-payrolebox]');
    const before = await page.$eval('[data-payrolebox]', (e) => e.dataset.payrolebox);
    await page.click(`[data-payrole=${role}]`); await page.waitForTimeout(400);
    return { before, after: (await db.query('select pay_role from documents where id = $1', [id])).rows[0].pay_role };
  };
  const pr1 = await payRole('Q-PRE-R', 'prepaid'), pr2 = await payRole('Q-PRE2-R', 'extra');
  ok(pr1.before === '' && pr1.after === 'prepaid' && pr2.after === 'extra', 'the receipt screen asks «same prepaid or another payment?» and saves the answer (' + JSON.stringify([pr1, pr2]) + ')');
  await vatOpen('y', () => page.selectOption('#vy', '2026'));
  await page.selectOption('#vcur', 'QAR').catch(() => {}); await page.waitForTimeout(300);
  const yRows2 = await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => t.querySelector('[data-pay]').dataset.pay + ':' + t.children[8].textContent.trim()).sort());
  ok(JSON.stringify(yRows2) === JSON.stringify(['paid:105.00', 'partial:50.00']), 'after the user decides: same receipt = 50 (not 100); independent receipt 55 = 105 (' + yRows2 + ')');

  // 5.3.3: المدفوع والتقريب والمستحق كل واحد لحاله؛ هوية الدفعة؛ الانتقال من ديسمبر ليناير بخلايا Excel الفعلية (بالدينار البحريني: معزول)
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, net_amount, vat_amount, amount, paid_amount, rounding_amount, balance_due, currency) values
    ($1, 'invoice', 'B-RND', 'مورد البحرين', 'BH1', '2026-03-02', 100, 5, 105, 40, 0.1, 65.1, 'BHD'),
    ($1, 'invoice', 'B-IND', 'مورد البحرين', 'BH1', '2026-03-03', 100, 5, 105, 40, null, null, 'BHD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount, paid_amount, prepaid_ref, currency) values ($1, 'invoice', 'B-SAME', 'مورد البحرين', 'BH1', '2026-03-04', 105, 40, 'PAY-77', 'BHD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, currency) values
    ($1, 'receipt', 'B-IND-R', 'B-IND', 'مورد البحرين', '2026-03-03', 20, 'BHD'), ($1, 'receipt', 'PAY-77', 'B-SAME', 'مورد البحرين', '2026-03-20', 40, 'BHD')`, [wsId]);
  // ديسمبر ← يناير: فاتورة بالشهر بس (بدون تاريخ) وسند بدون تاريخ أضيف في يناير؛ وفاتورة 31 ديسمبر فيها مدفوع 30 وسند مستقل 1 يناير
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, bill_month, amount, vat_amount, currency) values ($1, 'invoice', 'B-DECM', 'مورد البحرين', 'BH1', '2025-12-01', 50, 2.5, 'BHD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, paid_amount, currency, created_at) values ($1, 'receipt', 'B-DECM-R', 'B-DECM', 'مورد البحرين', 50, 'BHD', '2026-01-03T09:00:00Z')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, vat_no, doc_date, amount, vat_amount, paid_amount, currency) values ($1, 'invoice', 'B-D31', 'مورد البحرين', 'BH1', '2025-12-31', 105, 5, 30, 'BHD')`, [wsId]);
  await db.query(`insert into documents (workspace_id, kind, doc_no, ref_no, party, doc_date, paid_amount, pay_role, currency) values ($1, 'receipt', 'B-J01', 'B-D31', 'مورد البحرين', '2026-01-01', 40, 'extra', 'BHD')`, [wsId]);
  ok((await db.query("select count(*)::int n from documents where doc_no in ('B-IND-R', 'PAY-77', 'B-DECM-R', 'B-J01') and linked_id is not null")).rows[0].n === 4, 'BHD receipts linked to their invoices');
  const bhdRows = async () => { await page.selectOption('#vcur', 'BHD').catch(() => {}); await page.waitForTimeout(300);
    return Object.fromEntries(await page.$$eval('#vatt tbody tr', (trs) => trs.map((t) => [t.dataset.no, { pay: t.querySelector('[data-pay]').dataset.pay,
      doubt: (t.querySelector('[data-doubt]') || {}).dataset ? (t.querySelector('[data-doubt]') || { dataset: {} }).dataset.doubt || null : null, paid: t.children[8].textContent.trim(), left: t.children[9].textContent.trim() }]))); };
  await vatOpen('m', () => page.fill('#vmo', '2026-03').then(() => page.dispatchEvent('#vmo', 'change')));
  let mar = await bhdRows();
  ok(mar['B-RND'] && mar['B-RND'].paid === '40.000' && mar['B-RND'].left === '65.100' && mar['B-RND'].pay === 'partial',
    '105 / prepaid 40 / rounding +0.100 / due 65.100: paid shows 40.000 and due 65.100 (not 39.900) (' + JSON.stringify(mar['B-RND']) + ')');
  ok(mar['B-IND'] && mar['B-IND'].paid === '40.000' && mar['B-IND'].pay === 'doubt' && mar['B-IND'].doubt === '20.000',
    'same-day receipt 20 on an invoice with prepaid 40: proven 40 + 20 unconfirmed, not a guess (' + JSON.stringify(mar['B-IND']) + ')');
  ok(mar['B-SAME'] && mar['B-SAME'].paid === '40.000' && mar['B-SAME'].pay === 'partial' && !mar['B-SAME'].doubt,
    'later receipt whose number = the prepaid payment reference (PAY-77): same 40, total 40 not 80 (' + JSON.stringify(mar['B-SAME']) + ')');
  await payRole('B-IND-R', 'extra');
  await vatOpen('m', () => page.fill('#vmo', '2026-03').then(() => page.dispatchEvent('#vmo', 'change')));
  mar = await bhdRows();
  ok(mar['B-IND'] && mar['B-IND'].paid === '60.000' && mar['B-IND'].pay === 'partial', 'after the user marks it an independent payment: 40 + 20 = 60 (' + JSON.stringify(mar['B-IND']) + ')');
  await vatOpen('m', () => page.fill('#vmo', '2025-12').then(() => page.dispatchEvent('#vmo', 'change')));
  const dec = await bhdRows();
  ok(dec['B-DECM'] && dec['B-DECM'].pay === 'unknown' && dec['B-D31'] && dec['B-D31'].paid === '30.000' && dec['B-D31'].left === '75.000',
    'VAT center December: invoice dated by month only is in December; January payments (dated or added in January) not counted (' + JSON.stringify(dec) + ')');
  await vatOpen('m', () => page.fill('#vmo', '2026-01').then(() => page.dispatchEvent('#vmo', 'change')));
  const jan = await bhdRows();
  ok(!jan['B-DECM'] && !jan['B-D31'], 'January period: December invoices are not listed again (' + Object.keys(jan) + ')');
  const xlsxOf = async (year) => {
    await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]').catch(() => {});
    await page.evaluate(() => document.querySelector('[data-nav=export]') && document.querySelector('[data-nav=export]').click());
    await page.waitForSelector('#ey'); await page.selectOption('#ey', year);
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
    const f = `${OUT}/pay-${year}.xlsx`; await d.saveAs(f);
    const XLR = require('../../web/vendor/xlsx-mini-0.18.5.js');
    const wb = XLR.read(fs.readFileSync(f));
    const sh = wb.Sheets['الضريبة لكل فاتورة'];
    // نقرا الخلايا الفعلية (رقم وعنوان العمود من الصف الأول)
    const rng = XLR.utils.decode_range(sh['!ref']); const head = {};
    for (let c = rng.s.c; c <= rng.e.c; c++) head[(sh[XLR.utils.encode_cell({ r: 0, c })] || {}).v] = c;
    const out = {};
    for (let r = 1; r <= rng.e.r; r++) { const cell = (h) => sh[XLR.utils.encode_cell({ r, c: head[h] })]; const no = (cell('رقم الفاتورة') || {}).v;
      if (no) out[no] = { paid: cell('المدفوع المثبت') ? cell('المدفوع المثبت').v : null, paidT: cell('المدفوع المثبت') ? cell('المدفوع المثبت').t : null,
        left: cell('المتبقي') ? cell('المتبقي').v : null, st: (cell('حالة السداد') || {}).v, doubt: cell('دفعات غير مؤكدة') ? cell('دفعات غير مؤكدة').v : null,
        rnd: cell('التقريب') ? cell('التقريب').v : null, src: (cell('مصدر السداد') || {}).v }; }
    return out;
  };
  const x25 = await xlsxOf('2025'), x26 = await xlsxOf('2026');
  ok(x25['B-DECM'] && x25['B-DECM'].paid == null && x25['B-DECM'].st === 'السداد غير معروف' && x25['B-D31'] && x25['B-D31'].paid === 30 && x25['B-D31'].paidT === 'n' && Math.abs(x25['B-D31'].left - 75) < 1e-9,
    'Excel 2025 cells (same cut-off as the center): month-only invoice unknown; 31-Dec invoice paid cell = number 30, due 75 (' + JSON.stringify([x25['B-DECM'], x25['B-D31']]) + ')');
  ok(!x26['B-DECM'] && !x26['B-D31'] && x26['B-RND'] && x26['B-RND'].paid === 40 && Math.abs(x26['B-RND'].left - 65.1) < 1e-9 && x26['B-RND'].rnd === 0.1
    && x26['B-IND'].paid === 60 && x26['B-SAME'].paid === 40 && x26['B-SAME'].doubt == null,
    'Excel 2026 cells: December invoices not repeated; rounding kept apart (paid 40, rounding 0.1, due 65.1); 60 and 40 as in the center (' + JSON.stringify([x26['B-RND'], x26['B-IND'], x26['B-SAME']]) + ')');
  // 5.3.2: فحص العملات القديمة: يعرض للمالك بدون تعديل جماعي
  await db.query(`insert into documents (workspace_id, kind, doc_no, party, doc_date, amount, currency, source, created_at) values ($1, 'invoice', 'LEG-OLD', 'مورد قديم', '2025-03-01', 12, 'OMR', 'ai', '2025-03-02')`, [wsId]);
  const legBefore = (await db.query("select currency_confirmed from documents where doc_no = 'LEG-OLD'")).rows[0].currency_confirmed;
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('[data-nav=more]');
  await page.waitForSelector('[data-legacy]', { timeout: 10000 });
  ok(legBefore === true, 'old auto-read documents stay in totals until the owner decides (no silent change)');
  await page.click('[data-act=legacylist]'); await page.waitForSelector('[data-lg]');
  const lgId = (await db.query("select id from documents where doc_no = 'LEG-OLD'")).rows[0].id;
  await page.click(`[data-lgno="${lgId}"]`); await page.waitForTimeout(600);
  ok((await db.query("select currency_confirmed from documents where doc_no = 'LEG-OLD'")).rows[0].currency_confirmed === false, 'owner marks one old document «unconfirmed»: only that one leaves the totals');
  await page.click('#sheet [data-x]');
  await db.query("delete from documents where doc_no = 'LEG-OLD'"); // مستند وهمي بدون أصل: ما نخليه يخلي النسخة الاحتياطية ناقصة

  // (5) سلامة الرفع
  await page.goto(BASE); await page.waitForSelector('.hero'); await page.click('.nav .fab'); await page.waitForSelector('.drop input[type=file]', { state: 'attached' });
  const wsFiles = async () => (await state()).files.filter((f) => f.startsWith('docs/' + wsId + '/'));
  const rows = async (no) => (await db.query('select id, image_path from documents where doc_no = $1', [no])).rows;
  quiet = true;
  const isInsert = (r) => r.request().method() === 'POST' && /\/rest\/v1\/documents\?/.test(r.request().url());
  await page.click('[data-act=qclear]').catch(() => {});
  // أ) انقطاع قبل ما يوصل الحفظ للخادم
  await ai([R({ invoice_no: 'NET-A', date: '2026-07-01', vendor: 'مورد الشبكة', amount: '11.000' })]);
  let cut = 1; const hA = (route) => { if (isInsert(route) && cut-- > 0) return route.abort('internetdisconnected'); return route.fallback(); };
  await page.route('**/rest/v1/documents*', hA);
  const a0 = await aiCount(), f0 = (await wsFiles()).length;
  await page.setInputFiles('.drop input[type=file]', [await img('net-a', '#f0e0ff')]);
  await page.waitForFunction(() => document.querySelector('.q-item.ok'), null, { timeout: 40000 });
  await page.unroute('**/rest/v1/documents*', hA);
  ok((await rows('NET-A')).length === 1 && (await aiCount()) === a0 + 1 && (await wsFiles()).length === f0 + 1, 'connection cut before commit: retried, one record, one file, one AI read');
  // ب) انقطاع بعد ما انحفظ في الخادم (الرد ما وصل)
  await page.click('[data-act=qclear]');
  await ai([R({ invoice_no: 'NET-B', date: '2026-07-02', vendor: 'مورد الشبكة', amount: '12.000' })]);
  cut = 1; const hB = async (route) => { if (isInsert(route) && cut-- > 0) { await route.fetch(); return route.abort('internetdisconnected'); } return route.fallback(); };
  await page.route('**/rest/v1/documents*', hB);
  const b0 = await aiCount(), g0 = (await wsFiles()).length;
  await page.setInputFiles('.drop input[type=file]', [await img('net-b', '#e0fff0')]);
  await page.waitForFunction(() => document.querySelector('.q-item.ok'), null, { timeout: 40000 });
  await page.unroute('**/rest/v1/documents*', hB);
  ok((await rows('NET-B')).length === 1 && (await aiCount()) === b0 + 1 && (await wsFiles()).length === g0 + 1, 'connection cut after commit: verified by id, no duplicate record, no second AI read');
  // ج) خطأ دائم من قاعدة البيانات بعد رفع الأصل: ما يقول «انحفظ»، والأصل ينشال
  await page.click('[data-act=qclear]');
  await ai([R({ invoice_no: 'DB-FAIL', date: '2026-07-03', vendor: 'مورد الخطأ', amount: '13.000' })]);
  const hC = (route) => isInsert(route) ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '22P02', message: 'invalid input', details: null, hint: null }) }) : route.fallback();
  await page.route('**/rest/v1/documents*', hC);
  const c0 = (await wsFiles()).length;
  await page.setInputFiles('.drop input[type=file]', [await img('db-fail', '#fff0e0')]);
  await page.waitForFunction(() => document.querySelector('.q-item.bad'), null, { timeout: 30000 });
  await page.unroute('**/rest/v1/documents*', hC);
  await page.waitForTimeout(800);
  ok(!(await page.$('.q-item.ok')) && (await rows('DB-FAIL')).length === 0, 'DB failure after uploading the original: shown as failed, not as saved');
  ok((await wsFiles()).length === c0, 'the uploaded original was removed (no orphan file) after checking no record uses it');
  // د) نفس الملف مرتين في نفس الدفعة
  await page.click('[data-act=qclear]');
  await ai([R({ invoice_no: 'TWIN-1', date: '2026-07-04', vendor: 'مورد التوأم', amount: '14.000' }), R({ invoice_no: 'TWIN-1', date: '2026-07-04', vendor: 'مورد التوأم', amount: '14.000' })]);
  const tw = await img('twin', '#e0f0ff'); const t0 = (await wsFiles()).length;
  await page.setInputFiles('.drop input[type=file]', [tw, { ...tw, name: 'twin-copy.jpg' }]);
  await waitQueueDone();
  ok((await rows('TWIN-1')).length === 1 && (await page.$$('.q-item.dup')).length === 1 && (await wsFiles()).length === t0 + 1, 'same file twice at once: one record, one duplicate, no extra file');
  // هـ) خطأ في فحص الأصل (Storage list): ما نعلن نجاح ولا «انصلح»
  await page.click('[data-act=qclear]');
  const hE = (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' });
  await page.route('**/storage/v1/object/list/**', hE);
  await page.setInputFiles('.drop input[type=file]', [tw]);
  await page.waitForTimeout(2500);
  const eMsg = await page.$eval('.q-item', (e) => e.className + ' ' + e.textContent);
  ok(!/ok/.test(eMsg.split(' ')[1]) && !eMsg.includes('انصلح'), 'storage check error is not ignored (no false success): ' + eMsg.slice(0, 80));
  await page.unroute('**/storage/v1/object/list/**', hE);
  await page.waitForFunction(() => document.querySelector('.q-item.dup, .q-item.bad'), null, { timeout: 40000 });
  ok(!!(await page.$('.q-item.dup')), 'after the storage check works again: recognised as an existing document');
  // و) ملف تالف ما يتقرأ
  await page.click('[data-act=qclear]');
  const k0 = (await db.query('select count(*)::int n from documents where workspace_id = $1', [wsId])).rows[0].n;
  await page.setInputFiles('.drop input[type=file]', [{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not really an image at all') }]);
  await page.waitForFunction(() => document.querySelector('.q-item.bad'), null, { timeout: 30000 });
  ok((await db.query('select count(*)::int n from documents where workspace_id = $1', [wsId])).rows[0].n === k0, 'unreadable file: failed clearly, no record created');
  await page.click('[data-act=qclear]');
  await page.waitForTimeout(300); quiet = false;
  await shot('28-upload-integrity');
}

// ---------- 8) المراجعة والتعديل ----------
await ai([R({ invoice_no: '', date: '2026-11-10', vendor: 'بقالة', amount: '3.200', confidence: 0.5 }), R({ invoice_no: '', date: '2026-11-10', vendor: 'بقالة', amount: '3.200', confidence: 0.6 })]);
await page.setInputFiles('.drop input[type=file]', [await img('blurry', '#ddd')]);
await waitQueueDone();
await page.click('[data-nav=docs]');
await page.click('[data-act=review]');
const revRows = await page.$$('.row[data-doc]');
ok(revRows.length >= 1, 'review filter shows docs needing review');
await revRows[0].click();
await page.waitForSelector('#df');
await shot('07-doc-sheet');
await page.fill('#df [name=doc_no]', 'G-55');
await page.check('#df [name=reviewed]');
await page.click('[data-save]');
await page.waitForSelector('#sheet', { state: 'detached' });
const rv = await db.query("select reviewed, needs_review from documents where doc_no = 'G-55'");
ok(rv.rows[0] && rv.rows[0].reviewed && !rv.rows[0].needs_review, 'edit + mark reviewed saved');

// ---------- 9) الصورة محفوظة وتظهر ----------
await page.click('[data-act=review]');
await page.fill('#q', 'INV-78');
await page.waitForTimeout(500);
await page.click('.row[data-doc]');
await page.waitForSelector('#ph img');
const loaded = await page.$eval('#ph img', (i) => new Promise((ok) => i.complete ? ok(i.naturalWidth) : (i.onload = () => ok(i.naturalWidth), i.onerror = () => ok(0))));
ok(loaded > 0, 'document photo stored and shown via signed URL');
await page.click('[data-x]');

// ---------- 10) الدعوة وصلاحية المشاهد ----------
await db.query("update workspaces set plan = 'basic'");
await page.click('[data-nav=more]');
await page.waitForSelector('[data-act=addstaff]');
await page.click('[data-act=addstaff]');
await page.fill('#stf [name=dname]', 'سارة');
await page.fill('#stf [name=email]', 'sara@test.om');
await page.click('[data-preset=viewer]');
await shot('08a-staff');
await page.click('[data-save]');
await page.waitForSelector('.linkbox');
const link = (await page.textContent('.linkbox')).trim();
ok(/#join=[a-f0-9]{32}$/.test(link), 'invite link created');
await shot('08-members');

const ctx2 = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const p2 = await ctx2.newPage();
p2.on('pageerror', (e) => errors.push('p2: ' + e.message));
await p2.goto(link);
await p2.waitForSelector('#em');
ok((await p2.textContent('.login-card')).includes('دعوة'), 'invite link shows invite message');
await p2.fill('#em', 'sara@test.om'); await p2.click('button[type=submit]'); await p2.fill('#code', '123456');
await p2.waitForSelector('.hero');
ok((await p2.textContent('.wsname')).includes('عقارات العائلة'), 'invited user joined the workspace');
ok(!(await p2.$('.nav .fab')), 'viewer has no upload button');
await p2.click('[data-nav=docs]');
await p2.click('.row[data-doc]');
ok(await p2.$eval('#df [name=kind]', (e) => e.disabled), 'viewer sees read-only document');
await p2.screenshot({ path: `${OUT}/09-viewer.png` });

// مستخدم ثالث ما يشوف شي
const ctx3 = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const p3 = await ctx3.newPage();
await p3.goto(BASE); await p3.waitForSelector('#em');
await p3.fill('#em', 'omar@test.om'); await p3.click('button[type=submit]'); await p3.fill('#code', '123456');
await p3.waitForSelector('#wsn');
ok(true, 'stranger gets own empty onboarding, not the family workspace');

// ---------- 11) التصدير ----------
await page.click('[data-nav=export]');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=xlsx]')]);
const fp = `${OUT}/${dl.suggestedFilename()}`;
await dl.saveAs(fp);
ok(fs.statSync(fp).size > 3000 && /\.xlsx$/.test(fp), 'excel export downloaded: ' + dl.suggestedFilename());
globalThis.XLSXFILE = fp;

// ---------- 13) 4.1: اسأل دفترك، صافي الدخل، الضمان، طابور الرفع بدون إنترنت، النسخة الكاملة ----------
const W1 = (await db.query("select id from public.workspaces where name = 'عقارات العائلة'")).rows[0].id;
await page.click('[data-nav=home]');
await ai([{ raw: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'query_documents', input: { kinds: ['electricity'] } }] } },
          { raw: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'دفعت كهرباء 20.500 ر.ع' }] } }]);
await page.click('.askcard');
await page.fill('#askq', 'كم دفعت كهرباء؟');
await page.click('#askf button[type=submit]');
await page.waitForFunction(() => { const m = [...document.querySelectorAll('.msg.bot')].pop(); return m && !m.querySelector('.typing'); }, null, { timeout: 20000 });
const ans = await page.textContent('.chat');
ok(ans.includes('20.500') && (await page.$$('.refs .chip')).length >= 1, 'ask answers with tool result and document links: ' + ans.slice(0, 80));
await shot('12-ask');

await page.click('[data-nav=props]');
ok((await page.textContent('.cards')).includes('صافي'), 'property card shows net income');
await page.click('[data-prop]');
ok((await page.textContent('.kpis')).includes('الصافي'), 'property file shows income / expenses / net');
await shot('13-net');

const wd = (await db.query(`insert into public.documents (workspace_id, kind, doc_no, doc_date, amount, party, description, warranty_until)
  values ($1, 'invoice', 'W-9', current_date - 300, 210, 'شرف', 'مكيف سبليت', current_date + 12) returning id`, [W1])).rows[0].id;
await page.click('[data-nav=home]');
await page.evaluate(() => window.dispatchEvent(new Event('online')));
try { await page.waitForFunction(() => document.body.textContent.includes('ضمان ينتهي'), null, { timeout: 15000 }); }
catch (e) { await shot('fail-warranty'); console.log((await page.textContent('#main')).slice(0, 600)); throw e; }
ok(true, 'warranty ending alert shown');
await page.click(`[data-dis="warranty_ending|${wd}"]`);
await page.waitForFunction(() => !document.body.textContent.includes('ضمان ينتهي'), null, { timeout: 5000 });
const dis = await db.query('select 1 from public.alert_dismissals where doc_id = $1', [wd]);
ok(dis.rows.length === 1, 'alert dismissed and remembered');

const skBefore = new Set((await db.query('select key from public.scan_keys where workspace_id = $1', [W1])).rows.map((r) => r.key));
await ctx.setOffline(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await page.click('.fab');
await page.setInputFiles('.drop input[data-up]', [await img('OFFLINE-1', '#e8f0ff')]);
await page.waitForFunction(() => document.body.textContent.includes('بانتظار الإنترنت'), null, { timeout: 5000 });
ok(true, 'upload waits while offline');
await ai([R({ invoice_no: 'OFF-1', date: '2026-11-02', vendor: 'لولو', description: 'لولو مشتريات', amount: '7.250' })]);
await ctx.setOffline(false);
await page.reload();
await page.waitForFunction(() => document.body.textContent.includes('نكمل رفع'), null, { timeout: 15000 });
for (let i = 0; i < 40; i++) { const r = await db.query("select 1 from public.documents where doc_no = 'OFF-1'"); if (r.rows.length) break; await page.waitForTimeout(500); }
const off = await db.query("select id, img_hash from public.documents where doc_no = 'OFF-1'");
ok(off.rows.length === 1, 'queued offline file survived reload and was saved');
// 5.3.6 (R6): المفتاح صار ينحسب في الخادم من بصمة الصورة اللي وصلته (التطبيق يرسل نسخة مصغّرة)، مو من مفتاح العميل
//   (img|بصمة الأصل). قبل: الشرط كان «المفتاح = img|img_hash» وهذا بالضبط اللي يخلي العميل يتحكم بالمفتاح.
//   الحين: الرفع بعد الرجوع للإنترنت سجّل مفتاح واحد بالضبط لهالمساحة، بصيغة img|<64 hex>، وما هو مفتاح العميل
const skNew = (await db.query('select key from public.scan_keys where workspace_id = $1', [W1])).rows.map((r) => r.key).filter((k) => !skBefore.has(k));
ok(skNew.length === 1 && /^img\|[0-9a-f]{64}$/.test(skNew[0]) && skNew[0] !== 'img|' + (off.rows[0] || {}).img_hash, 'scan recorded once with a server-side idempotency key (' + skNew.length + ')');

await page.click('[data-nav=more]');
await page.waitForFunction(() => document.body.textContent.includes('مستند ·') || /\d+ مستند/.test(document.querySelector('[data-ws]')?.textContent || ''), null, { timeout: 10000 });
ok(true, 'workspaces summary shows document counts');
// مستند يتعدّل أثناء تنزيل الصور (العدد ثابت): ما تطلع نسخة فيها خليط
{
  let once = true;
  const h = async (route) => { if (route.request().method() === 'GET' && once) { once = false; await db.query("update documents set note = coalesce(note, '') || ' تعديل أثناء النسخ' where doc_no = 'OFF-1'"); } return route.fallback(); };
  await page.route('**/storage/v1/object/**', h);
  const dlP = page.waitForEvent('download', { timeout: 12000 }).then(() => true, () => false);
  await page.click('[data-act=backup]');
  const got = await dlP;
  await page.unroute('**/storage/v1/object/**', h);
  ok(!once && !got && (await page.textContent('body')).includes('تعدّل أثناء النسخ'), 'document edited during backup (same count): no mixed backup is produced, user asked to retry');
  await page.waitForTimeout(500);
}
// 5.3.3: ملف أصلي تبدّل بنفس المسار أثناء النسخ، أو عقار تغيّر اسمه أثناء النسخ: ما تطلع نسخة
{
  const tok = await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/auth-token/.test(k)) return JSON.parse(localStorage[k]).access_token; });
  const anonK = await page.evaluate(() => window.DAFTAR_CONFIG.SUPABASE_ANON_KEY);
  const victim = (await db.query("select image_path from documents where workspace_id = $1 and image_path like '%.jpg' order by created_at desc limit 1", [W1])).rows[0].image_path;
  const auth = { apikey: anonK, Authorization: 'Bearer ' + tok };
  const orig = Buffer.from(await (await fetch(BASE + 'storage/v1/object/authenticated/docs/' + victim, { headers: auth })).arrayBuffer());
  for (const [what, act, msg] of [
    ['an original file replaced at the same path', () => fetch(BASE + 'storage/v1/object/docs/' + victim, { method: 'POST', headers: { apikey: anonK, Authorization: 'Bearer ' + tok, 'content-type': 'image/jpeg', 'x-upsert': 'true' }, body: Buffer.from('replaced-during-backup') }), 'تبدّل أثناء النسخ'],
    ['a property renamed', () => db.query("update properties set name = name || ' ' where workspace_id = $1 and id = (select id from properties where workspace_id = $1 order by created_at limit 1)", [W1]), 'تغيّرت أثناء النسخ']]) {
    let once = true;
    const h = async (route) => { if (route.request().method() === 'GET' && once) { once = false; await act(); } return route.fallback(); };
    await page.route('**/storage/v1/object/**', h);
    const dlP = page.waitForEvent('download', { timeout: 12000 }).then(() => true, () => false);
    await page.click('[data-act=backup]');
    const got = await dlP;
    await page.unroute('**/storage/v1/object/**', h);
    ok(!once && !got && (await page.textContent('body')).includes(msg), `${what} during backup: no backup produced, user asked to retry`);
    await page.waitForTimeout(500);
  }
  await db.query("update properties set name = rtrim(name) where workspace_id = $1", [W1]);
  await fetch(BASE + 'storage/v1/object/docs/' + victim, { method: 'POST', headers: { ...auth, 'content-type': 'image/jpeg', 'x-upsert': 'true' }, body: orig });
}
const [bk] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=backup]')]);
const bkp = `${OUT}/${bk.suggestedFilename()}`; await bk.saveAs(bkp);
{
  var { execFileSync } = await import('node:child_process');
  const z = JSON.parse(execFileSync('python3', ['-I', '-c', 'import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); z.testzip(); n=z.namelist(); b=json.loads(z.read("backup.json")); print(json.dumps({"photos":len([x for x in n if x.startswith("photos/")]),"csv":"المستندات.csv" in n,"docs":len(b["documents"]),"units":len(b["units"]),"withImg":len([d for d in b["documents"] if d.get("image_path")])}))', bkp]).toString());
  ok(/\.zip$/.test(bkp) && z.docs > 5 && z.units >= 1 && z.csv, `full backup ZIP with table (${z.docs} docs)`);
  ok(z.photos > 0 && z.photos === z.withImg, `backup contains every photo (${z.photos}/${z.withImg})`);
  // الاسترجاع: مستخدم جديد بمساحة فاضية، والتحقق من كل مستند وكل ملف (بالبصمة)
  await fetch(BASE + 'auth/v1/otp', { method: 'POST', body: JSON.stringify({ email: 'restore@test.om' }) });
  const ses = await (await fetch(BASE + 'auth/v1/verify', { method: 'POST', body: JSON.stringify({ email: 'restore@test.om', token: '123456', type: 'email' }) })).json();
  const anon = await page.evaluate(() => window.DAFTAR_CONFIG.SUPABASE_ANON_KEY);
  let rep = null;
  try {
    rep = JSON.parse(execFileSync('node', ['../../tools/restore-backup.mjs', bkp, 'مسترجعة'], { env: { ...process.env, SUPABASE_URL: BASE.replace(/\/$/, ''), SUPABASE_ANON_KEY: anon, ACCESS_TOKEN: ses.access_token } }).toString());
  } catch (e) { rep = { ok: false, out: String(e.stdout || e.message).slice(0, 1500) }; }
  fs.writeFileSync(`${OUT}/restore-report.json`, JSON.stringify(rep, null, 1));
  ok(rep.ok && rep.counts_restored.documents === z.docs && rep.counts_restored.files_verified === z.photos && rep.field_differences === 0 && rep.link_differences === 0,
    `backup restored into an empty workspace: ${rep.counts_restored ? rep.counts_restored.documents + ' docs, ' + rep.counts_restored.files_verified + ' files verified by SHA-256' : JSON.stringify(rep).slice(0, 400)}`);
  const rws = rep.workspace_id ? (await db.query('select count(*)::int n, count(*) filter (where kind = \'receipt\' and linked_id is not null)::int l from documents where workspace_id = $1', [rep.workspace_id])).rows[0] : {};
  const ows = (await db.query("select count(*) filter (where kind = 'receipt' and linked_id is not null)::int l from documents where workspace_id = $1", [W1])).rows[0];
  ok(rws.l === ows.l, `restored receipts are linked like the original (${rws.l}/${ows.l})`);
  ok(rep.fields_checked > z.docs * 20, `every field of every document compared after restore (${rep.fields_checked} values)`);
  const oc = rep.workspace_id ? (await db.query("select d.orig_created_at = o.created_at as same, to_char(d.orig_created_at at time zone 'utc', 'YYYY-MM-DD') as day, rep.ok as wsname from documents d join documents o on o.doc_no = d.doc_no and o.workspace_id = $2 cross join lateral (select name = 'مسترجعة' as ok from workspaces where id = $1) rep where d.workspace_id = $1 and d.doc_no = 'B-DECM-R'", [rep.workspace_id, W1])).rows[0] : null;
  ok(oc && oc.same && oc.day === '2026-01-03' && oc.wsname, `restore keeps the real created_at for a receipt without a date (reports still date it ${oc && oc.day}), workspace gets its final name only after verification`);
  // النسخ المتلاعب بها: رفض كامل وصفر كتابة
  let neg = '';
  try { neg = execFileSync('node', ['restore-negative.mjs', bkp], { env: { ...process.env, SUPABASE_URL: BASE.replace(/\/$/, ''), SUPABASE_ANON_KEY: anon, ACCESS_TOKEN: ses.access_token } }).toString(); }
  catch (e) { neg = String(e.stdout || e.message); }
  fs.writeFileSync(`${OUT}/restore-negative.txt`, neg);
  const nm = neg.match(/(\d+) passed, (\d+) failed/);
  // 5.3.4: 48 حالة (كانت 27): حدود القاعدة، تعارض داخلي، ZIP محلي/فهرس، deflate، والحدود
  ok(nm && +nm[1] >= 48 && nm[2] === '0', `tampered/partial backups rejected before any write (${nm ? nm[0] : neg.slice(-300)})`);
  // 5.3.4: الشبكة والإكمال والتنظيف (وسيط يحقن الأعطال)
  let rp = '';
  try { rp = execFileSync('node', ['restore-p04.mjs', bkp], { env: { ...process.env, SUPABASE_URL: BASE.replace(/\/$/, ''), SUPABASE_ANON_KEY: anon, ACCESS_TOKEN: ses.access_token } }).toString(); }
  catch (e) { rp = String(e.stdout || e.message); }
  fs.writeFileSync(`${OUT}/restore-p04.txt`, rp);
  const pm = rp.match(/(\d+) passed, (\d+) failed/);
  ok(pm && +pm[1] >= 16 && pm[2] === '0', `restore survives lost responses and outages, resumes without duplicates, and reports leftovers honestly (${pm ? pm[0] : rp.slice(-300)})`);
  // 5.3.5: التنظيف والإكمال ما يلمسون استرجاع ناجح/جزئي ولا سجل غيرهم (صفر طلبات كتابة في كل رفض)
  let rc = '';
  try { rc = execFileSync('node', ['restore-cleanup-safety.mjs', bkp], { env: { ...process.env, SUPABASE_URL: BASE.replace(/\/$/, ''), SUPABASE_ANON_KEY: anon, ACCESS_TOKEN: ses.access_token } }).toString(); }
  catch (e) { rc = String(e.stdout || e.message); }
  fs.writeFileSync(`${OUT}/restore-cleanup-safety.txt`, rc);
  const cm = rc.match(/(\d+) passed, (\d+) failed/);
  ok(cm && +cm[1] >= 17 && cm[2] === '0', `cleanup/resume never touch a finished or partial restore, another user's or workspace's journal, a tampered journal, or data added later (${cm ? cm[0] : rc.slice(-300)})`);
  // 5.3.6: التنظيف يفشل مغلقاً، الملكية من سجل الخادم، وما فيه تنظيف بعد التحقق
  let r6 = '';
  try { r6 = execFileSync('node', ['restore-p06.mjs', bkp], { env: { ...process.env, SUPABASE_URL: BASE.replace(/\/$/, ''), SUPABASE_ANON_KEY: anon, ACCESS_TOKEN: ses.access_token } }).toString(); }
  catch (e) { r6 = String(e.stdout || e.message); }
  fs.writeFileSync(`${OUT}/restore-p06.txt`, r6);
  const c6 = r6.match(/(\d+) passed, (\d+) failed/);
  ok(c6 && +c6[1] >= 29 && c6[2] === '0', `restore cleanup fails closed, ownership comes from the server ledger, and a verified restore is never cleaned (${c6 ? c6[0] : r6.slice(-300)})`);
}
// ---------- 4.3: التجربة، الأسعار، الأسئلة، الخصوصية، CSV ----------
ok((await db.query("select 1 from workspaces where name = 'عقارات العائلة' and trial_until > now() + interval '13 days' and trial_until < now() + interval '15 days'")).rows.length === 1, 'new account got a 14-day trial');
ok((await page.$$('.plan')).length === 4, 'pricing plans shown in settings');
ok((await page.textContent('#main')).includes('مين يقدر يشوف'), 'privacy panel lists who can see the workspace');
ok(!!(await page.$('[data-act=signoutall]')), 'sign out of all devices available');
await page.click('[data-nav=faq]');
await page.waitForSelector('details.faq');
ok((await page.$$('details.faq')).length >= 12, 'FAQ page answers all questions');
await page.click('details.faq summary');
ok(await page.$eval('details.faq', (d) => d.open), 'FAQ item opens');
await shot('15-faq');
await page.click('[data-nav=more]');
await page.click('.actions-row [data-nav=export]');
const [cv] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=csv]')]);
const cvp = `${OUT}/${cv.suggestedFilename()}`; await cv.saveAs(cvp);
const csvTxt = fs.readFileSync(cvp, 'utf8');
ok(csvTxt.startsWith('\ufeffDate,Type,Contact') && csvTxt.split('\n').length > 3, 'CSV for accounting software downloaded');
{
  const ap = await ctx.newPage();
  await ap.goto(BASE + 'about.html');
  await ap.waitForSelector('#plans .plan');
  ok((await ap.$$('#plans .plan')).length === 4 && (await ap.$$('#faqList details')).length >= 12, 'public about page shows pricing and FAQ');
  await ap.screenshot({ path: `${OUT}/16-about.png` });
  await ap.close();
}
await page.click('[data-nav=more]');
await page.waitForSelector('[data-act=backup]');
await shot('14-more');

// ---------- 14) 4.2: الخدمات، اللوحة المباشرة، صلاحيات الموظفين، رقم الواتساب ----------
await page.click('[data-nav=home]');
await page.waitForSelector('.tiles');
ok((await page.$$('.tile[data-tile]')).length === 7, 'dashboard shows a tile per service (5 + 2 custom)');
ok((await page.$$('.feed .row.act')).length > 0, 'live activity feed on dashboard');
ok((await page.textContent('.feed')).includes('أنت'), 'activity shows who did it');
await shot('14-dashboard');
await page.click('[data-tile="svc:utilities"]');
await page.waitForSelector('#q');
ok((await page.$$('.row[data-doc]')).length > 0 && !(await page.textContent('#main')).includes('عقد إيجار ·'), 'service tile opens its documents');
// خدمة خاصة: تصنيف تلقائي من اسم الجهة
await page.click('[data-act=manual]');
await page.fill('#df [name=party]', 'ورشة صيانة المكيفات');
await page.fill('#df [name=amount]', '18');
await page.click('[data-save]');
await page.waitForTimeout(800);
{
  const r = await db.query("select c.name from documents d join categories c on c.id = d.category_id where d.party = 'ورشة صيانة المكيفات'");
  ok(r.rows[0] && r.rows[0].name === 'صيانة', 'document auto-filed under custom service');
}
await page.click('[data-kind^="cat:"]');
await page.waitForTimeout(300);
{
  // نعد في نفس المساحة بس (اختبار الاسترجاع أنشأ مساحة ثانية فيها نفس البيانات)
  const n = (await db.query("select count(*)::int n from documents d join categories c on c.id = d.category_id where c.name = 'صيانة' and d.workspace_id = $1", [W1])).rows[0].n;
  ok(n >= 1 && (await page.$$('.row[data-doc]')).length === n, `custom service filter chip works (${n})`);
}
// تشغيل وإطفاء خدمة
await page.click('[data-nav=more]');
await page.waitForSelector('[data-act=svcedit]');
await page.click('[data-act=svcedit]');
await page.waitForSelector('[data-svct=rentals]');
await page.click('[data-svct=rentals]');
await page.waitForTimeout(700);
ok(!!(await page.$('.nav [data-nav=live]')) && !(await page.$('.nav [data-nav=props]')), 'turning off rentals hides properties tab');
await page.fill('#catn2', 'مدارس');
await page.click('[data-act=catadd2]');
await page.waitForTimeout(700);
ok((await db.query("select 1 from categories where name = 'مدارس'")).rows.length === 1, 'new custom service added instantly from settings');
await page.click('[data-svct=rentals]');
await page.waitForTimeout(700);
await page.click('[data-x]');
ok(!!(await page.$('.nav [data-nav=props]')), 'rentals back on');
// صلاحيات موظف: سارة ترفع بس في الكهرباء والماء
await page.waitForSelector('[data-perm]');
await page.click('[data-perm]');
await page.click('[data-preset=entry]');
await page.check('#stf input[name=scope][value=some]');
await page.check('#stf input[name=sv][value=utilities]');
await shot('14b-perms');
await page.click('[data-save]');
await page.waitForTimeout(800);
{
  const r = await db.query("select m.role, m.perms from members m join auth.users u on u.id = m.user_id where u.email = 'sara@test.om'");
  ok(r.rows[0].perms.upload === true && r.rows[0].perms.services.join() === 'utilities' && r.rows[0].role === 'editor', 'owner set employee permissions');
}
await p2.reload();
await p2.waitForSelector('.hero');
await p2.waitForTimeout(800);
ok(!!(await p2.$('.nav .fab')), 'employee now has upload button');
const kinds2 = await db.query("select count(*)::int n from documents where kind in ('electricity','water') and workspace_id = $1", [W1]);
await p2.click('[data-nav=docs]');
await p2.waitForSelector('#q');
ok((await p2.$$('.row[data-doc]')).length === kinds2.rows[0].n, 'employee sees only allowed services');
await p2.screenshot({ path: `${OUT}/14c-employee.png` });
// رقم الواتساب
await page.evaluate(() => { window.DAFTAR_CONFIG.WA_NUMBER = '96800000000'; });
await page.click('[data-nav=more]');
await page.waitForSelector('#waph');
await page.fill('#waph', '٩١٢٣٤٥٦٧');
await page.click('#waf button[type=submit]');
await page.waitForSelector('#wabox .banner');
{
  const r = await db.query('select phone from wa_codes');
  ok(r.rows.length === 1 && r.rows[0].phone === '96891234567', 'whatsapp number entered in app is saved with its code');
}
// نفس الربط لأرقام السعودية والإمارات وقطر والكويت (كل واحد يكتب رقمه بطريقته المحلية)
for (const [cc, typed, want] of [['966', '0501234567', '966501234567'], ['971', '+971 50 123 4567', '971501234567'], ['974', '33123456', '97433123456'], ['965', '٥١٢٣٤٥٦٧', '96551234567']]) {
  await page.selectOption('#wacc', cc);
  await page.fill('#waph', typed);
  await page.click('#waf button[type=submit]');
  await page.waitForFunction((w) => (document.querySelector('#wabox .banner') || {}).textContent?.includes(w), want);
  const r = await db.query('select phone from wa_codes');
  ok(r.rows.length === 1 && r.rows[0].phone === want, `whatsapp number ${typed} (+${cc}) saved as ${want}: got ${r.rows[0] && r.rows[0].phone}`);
}
await shot('14d-whatsapp');

// ---------- 12) الوضع الداكن والشاشة العريضة ----------
// ---------- 15) 5.0: Kaydly، اللغات، لوحة المدير ----------
ok(await page.evaluate(() => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar'), 'arabic phone stays Arabic RTL');
ok((await page.textContent('.brandmark')).includes('Bills Center'), 'new brand name shows');
await db.query("insert into public.platform_admins (user_id) select id from auth.users where email = 'ali@test.om' on conflict do nothing");
await page.click('[data-nav=home]');
await page.click('[data-nav=more]');
await page.waitForSelector('.actions-row [data-nav=admin]');
await page.click('.actions-row [data-nav=admin]');
await page.waitForSelector('.gauge');
ok((await page.$$('.gauge')).length === 3 && (await page.$$('.kpi')).length === 5, 'admin dashboard shows capacity gauges and KPIs');
ok(!(await page.textContent('#main')).includes('sara@test.om'), 'admin dashboard shows no user emails');
await shot('17-admin');
await page.click('[data-nav=more]');
await page.waitForSelector('[data-act=lang]');
await page.click('.actions-row [data-act=lang]');
await page.waitForSelector('.lang-grid');
ok((await page.$$('.lang-grid [data-l]')).length >= 40, 'language picker lists 40+ languages');
await shot('18-languages');
await page.click('#sheet [data-x]');

// ---------- 16) 5.1 الخليج: أسعار بعملة البلد، والتاريخ الهجري ----------
await page.waitForSelector('.plans .plan-price');
const pp = await page.$$eval('.plans .plan-price', (els) => els.map((e) => e.textContent));
ok(pp.some((t) => t.includes('6.900') && t.includes('ر.ع')), 'Omani user sees plan prices in rials: ' + pp.join(' | '));
ok(await page.$('[data-act=hijri]') !== null, 'settings has a Hijri date switch');
await page.click('[data-act=hijri]');
await page.waitForSelector('#nav'); await page.waitForTimeout(800);
await page.click('[data-nav=docs]'); await page.waitForSelector('.hijri');
ok(/هـ/.test(await page.textContent('.hijri')), 'Hijri date shows next to Gregorian after switching it on');
await page.click('[data-nav=more]'); await page.click('[data-act=hijri]');
await page.waitForSelector('#nav'); await page.waitForTimeout(800);
await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=lang]');
const ctxS = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar-SA' });
const ps = await ctxS.newPage();
await ps.goto(BASE + 'about.html'); await ps.waitForSelector('#plans .plan');
const sp = await ps.$$eval('#plans .price', (els) => els.map((e) => e.textContent));
ok(sp.some((t) => /65/.test(t) && t.includes('ر.س')) && !sp.some((t) => t.includes('$')), 'Saudi visitor sees prices in SAR: ' + sp.join(' | '));
ok((await ps.textContent('#gulf')).includes('2027') && (await ps.textContent('#trial')).includes('14'), 'landing page has the Gulf section and 14-day trial');
await ps.screenshot({ path: `${OUT}/24-about-sa.png`, fullPage: false });
await ps.goto(BASE); await ps.waitForSelector('#login, .hero, input[type=email]');
ok(await ps.evaluate(() => { try { return localStorage.getItem('kaydly.hijri') === null; } catch (e) { return false; } }), 'Saudi visitor has no stored Hijri choice (defaults on for SAR)');
await ctxS.close();

const ctxE = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-US' });
const pe = await ctxE.newPage();
pe.on('pageerror', (e) => errors.push('en: ' + e.message));
await pe.goto(BASE); await pe.waitForSelector('#em');
ok(await pe.evaluate(() => document.documentElement.dir === 'ltr' && document.documentElement.lang === 'en'), 'english phone gets English LTR');
const lt = await pe.textContent('.login-card');
ok(/Bills Center/.test(lt) && !/[\u0621-\u064A]/.test(lt), 'login screen fully English: ' + lt.replace(/\s+/g, ' ').slice(0, 90));
await pe.screenshot({ path: `${OUT}/19-login-en.png` });
await pe.fill('#em', 'ali@test.om'); await pe.click('button[type=submit]'); await pe.fill('#code', '123456');
await pe.waitForSelector('.hero');
const nt = await pe.textContent('#nav');
ok(!/[\u0621-\u064A]/.test(nt), 'app navigation fully English: ' + nt.replace(/\s+/g, ' '));
await pe.screenshot({ path: `${OUT}/20-home-en.png` });
await pe.click('[data-nav=more]'); await pe.waitForSelector('.actions-row');
const mt = await pe.$eval('#main', (e) => e.innerText);
// العربي الباقي لازم يكون بيانات المستخدم نفسه (اسم المساحة والتصنيفات والأسماء)، مو نصوص التطبيق
const CAT = new Set(JSON.parse(fs.readFileSync(new URL('../../web/i18n/catalog.json', import.meta.url))).s);
const userCats = new Set((await db.query('select name from categories')).rows.map((r) => r.name));
const arLeft = mt.split('\n').map((x) => x.trim()).filter((x) => CAT.has(x) && !userCats.has(x));
ok(arLeft.length === 0 && !/اختر|خطتك|موظف/.test(mt), 'settings screen: no untranslated app text left: ' + arLeft.slice(0, 8).join(' | '));
await pe.screenshot({ path: `${OUT}/21-settings-en.png`, fullPage: true });
await pe.goto(BASE + '?lang=zh'); await pe.waitForSelector('.hero');
ok(await pe.evaluate(() => document.documentElement.lang === 'zh') && !/[\u0621-\u064A]/.test(await pe.textContent('#nav')), 'Chinese loads from link ?lang=zh');
await pe.screenshot({ path: `${OUT}/22-home-zh.png` });
await pe.goto(BASE + 'about.html?lang=ur'); await pe.waitForSelector('#plans .plan');
ok(await pe.evaluate(() => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ur'), 'Urdu public page is RTL');
await pe.goto(BASE + 'about.html?lang=es'); await pe.waitForSelector('#plans .plan');
const ab = await pe.$eval('body', (e) => e.innerText);
ok((ab.match(/[\u0621-\u064A]+/g) || []).length === 0, 'Spanish public page has no Arabic left');
await pe.screenshot({ path: `${OUT}/23-about-es.png` });
await ctxE.close();
const tr = await db.query("select trial_until - created_at as d from public.workspaces where trial_until is not null order by created_at desc limit 1");
ok(!tr.rows.length || (tr.rows[0].d.days >= 13 && tr.rows[0].d.days <= 14), 'new trials are 14 days');

await page.click('[data-nav=more]');
await page.click('[data-act=theme]'); await page.click('[data-act=theme]');
await page.click('[data-nav=home]');
await shot('10-home-dark');
await page.setViewportSize({ width: 1280, height: 800 });
await shot('11-desktop');

ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 5).join(' | '));
fs.writeFileSync(`${OUT}/xlsx-path.txt`, fp);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

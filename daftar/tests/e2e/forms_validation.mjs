// P0.5: فحص النماذج: قيم فارغة، غلط، أرقام عربية، فواصل، نصوص طويلة، رموز HTML، ورمز دخول غلط.
// لكل حالة نسجل المتوقع والفعلي من المتصفح وقاعدة البيانات. بيانات وهمية بس. يحتاج ./start.sh شغّال.
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/';
const OUT = process.env.OUT || '/tmp/forms';
fs.mkdirSync(OUT + '/screens', { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const csvq = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
const rows = [];
let pass = 0, fail = 0;
const rec = (form, field, input, expected, actual, good, shot = '') => {
  rows.push([form, field, input, expected, actual, good ? 'PASS' : 'FAIL', shot]);
  if (good) pass++; else fail++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${form} / ${field} / ${input}: ${actual}`);
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const page = await ctx.newPage();
const dialogs = []; page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
const errs = []; page.on('pageerror', (e) => errs.push(String(e.message)));
const invalid = (sel) => page.$eval(sel, (e) => !e.checkValidity());

// --- الدخول
await page.goto(BASE); await page.waitForSelector('#em');
await page.fill('#em', ''); await page.click('button[type=submit]'); await sleep(400);
rec('الدخول', 'البريد', '(فارغ)', 'ما يرسل الرمز', (await page.$('#code')) ? 'انرسل' : 'ما انرسل (المتصفح رفض)', !(await page.$('#code')) && await invalid('#em'));
await page.fill('#em', 'abc'); await page.click('button[type=submit]'); await sleep(400);
rec('الدخول', 'البريد', 'abc', 'مرفوض', (await page.$('#code')) ? 'انقبل' : 'مرفوض', !(await page.$('#code')));
await page.fill('#em', 'forms5@test.om'); await page.click('button[type=submit]'); await page.waitForSelector('#code');
await page.fill('#code', '000000'); await sleep(1500);
const inAfterBad = !!(await page.$('#wsn, .hero'));
rec('الدخول', 'الرمز', '000000 (غلط)', 'رسالة خطأ، ما يدخل', inAfterBad ? 'دخل!' : 'ما دخل: ' + ((await page.textContent('body')).match(/(غير صحيح|انتهى|خطأ|غلط)[^\n]{0,40}/) || ['بدون رسالة'])[0], !inAfterBad);
await page.screenshot({ path: OUT + '/screens/login-bad-code.png' });
await page.fill('#code', ''); await page.fill('#code', '123456'); await page.waitForSelector('#wsn', { timeout: 15000 });

// --- اسم المساحة
await page.fill('#wsn', '   '); await page.click('#ob button[type=submit]'); await sleep(700);
const wsCreated = (await db.query("select count(*)::int n from workspaces w join members m on m.workspace_id = w.id join auth.users u on u.id = m.user_id where u.email = 'forms5@test.om'")).rows[0].n;
rec('إنشاء مساحة', 'الاسم', '(مسافات بس)', 'ما تنشأ مساحة', wsCreated ? `انشأت مساحة اسمها فاضي` : 'ما انشأت', wsCreated === 0, 'ws-blank.png');
await page.screenshot({ path: OUT + '/screens/ws-blank.png' });
if (wsCreated) { await page.goto(BASE); await sleep(1500); }
if (await page.$('#wsn')) {
  await page.fill('#wsn', 'x'.repeat(200));
  const len = await page.$eval('#wsn', (e) => e.value.length);
  rec('إنشاء مساحة', 'الاسم', '200 حرف', 'ينقص لـ 80', `${len} حرف`, len === 80);
  await page.fill('#wsn', 'مساحة النماذج'); await page.click('#ob button[type=submit]');
}
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
const WS = (await db.query("select id from workspaces where name = 'مساحة النماذج'")).rows[0].id;
await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);

// --- مستند يدوي
const manual = async () => {
  await page.goto(BASE); await page.waitForSelector('.hero');
  let b = page.locator('[data-act=manual]:visible').first();
  if (!(await b.count())) { await page.locator('[data-nav=docs]:visible').first().click().catch(() => {}); await sleep(500); b = page.locator('[data-act=manual]:visible').first(); }
  await b.click(); await page.waitForSelector('#df');
};
const lastDoc = async () => (await db.query('select * from documents where workspace_id = $1 order by created_at desc limit 1', [WS])).rows[0];
const countDocs = async () => (await db.query('select count(*)::int n from documents where workspace_id = $1', [WS])).rows[0].n;
const saveWith = async (vals) => {
  await manual();
  for (const [k, v] of Object.entries(vals)) await page.fill(`#df [name=${k}]`, v);
  const n0 = await countDocs();
  await page.click('[data-save]'); await sleep(1200);
  const n1 = await countDocs();
  const err = (await page.$('#derr')) ? (await page.textContent('#derr')).trim() : '';
  const open = !!(await page.$('#sheet #df'));
  return { saved: n1 > n0, doc: n1 > n0 ? await lastDoc() : null, err, open };
};
let r = await saveWith({ party: 'أرقام عربية', amount: '١٢٫٥٠٠' });
rec('مستند يدوي', 'المبلغ', '١٢٫٥٠٠ (أرقام عربية)', 'ينحفظ 12.5', r.doc ? String(+r.doc.amount) : 'ما انحفظ', r.doc && +r.doc.amount === 12.5);
r = await saveWith({ party: 'فواصل', amount: '1,234.5' });
rec('مستند يدوي', 'المبلغ', '1,234.5', 'ينحفظ 1234.5', r.doc ? String(+r.doc.amount) : 'ما انحفظ', r.doc && +r.doc.amount === 1234.5);
r = await saveWith({ party: 'مبلغ غلط', amount: 'abc' });
rec('مستند يدوي', 'المبلغ', 'abc', 'رسالة خطأ وما ينحفظ مبلغ غلط', r.saved ? `انحفظ بمبلغ ${r.doc.amount}${r.err ? ' + ' + r.err : ' بدون أي تنبيه'}` : `ما انحفظ: ${r.err || '(بدون رسالة)'}`, !r.saved && !!r.err, 'amount-abc.png');
await page.screenshot({ path: OUT + '/screens/amount-abc.png' });
r = await saveWith({ party: '<img src=x onerror=alert(1)>', amount: '5' });
await page.goto(BASE); await page.waitForSelector('.hero');
const xssSaved = (await db.query("select count(*)::int n from documents where workspace_id = $1 and party = '<img src=x onerror=alert(1)>'", [WS])).rows[0].n;
const shownRaw = (await page.evaluate(() => document.body.innerText)).includes('<img src=x onerror=alert(1)>');
const injected = await page.$$eval('img[src="x"]', (x) => x.length);
await page.screenshot({ path: OUT + '/screens/xss-as-text.png' });
rec('مستند يدوي', 'الجهة', '<img src=x onerror=alert(1)>', 'ينحفظ وينعرض كنص، ولا يشتغل', `محفوظ: ${xssSaved}، ظاهر كنص في الرئيسية: ${shownRaw}، عناصر img مزروعة: ${injected}، نوافذ alert: ${dialogs.filter((m) => m === '1').length}`, xssSaved === 1 && injected === 0 && !dialogs.includes('1'), 'xss-as-text.png');
r = await saveWith({ party: 'م'.repeat(3000), amount: '1' });
rec('مستند يدوي', 'الجهة', '3000 حرف', 'الحقل ما يقبل أكثر من حد قاعدة البيانات (120)، وما يطلع خطأ تقني', r.doc ? `انحفظ ${r.doc.party.length} حرف` : `ما انحفظ: ${r.err}`, !!r.doc && r.doc.party.length <= 120 && !/violates|constraint/.test(r.err));
const lens = await (async () => { await manual(); return page.$$eval('#df input[name], #df textarea[name]', (es) => es.map((e) => e.name + ':' + (e.maxLength > 0 ? e.maxLength : '-'))); })();
rec('مستند يدوي', 'حدود الطول', '(فحص الحقول)', 'الحقول النصية لها نفس حد قاعدة البيانات', lens.join(' '), ['party:120', 'doc_no:60', 'vat_no:30', 'description:200'].every((x) => lens.includes(x)));
r = await saveWith({ party: 'سالب', amount: '-5' });
rec('مستند يدوي', 'المبلغ', '-5', 'ينقبل (إشعار دائن أو استرداد) أو يرفض برسالة', r.doc ? `انحفظ ${+r.doc.amount}` : `ما انحفظ: ${r.err}`, !!r.doc || !!r.err);

// --- عقار ووحدة
await page.goto(BASE); await page.waitForSelector('.hero');
let pb = page.locator('[data-nav=props]:visible').first();
if (!(await pb.count())) { await page.locator('[data-nav=more]:visible').first().click(); await sleep(300); pb = page.locator('[data-nav=props]:visible').first(); }
await pb.click(); await sleep(600);
const addProp = page.locator('[data-act=addp]:visible').first();
if (await addProp.count()) {
  await addProp.click(); await page.waitForSelector('#sheet [name=name]');
  await page.fill('#sheet [name=name]', ''); const n0 = (await db.query('select count(*)::int n from properties where workspace_id = $1', [WS])).rows[0].n;
  await page.locator('#sheet [data-s]').first().click(); await sleep(700);
  const n1 = (await db.query('select count(*)::int n from properties where workspace_id = $1', [WS])).rows[0].n;
  rec('عقار جديد', 'الاسم', '(فارغ)', 'ما ينحفظ', n1 > n0 ? 'انحفظ' : 'ما انحفظ', n1 === n0);
} else rec('عقار جديد', 'الاسم', '(فارغ)', 'ما ينحفظ', 'ما لقيت زر إضافة عقار', false);

// --- دعوة موظف
await page.goto(BASE); await page.waitForSelector('.hero');
await page.locator('[data-nav=more]:visible').first().click(); await sleep(400);
const team = page.locator('[data-act=addstaff]:visible').first();
if (await team.count()) {
  await team.click(); await sleep(600);
  const inv = page.locator('[data-act=invite]:visible, [data-act=newinv]:visible').first(); if (await inv.count()) { await inv.click(); await sleep(500); }
  if (await page.$('#sheet [name=email]')) {
    await page.fill('#sheet [name=dname]', 'أحمد').catch(() => {}); await page.fill('#sheet [name=email]', 'not-an-email');
    await page.locator('#sheet [data-save]').first().click(); await sleep(900);
    const n = (await db.query("select count(*)::int n from invites where workspace_id = $1 and email = 'not-an-email'", [WS])).rows[0].n;
    rec('دعوة موظف', 'البريد', 'not-an-email', 'مرفوض', n ? 'انحفظت دعوة' : 'مرفوض', n === 0);
  } else rec('دعوة موظف', 'البريد', 'not-an-email', 'مرفوض', 'ما لقيت نموذج الدعوة', false);
} else rec('دعوة موظف', 'البريد', 'not-an-email', 'مرفوض', 'ما لقيت زر الفريق', false);

rec('عام', 'أخطاء الصفحة', '(كل الجولة)', 'صفر', errs.length ? errs.slice(0, 3).join(' | ') : 'صفر', errs.length === 0);
fs.writeFileSync(OUT + '/forms-validation-matrix.csv', '\ufeff' + [['Form', 'Field', 'Input', 'Expected', 'Actual', 'Status', 'Evidence']].concat(rows).map((r) => r.map(csvq).join(',')).join('\r\n'));
await browser.close(); await db.end();
console.log(`FORMS pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);

// P0.6 (5.3.6): لو الشاشة انعادت من تحديث خادم والمستخدم واقف في حقل فاضي، التركيز يبقى في الحقل والكتابة ما تضيع.
// (اكتشفناها لما خطوة ربط الواتساب في e2e.mjs فشلت مرتين: الصفحة انعادت بين الضغط على الحقل وأول حرف)
// التحديث هنا حقيقي: فتح «الإعدادات» يطلب الأعضاء من الخادم، ولما يرد تنعاد الشاشة. نأخر رد الخادم ثانية ونص (page.route)
// عشان نضمن إن المستخدم يضغط على الحقل قبل الرد ويكتب بعده.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' })).newPage();
await page.goto(BASE); await page.waitForSelector('#em'); await page.fill('#em', `focus${Date.now()}@test.om`); await page.click('button[type=submit]'); await page.fill('#code', '123456');
await page.waitForSelector('#wsn'); await page.fill('#wsn', 'تركيز'); await page.click('#ob button[type=submit]');
await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
let hold = false;
await page.route(/\/rest\/v1\/members/, async (r) => { if (hold) await new Promise((x) => setTimeout(x, 1500)); r.continue(); });
const openMore = async () => { await page.click('[data-nav=home]').catch(() => {}); await page.waitForSelector('.hero'); hold = true; await page.click('[data-nav=more]'); await page.waitForSelector('#waph'); };
const settle = async () => { await page.waitForResponse(/\/rest\/v1\/members/, { timeout: 10000 }).catch(() => {}); await page.waitForTimeout(400); hold = false; };
// 1) المستخدم يضغط على الحقل الفاضي، الشاشة تنعاد لما يرد الخادم، وبعدين يكتب
await openMore(); await page.focus('#waph'); await settle();
await page.keyboard.type('91234567');
const v1 = await page.inputValue('#waph');
ok(v1 === '91234567', `empty focused field keeps focus across a server re-render; typed text lands in it (${JSON.stringify(v1)})`);
// 2) نص مكتوب جزئياً قبل الرد + إعادة رسم + كمل الكتابة (كان شغال قبل؛ نتأكد ما خربناه)
await openMore(); await page.focus('#waph'); await page.keyboard.type('9123'); await settle();
await page.keyboard.type('4567');
const v2 = await page.inputValue('#waph');
ok(v2 === '91234567', `partly typed text survives a re-render and typing continues (${JSON.stringify(v2)})`);
// 3) ما نسرق التركيز: لو المستخدم مو في أي حقل، إعادة الرسم ما تحط التركيز في حقل
await openMore(); await page.evaluate(() => document.activeElement && document.activeElement.blur()); await settle();
ok(await page.evaluate(() => !document.activeElement || document.activeElement === document.body || !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)), 'no field steals focus when the user was not in one');
// 4) 5.3.6 (لقيناها في قياس الأداء): كتابة في البحث ثم الانتقال لشاشة ثانية قبل ربع ثانية = ما فيه خطأ في الصفحة
//   (قبل: «Cannot read properties of null (reading 'focus')» لأن خانة البحث راحت)
const perr = []; page.on('pageerror', (e) => perr.push(e.message));
await page.click('[data-nav=docs]'); await page.waitForSelector('#q');
await page.fill('#q', 'بحث'); await page.click('[data-nav=home]'); await page.waitForTimeout(700);
ok(perr.length === 0 && !!(await page.$('.hero')), `search then leaving the screen within 250ms: no page error (${JSON.stringify(perr)})`);
await browser.close();
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);

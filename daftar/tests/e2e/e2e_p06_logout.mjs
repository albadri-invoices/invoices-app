// 5.3.6 (مراجعة مستقلة R2/R3/R7): «اطلع من كل الأجهزة» برمز دخول منتهي: ما تطلع رسالة نجاح إلا لو الخادم ألغى فعلاً
//   أ) الرمز منتهي ورمز التجديد صالح: التطبيق يجدد بنفسه ثم يطلب الخروج برمز صالح، والخادم يسجل خروج «global» صالح
//   ب) الرمز منتهي والتجديد يفشل (503): ما فيه رسالة نجاح، تطلع رسالة الفشل
// الخادم الوهمي يرفض الرمز المنتهي بـ403 مثل GoTrue ويسجل كل محاولة خروج (/_test/logouts). يحتاج ./start.sh. بيانات وهمية فقط
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p06-logout';
fs.mkdirSync(OUT, { recursive: true });
const SECRET = 'super-secret-jwt-token-for-local-tests-only-0123456789';
const sign = (c) => { const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), p = Buffer.from(JSON.stringify(c)).toString('base64url'); return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url')}`; };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const body = () => page.textContent('body');
const logouts = async (clear) => (await fetch(UP + '/_test/logouts', { method: clear ? 'POST' : 'GET' })).json();
async function loginFresh(email) {
  await page.goto(BASE); await sleep(800);
  if (!(await page.$('#em'))) { await page.evaluate(() => localStorage.clear()); await page.goto(BASE); }
  await page.waitForSelector('#em', { timeout: 15000 }); await page.fill('#em', email); await page.click('button[type=submit]');
  await page.waitForSelector('#code'); await page.fill('#code', '123456');
  await page.waitForSelector('.hero, #wsn', { timeout: 20000 });
  // مساحة جديدة لو أول مرة
  if (await page.$('#wsn')) { await page.fill('#wsn', 'مساحة ' + tag); await page.click('#ob button[type=submit]'); await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); }
  await page.waitForSelector('[data-nav=more]', { timeout: 20000 });
}
const KEY = () => page.evaluate(() => Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k)));
const uidNow = async () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).user.id, await KEY());
const expNow = async () => page.evaluate((k) => { const t = JSON.parse(localStorage.getItem(k)).access_token; return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp; }, await KEY());
async function clickAll(ms) {
  await page.click('[data-nav=more]'); await page.waitForSelector('[data-act=signoutall]', { timeout: 10000 });
  let t = '';
  await page.evaluate(() => document.querySelector('[data-act=signoutall]').click());
  for (let i = 0; i < ms / 200; i++) { t += ' ' + (await body()); await sleep(200); }
  return t;
}
// الحساب short- رمزه يعيش 100 ثانية. التجديد (من المكتبة) نأخره، فالجهاز يبقى برمز منتهي لما المستخدم يضغط (مثل جهاز صحى من النوم)
// أ) التجديد بطيء بس يشتغل: الخروج من كل الأجهزة لازم يوصل الخادم برمز صالح قبل رسالة النجاح
// تجديد المكتبة نفسها (يحمل ترويسة x-client-info) يعلق؛ أي تجديد ثاني يمشي عادي
await page.route('**/auth/v1/token?grant_type=refresh_token**', async (r) => { if (r.request().headers()['x-client-info']) { await sleep(60000); return r.abort().catch(() => {}); } await r.continue().catch(() => {}); });
await loginFresh(`short-a-${tag}@test.om`);
const uidA = await uidNow();
for (let i = 0; i < 260 && (await expNow()) > Date.now() / 1000 - 1; i++) await sleep(500);
ok((await expNow()) < Date.now() / 1000, 'the access token on the device is expired before the tap');
await logouts(true);
const ta = await clickAll(26000);
const la = await logouts();
await page.unroute('**/auth/v1/token?grant_type=refresh_token**');
await page.screenshot({ path: `${OUT}/a-expired-slow-refresh.png` }).catch(() => {});
const goodA = la.some((x) => x.scope === 'global' && x.valid && x.sub === uidA);
console.log('NOTE a logouts=' + JSON.stringify(la.map((x) => ({ s: x.scope, v: x.valid }))) + ' success=' + ta.includes('طلعت من كل الأجهزة ✓'));
ok(!ta.includes('طلعت من كل الأجهزة ✓') || goodA, 'A: the success message only appears if the server received a VALID global logout');
ok(goodA && ta.includes('طلعت من كل الأجهزة ✓'), 'A: with an expired token the app renews it itself and the global logout really happens');
// ب) التجديد يفشل (الخادم 503 متوقف): ما فيه رسالة نجاح، تطلع رسالة الفشل
await loginFresh(`short-b-${tag}@test.om`);
await page.route('**/auth/v1/token?grant_type=refresh_token**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"msg":"down"}' }));
for (let i = 0; i < 260 && (await expNow()) > Date.now() / 1000 - 1; i++) await sleep(500);
await logouts(true);
const tb = await clickAll(10000);
const lb = await logouts();
await page.unroute('**/auth/v1/token?grant_type=refresh_token**');
await page.screenshot({ path: `${OUT}/b-expired-refresh-fails.png` }).catch(() => {});
console.log('NOTE b logouts=' + JSON.stringify(lb.map((x) => ({ s: x.scope, v: x.valid }))));
ok(!tb.includes('طلعت من كل الأجهزة ✓'), 'B: expired token and renewal failing: NO false "signed out of all devices" message');
ok(tb.includes('ما قدرنا نطلّعك من الأجهزة الثانية'), 'B: the failure message is shown instead');
// ج) (R7: طلب «كل الأجهزة» وقت خروج عادي) ما له طريق من الواجهة: زر الخروج يشيل القائمة فوراً. الإصلاح في الكود ومراجعته بالقراءة
ok(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);

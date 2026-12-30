// اختبارات انحدار P0.6-04 (نسخة 5.3.6): الخروج والدخول المتداخل، والنتائج المتأخرة بعد تبديل الحساب أو المساحة، والتبويبين،
// ورسالة «طلعت من كل الأجهزة» الكاذبة. متصفح بحجم جوال، والخادم الوهمي يأخّر طلبات محددة عمداً (page.route).
// يحتاج: ./start.sh شغّال. بيانات وهمية فقط
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/e2e-p06-session';
fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('ok   ' + msg); } else { fail++; console.log('FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const otp = async (email) => { await fetch(UP + '/auth/v1/otp', { method: 'POST', body: JSON.stringify({ email }) }); const j = await (await fetch(UP + '/auth/v1/verify', { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) })).json(); return j.user.id; };
// مستخدم بمساحة ومستند باسم مميز (عشان نعرف بيانات مين معروضة)
async function seedUser(name, wsNames) {
  const email = `${name}-${tag}@test.om`, uid = await otp(email), out = { email, uid, ws: [] };
  for (const wn of wsNames) {
    const ws = (await db.query("insert into workspaces (name, created_by, trial_until) values ($1, $2, now() + interval '14 days') returning id", [wn, uid])).rows[0].id;
    await db.query("insert into members (workspace_id, user_id, role, email) values ($1, $2, 'owner', $3)", [ws, uid, email]);
    await db.query("insert into categories (workspace_id, name, kind) select $1, 'عام', 'invoice' where false", [ws]).catch(() => {});
    await db.query("insert into documents (workspace_id, kind, doc_no, party, description, amount, currency, doc_date, currency_confirmed) values ($1, 'invoice', $2, $3, $3, 10, 'OMR', '2026-12-01', true)", [ws, 'DOC-' + wn, 'مورد ' + wn]);
    out.ws.push({ id: ws, name: wn, marker: 'مورد ' + wn });
  }
  return out;
}
const A = await seedUser('p6a', [`A1-${tag}`, `A2-${tag}`]);
const B = await seedUser('p6b', [`B1-${tag}`]);
ok(A.ws.length === 2 && B.ws.length === 1, 'two users with marked documents (A has two workspaces)');

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
let page = await ctx.newPage();
const errors = [];
const hook = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept()); };
hook(page);
const body = (p = page) => p.textContent('body');
const login = async (email, p = page) => { await p.waitForSelector('#em', { timeout: 15000 }); await p.fill('#em', email); await p.click('button[type=submit]'); await p.waitForSelector('#code'); await p.fill('#code', '123456'); };
const openMore = async (p = page) => { await p.click('[data-nav=more]'); await p.waitForSelector('[data-act=logout]'); };
const clickLogout = async (p = page) => { if (await p.$('#em')) return; await openMore(p); await p.click('[data-act=logout]'); };
// يرجّع الصفحة لحالة معروفة: المستخدم u داخل (عشان فشل حالة ما يوقف الحالات اللي بعدها)
const as = async (u, p = page) => {
  if (!(await p.$('#em')) && !(await p.$('[data-nav=more]'))) { await p.goto(BASE); await sleep(1500); }
  if (await p.$('[data-nav=more]')) { if ((await body(p)).includes(u.ws[0].marker) || (await body(p)).includes(u.ws[1] ? u.ws[1].marker : '\u0000')) return; await clickLogout(p); }
  await p.waitForSelector('#em', { timeout: 15000 }); await login(u.email, p); await waitText(u.ws[0].marker, 10000, p);
};
const waitText = async (t, ms = 15000, p = page) => { for (let i = 0; i < ms; i += 250) { if ((await body(p)).includes(t)) return true; await sleep(250); } return false; };
const storedUid = (p = page) => p.evaluate(() => { for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token$/.test(k)) { try { return JSON.parse(localStorage.getItem(k)).user.id; } catch (e) { return 'bad'; } } return null; });
const shot = (n, p = page) => p.screenshot({ path: `${OUT}/${n}.png` }).catch(() => {});

await page.goto(BASE);
// 1) خروج A بطيء (الخادم يرد بعد 6 ثواني) و B يدخل قبل ما يخلص: جلسة B تبقى، وبعد التحديث B نفسه
await login(A.email); ok(await waitText(A.ws[0].marker), 'A logged in and sees A data');
await page.route('**/auth/v1/logout**', async (r) => { await sleep(6000); await r.continue(); });
await clickLogout();
await page.waitForSelector('#em', { timeout: 5000 });
await login(B.email);
const bIn = await waitText(B.ws[0].marker, 10000);
await sleep(7000); // رد خروج A المتأخر يوصل هنا
const b1 = await body(), su1 = await storedUid();
await page.reload(); await sleep(2500);
const b2 = await body(), su2 = await storedUid();
await shot('01-slow-logout-then-B');
ok(bIn && b1.includes(B.ws[0].marker) && !b1.includes('انتهت الجلسة') && su1 === B.uid && su2 === B.uid && b2.includes(B.ws[0].marker) && !b2.includes(A.ws[0].marker),
  `slow logout of A while B logs in: B's session survives A's late logout reply (stored ${su1 === B.uid ? 'B' : su1}, after reload ${su2 === B.uid ? 'B' : su2}), no expiry toast, no A data`);
await page.unroute('**/auth/v1/logout**');
await as(B);

// 2) خروج B يفشل (500 بعد 4 ثواني) و A يدخل قبل الرد: جلسة A ما تنمسح
await page.route('**/auth/v1/logout**', async (r) => { await sleep(4000); await r.fulfill({ status: 500, contentType: 'application/json', body: '{"msg":"boom"}' }); });
await clickLogout(); await page.waitForSelector('#em', { timeout: 5000 });
await login(A.email);
const aIn = await waitText(A.ws[0].marker, 10000);
await sleep(5500);
const su3 = await storedUid(); await page.reload(); await sleep(2500); const b3 = await body();
await shot('02-failed-logout-then-A');
ok(aIn && su3 === A.uid && b3.includes(A.ws[0].marker) && !b3.includes(B.ws[0].marker), `failed logout of B (500, late) while A logs in: A's session is not removed (stored ${su3 === A.uid ? 'A' : su3}), A data after reload`);
await page.unroute('**/auth/v1/logout**');
await as(A);

// 3) A ← B ← A: كل واحد يشوف بياناته بس
const seen = [];
for (const u of [B, A]) {
  await clickLogout(); await page.waitForSelector('#em', { timeout: 10000 }); await login(u.email);
  const mine = await waitText(u.ws[0].marker, 10000); const t = await body(); const other = u === A ? B : A;
  seen.push(mine && !other.ws.some((w) => t.includes(w.marker)));
}
ok(seen.every(Boolean), `A→B→A: each user sees only their own documents (${seen})`);

await as(A);
// 4) جواب المساعد متأخر بعد خروج A ودخول B: ما يظهر عند B
await page.route('**/functions/v1/ask**', async (r) => { await sleep(5000); await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ answer: `جواب-سري-لـA-${tag}`, refs: [] }) }); });
await page.evaluate(() => { location.hash = ''; });
await page.click('[data-nav=ask]').catch(() => {});
await page.waitForSelector('#askq', { timeout: 8000 }).catch(() => {});
const askBox = await page.$('#askq');
let askSent = false;
if (askBox) { await askBox.fill('كم المصاريف؟'); await page.keyboard.press('Enter'); askSent = true; }
await clickLogout(); await page.waitForSelector('#em', { timeout: 10000 }); await login(B.email); await waitText(B.ws[0].marker, 10000);
await page.click('[data-nav=ask]').catch(() => {});
await sleep(6000);
const b4 = await body(); await shot('04-late-ask');
ok(askSent && !b4.includes(`جواب-سري-لـA-${tag}`) && !b4.includes('كم المصاريف؟'), `late assistant answer for A after A→B switch is not shown to B (asked ${askSent})`);
await page.unroute('**/functions/v1/ask**');

// 5) تبديل سريع بين مساحتين: رد المساحة الأولى المتأخر ما يغطي على الثانية
await as(B); await clickLogout(); await page.waitForSelector('#em', { timeout: 10000 }); await login(A.email); await waitText(A.ws[0].marker, 10000);
let slowOnce = true;
await page.route('**/rest/v1/documents**', async (r) => { if (slowOnce && r.request().url().includes(A.ws[1].id)) { slowOnce = false; await sleep(5000); } await r.continue(); });
// نفس ضغطتين سريعتين على زرّي المساحتين (الدالة نفسها اللي يستدعيها الزر)
await openMore();
const switched = await page.evaluate(([w1, w0]) => { const b1 = document.querySelector(`[data-ws="${w1}"]`), b0 = document.querySelector(`[data-ws="${w0}"]`); if (!b1 || !b0) return false; b1.click(); b0.click(); return true; }, [A.ws[1].id, A.ws[0].id]);
await sleep(7000);
const b5 = await body(); await shot('05-rapid-ws-switch');
ok(switched && (b5.includes(A.ws[0].marker) && !b5.includes(A.ws[1].marker)), `rapid workspace switch A2→A1: the late A2 reply does not replace A1 (switch control found: ${switched})`);
await page.unroute('**/rest/v1/documents**');

await as(A);
// 6) تبويبين: خروج من الأول = الثاني يرجع لشاشة الدخول وما يبين بيانات
const p2 = await ctx.newPage(); hook(p2); await p2.goto(BASE); const t2 = await waitText(A.ws[0].marker, 10000, p2);
await clickLogout(); await page.waitForSelector('#em', { timeout: 10000 });
let p2out = false; for (let i = 0; i < 40; i++) { if (await p2.$('#em')) { p2out = true; break; } await sleep(250); }
const b6 = await body(p2); await shot('06-second-tab', p2);
ok(t2 && p2out && !b6.includes(A.ws[0].marker), `two tabs: logging out in one returns the other to the login screen without A data (${t2}/${p2out})`);
await p2.close();

// 7) «اطلع من كل الأجهزة» يفشل في الخادم: ما تطلع رسالة نجاح
await as(A);
await page.route('**/auth/v1/logout**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"msg":"boom"}' }));
await openMore();
const gl = await page.$('[data-act=signoutall]');
let t7 = '';
if (gl) { await page.evaluate(() => document.querySelector('[data-act=signoutall]').click()); for (let i = 0; i < 20; i++) { t7 += ' ' + (await body()); await sleep(200); } }
await shot('07-global-logout-fail');
ok(!!gl && !t7.includes('طلعت من كل الأجهزة ✓') && t7.includes('ما قدرنا نطلّعك من الأجهزة الثانية'), `global logout failing on the server: no false success message, the failure is shown (button ${!!gl})`);
await page.unroute('**/auth/v1/logout**');

ok(errors.length === 0, `no page errors (${errors.slice(0, 3).join(' | ')})`);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); await db.end();
process.exit(fail ? 1 : 0);

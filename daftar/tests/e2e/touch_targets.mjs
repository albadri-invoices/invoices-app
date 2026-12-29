// P0.5: منطقة اللمس في الجوال: كل زر صغير (chip) ورابط رجوع (crumbs) ارتفاعه 36 بكسل على الأقل
import { createRequire } from 'node:module';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = 'http://127.0.0.1:8090/';
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['Pixel 7'], locale: 'ar' }); const page = await ctx.newPage();
const email = process.env.EMAIL || 'touch5@test.om';
await page.goto(BASE); await page.waitForSelector('#em'); await page.fill('#em', email); await page.click('button[type=submit]'); await page.fill('#code', '123456');
await page.waitForSelector('#wsn, .hero');
if (await page.$('#wsn')) { await page.fill('#wsn', 'لمس'); await page.click('#ob button[type=submit]'); await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero'); }
const ws = (await db.query("select w.id from workspaces w join members m on m.workspace_id = w.id join auth.users u on u.id = m.user_id where u.email = $1 limit 1", [email])).rows[0].id;
await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [ws]);
if (!(await db.query('select 1 from properties where workspace_id = $1', [ws])).rows.length) {
  const p = (await db.query("insert into properties (workspace_id, name) values ($1, 'عمارة') returning id", [ws])).rows[0].id;
  await db.query("insert into units (workspace_id, property_id, name) values ($1, $2, 'شقة')", [ws, p]);
  await db.query("insert into documents (workspace_id, kind, doc_no, party, amount, currency, currency_confirmed, doc_date) values ($1, 'invoice', 'T-1', 'مورد', 10, 'USD', false, '2026-05-01')", [ws]);
}
const small = []; let checked = 0;
const scan = async (v) => { const r = await page.$$eval('.chip:not([disabled]), .crumbs button', (es) => es.filter((e) => e.offsetParent).map((e) => ({ t: e.textContent.trim().slice(0, 30), h: Math.round(e.getBoundingClientRect().height) })));
  checked += r.length; for (const x of r) if (x.h < 36) small.push(v + ': ' + x.t + ' ' + x.h + 'px'); };
const nav = async (v) => { await page.goto(BASE); await page.waitForSelector('.hero'); await page.waitForTimeout(400); let x = page.locator(`[data-nav=${v}]:visible`).first(); if (!(await x.count())) { await page.locator('[data-nav=more]:visible').first().click(); await page.waitForTimeout(300); x = page.locator(`[data-nav=${v}]:visible`).first(); } if (!(await x.count())) return false; await x.click(); await page.waitForTimeout(700); };
await page.goto(BASE); await page.waitForSelector('.hero'); await page.waitForTimeout(800); await scan('home');
await nav('docs'); await scan('docs');
await nav('props'); await scan('props');
await page.locator('[data-prop]').first().click(); await page.waitForTimeout(600); await scan('prop');
await page.locator('[data-unit]').first().click(); await page.waitForTimeout(600); await scan('unit');
if ((await nav('ask')) !== false) await scan('ask');
console.log(small.length ? small.join('\n') : '');
console.log(`TOUCH_TARGETS checked=${checked} small=${small.length}`);
await b.close(); await db.end(); process.exit(small.length ? 1 : 0);

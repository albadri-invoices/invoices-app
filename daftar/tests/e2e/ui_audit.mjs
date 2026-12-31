// فحص الواجهة الشامل (5.3.5، وتوسعة 5.3.6): كل شاشة، كل عنصر تفاعلي ظاهر، على جوال وكمبيوتر، بالعربي والإنجليزي.
// لكل عنصر: نضغطه (أو نكتب فيه) ونسجل شو صار: نافذة انفتحت، شاشة تغيّرت، تحميل ملف، تغيّر المحتوى، أو ولا شي.
// 5.3.6: الحالة تنكتب كما هي بدون أي تحويل (ولا خطأ ينشال من السجل)، وكل أخطاء الصفحة الخام تنحفظ في page-errors-raw.log.
//   جدول لكل عنصر (ui-elements-coverage.csv) بالأعمدة المطلوبة، و14 مقاس (منها 820x1180)، وتكبير 200%، وFirefox/WebKit لو موجودين.
// ثم فحص التجاوب على 14 مقاس: تمرير أفقي، عناصر طالعة برا الشاشة، أزرار تحت شريط التنقل، نصوص مقصوصة.
// يحتاج ./start.sh شغّال. بيانات وهمية بس. المخرجات: OUT/ui-controls-matrix.csv, responsive-tests.csv, صور.
import { createRequire } from 'node:module';
import pg from 'pg';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = 'http://127.0.0.1:8090/', UP = 'http://127.0.0.1:8090';
const OUT = process.env.OUT || '/tmp/ui-audit';
const SHOTS = OUT + '/screens'; fs.mkdirSync(SHOTS, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const csvq = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
const rows = [], resp = [], issues = [], elems = [], rawErrs = [];
const BROWSERS = [];
// أزرار ما نضغطها في الجولة العامة (تخرج أو تحذف أو تنهي الجلسة) — تنفحص لحالها في آخر السكربت
const SKIP = new Set(['logout', 'signoutall', 'delacc', 'qclear', 'qzdel', 'install']);

const browser = await chromium.launch();
const EMAIL = process.env.UI_EMAIL || `ui5-${Date.now().toString(36)}@test.om`; // 5.3.6: حساب جديد كل تشغيل (كان ثابت فيفشل لو انشغل الفحص مرتين على نفس القاعدة)

const WSNAME = 'مساحة فحص الواجهة ' + EMAIL.slice(4, 10); // 5.3.6: اسم مساحة لكل تشغيل
async function setup() {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar' });
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.waitForSelector('#em'); await page.fill('#em', EMAIL); await page.click('button[type=submit]'); await page.fill('#code', '123456');
  await page.waitForSelector('#wsn'); await page.fill('#wsn', WSNAME); await page.click('#ob button[type=submit]');
  await page.waitForSelector('.svc-grid'); await page.click('#svf button[type=submit]'); await page.waitForSelector('.hero');
  const WS = (await db.query("select id from workspaces where name = $1", [WSNAME])).rows[0].id;
  const UID = (await db.query('select id from auth.users where email = $1', [EMAIL])).rows[0].id;
  await db.query("update workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);
  await db.query('insert into platform_admins (user_id) values ($1) on conflict do nothing', [UID]);
  const P = (await db.query("insert into properties (workspace_id, name) values ($1, 'عمارة الواجهة') returning id", [WS])).rows[0].id;
  const U = (await db.query("insert into units (workspace_id, property_id, name, elec_account) values ($1, $2, 'شقة 1', 'E-UI') returning id", [WS, P])).rows[0].id;
  const ins = (o) => db.query(`insert into documents (workspace_id, ${Object.keys(o).join(',')}) values ($1, ${Object.keys(o).map((_, i) => '$' + (i + 2)).join(',')}) returning id`, [WS, ...Object.values(o)]);
  await ins({ kind: 'invoice', doc_no: 'UI-1', party: 'مورد طويل الاسم جداً للتجربة شركة المنتجات والخدمات المتحدة', amount: 105.5, vat_amount: 5.025, currency: 'OMR', currency_confirmed: true, doc_date: '2026-12-10' });
  await ins({ kind: 'invoice', doc_no: 'UI-2', party: 'Supplier EN', amount: 300, currency: 'USD', currency_confirmed: false, doc_date: '2026-12-11' });
  await ins({ kind: 'electricity', account_no: 'E-UI', bill_month: '2026-11-01', amount: 22.3, unit_id: U, party: 'الكهرباء' });
  await ins({ kind: 'lease', contract_no: 'L-UI', tenant: 'مستأجر', start_date: '2026-01-01', end_date: '2026-12-31', monthly_rent: 150, unit_id: U });
  await ins({ kind: 'receipt', service: 'rent', contract_no: 'L-UI', tenant: 'مستأجر', paid_amount: 150, doc_date: '2026-01-05', unit_id: U });
  await ins({ kind: 'warranty', party: 'محل الأجهزة', description: 'ثلاجة', doc_date: '2026-06-01', end_date: '2027-06-01' });
  const state = await ctx.storageState(); await ctx.close();
  return state;
}

async function enter(page, view) {
  await page.goto(BASE); await page.waitForSelector('.hero, nav', { timeout: 20000 }); await sleep(400);
  if (view === 'home') return true;
  const nav = async (v) => {
    let b = page.locator(`[data-nav=${v}]:visible`).first();
    if (!(await b.count())) { await page.locator('[data-nav=more]:visible').first().click(); await sleep(400); b = page.locator(`[data-nav=${v}]:visible`).first(); }
    if (!(await b.count())) return false;
    try { await b.click({ timeout: 10000 }); } catch (e) { return false; } // 5.3.6: زر ما ينضغط = الشاشة ما تفتح وتنسجل FAIL، بدل ما يوقف الفحص كله
    await sleep(600); return true;
  };
  if (view === 'prop' || view === 'unit') {
    if (!(await nav('props'))) return false;
    await page.locator('[data-prop]').first().click(); await sleep(600);
    if (view === 'unit') { await page.locator('[data-unit]').first().click(); await sleep(600); }
    return true;
  }
  // مركز الضريبة ينفتح من زر داخل شاشة التصدير (ما له زر في شريط التنقل)
  if (view === 'vat') { if (!(await nav('export'))) return false; const v = page.locator('[data-nav=vat]:visible').first(); if (!(await v.count())) return false; await v.click(); await sleep(700); return true; }
  return nav(view);
}

const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [data-act], [data-open], [data-doc], [data-tile], [data-prop], [data-unit], [data-kind], [data-cur], [data-year], [data-q], [data-ws]';
const describe = () => [...document.querySelectorAll(window.__SEL)].filter((e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.closest('[hidden]'); }).map((e, i) => {
  const ds = Object.entries(e.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}="${v}"]`).join('');
  const sel = e.id ? '#' + e.id : (ds ? e.tagName.toLowerCase() + ds : e.tagName.toLowerCase() + (e.name ? `[name="${e.name}"]` : '') + (e.type && e.tagName === 'INPUT' ? `[type=${e.type}]` : ''));
  const r = e.getBoundingClientRect();
  return { i, tag: e.tagName.toLowerCase(), role: e.getAttribute('role') || ({ BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox' }[e.tagName]) || (e.tagName === 'INPUT' ? (['checkbox', 'radio', 'file'].includes(e.type) ? e.type : 'textbox') : e.tagName.toLowerCase()), type: e.type || '', sel, label: (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.title || '').slice(0, 60), href: e.getAttribute('href') || '', disabled: !!e.disabled, w: Math.round(r.width), h: Math.round(r.height), named: !!(e.getAttribute('aria-label') || (e.innerText || '').trim() || e.title || (e.labels && e.labels.length) || e.placeholder) };
});

async function audit(state, device, devName, lang, br = browser, brName = 'chromium') {
  const ctx = await br.newContext({ ...device, locale: lang, storageState: state, acceptDownloads: true });
  await ctx.addInitScript(([l, s]) => { localStorage.setItem('kaydly.lang', l); window.__SEL = s; }, [lang, SEL]);
  const page = await ctx.newPage();
  const errs = []; let curView = '';
  page.on('pageerror', (e) => { errs.push(e.message); rawErrs.push(`${brName}/${devName}/${lang}/${curView} pageerror: ${e.message}`); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  // 5.3.6: كل رسالة console من نوع error تنحفظ كاملة في السجل الخام، وما ننشال منها شي
  page.on('console', (m) => { if (m.type() === 'error') { rawErrs.push(`${brName}/${devName}/${lang}/${curView} console: ${m.text()}`); if (!/Failed to load resource|favicon/.test(m.text())) errs.push('console: ' + m.text().slice(0, 150)); } });
  const vp = device.viewport ? `${device.viewport.width}x${device.viewport.height}` : '?';
  const elRow = (v, el, action, expected, actual, status) => elems.push([v, el.sel, el.label || el.sel, el.role || el.tag, `${brName}/${devName}/${vp}`, lang, action, expected, actual, status, `screens/${devName}-${lang}-${v}.png`, '', '']);
  const views = process.env.VIEWS ? process.env.VIEWS.split(',') : ['home', 'live', 'docs', 'upload', 'props', 'prop', 'unit', 'ask', 'export', 'vat', 'more', 'faq', 'admin'];
  for (const v of views) {
    curView = v;
    if (!(await enter(page, v))) { rows.push([v, '(الشاشة)', '', 'فتح الشاشة', 'تنفتح', 'ما انفتحت', 'owner', devName + '/' + lang, 'FAIL', '', '']); elRow(v, { sel: '(الشاشة)', label: '(الشاشة)', tag: 'view' }, 'فتح الشاشة', 'تنفتح', 'ما انفتحت', 'FAIL'); continue; }
    await page.screenshot({ path: `${SHOTS}/${devName}-${lang}-${v}.png`, fullPage: true });
    const list = await page.evaluate(describe);
    const seen = new Set();
    for (const el of list) {
      const key = el.sel + '|' + el.label; if (seen.has(key)) continue; seen.add(key);
      const act = (el.sel.match(/data-act="([^"]+)"/) || [])[1];
      const base = [v, el.label || el.sel, el.sel];
      if (!el.named && el.tag !== 'input') issues.push({ sev: 'LOW', v, msg: 'عنصر بدون اسم لقارئ الشاشة', sel: el.sel, dev: devName });
      if ((el.w < 32 || el.h < 32) && devName === 'mobile' && el.type !== 'checkbox' && el.type !== 'radio' && el.tag !== 'a') issues.push({ sev: 'LOW', v, msg: `منطقة لمس صغيرة ${el.w}x${el.h}`, sel: el.sel, dev: devName, label: el.label });
      if (act && SKIP.has(act)) { rows.push([...base, 'click', 'ينفحص لحاله (خروج/حذف)', 'مؤجل للفحص الخاص', 'owner', devName + '/' + lang, 'SKIP', '', '']); elRow(v, el, 'click', 'ينفحص لحاله (خروج/حذف)', 'مؤجل للفحص الخاص', 'SKIP'); continue; }
      if (el.tag === 'a' && el.href && !el.href.startsWith('#') && !el.href.startsWith('javascript')) {
        const url = new URL(el.href, BASE).href; let st = 0;
        if (url.startsWith(UP) || url.startsWith(BASE)) { try { st = (await fetch(url)).status; } catch { st = -1; } }
        rows.push([...base, 'link', 'الرابط يشتغل', url.startsWith(UP) ? 'HTTP ' + st : 'رابط خارجي (ما فتحناه): ' + url, 'owner', devName + '/' + lang, url.startsWith(UP) ? (st === 200 ? 'PASS' : 'FAIL') : 'NOT TESTED', '', '']);
        elRow(v, el, 'link', 'الرابط يشتغل', url.startsWith(UP) ? 'HTTP ' + st : 'رابط خارجي (ما فتحناه): ' + url, url.startsWith(UP) ? (st === 200 ? 'PASS' : 'FAIL') : 'NOT TESTED');
        continue;
      }
      // كل عنصر من شاشة نظيفة
      await enter(page, v);
      const loc = page.locator(el.sel).filter({ visible: true });
      const n = await loc.count();
      if (!n) { rows.push([...base, 'click', 'موجود', 'اختفى بعد إعادة فتح الشاشة', 'owner', devName + '/' + lang, 'WARN', '', '']); elRow(v, el, 'click', 'موجود', 'اختفى بعد إعادة فتح الشاشة', 'WARN'); continue; }
      const target = loc.first();
      const e0 = errs.length;
      const before = await page.evaluate(() => ({ h: document.body.innerHTML.length, sheet: !!document.querySelector('#sheet'), cur: document.querySelector('[aria-current=page]')?.dataset.nav || '', t: document.body.innerText.slice(0, 2000) }));
      let action = 'click', result = '', status = 'PASS', dl = null;
      try {
        if (el.tag === 'input' && ['text', 'search', 'email', 'number', 'tel', 'date', 'month', ''].includes(el.type)) {
          action = 'type'; const val = el.type === 'number' ? '12.5' : el.type === 'date' ? '2026-02-28' : el.type === 'month' ? '2026-02' : el.type === 'email' ? 'x@test.om' : 'اختبار ١٢٣';
          await target.fill(val, { timeout: 3000 }); await sleep(300);
          const got = await target.inputValue().catch(() => '(تغيّرت الشاشة)');
          result = 'القيمة: ' + got; if (got !== val && el.type !== 'number') status = got === '(تغيّرت الشاشة)' ? 'PASS' : 'WARN';
        } else if (el.tag === 'input' && el.type === 'file') { action = 'file'; result = 'حقل ملف (ينفحص في الطابور والرفع)'; status = 'PASS'; }
        else if (el.tag === 'select') {
          action = 'select'; const opts = await target.locator('option').evaluateAll((o) => o.map((x) => x.value));
          if (opts.length > 1) { await target.selectOption(opts[1]); await sleep(400); } result = 'خيارات: ' + opts.length;
        } else if (el.tag === 'textarea') { action = 'type'; await target.fill('نص تجربة'); result = 'القيمة: ' + (await target.inputValue().catch(() => '')); }
        else {
          if (el.disabled) { result = 'معطل'; status = 'PASS'; }
          else {
            const dlP = page.waitForEvent('download', { timeout: 2500 }).catch(() => null);
            await target.click({ timeout: 4000 }); await sleep(700);
            dl = await Promise.race([dlP, sleep(800).then(() => null)]);
            const after = await page.evaluate(() => ({ h: document.body.innerHTML.length, sheet: !!document.querySelector('#sheet'), cur: document.querySelector('[aria-current=page]')?.dataset.nav || '', t: document.body.innerText.slice(0, 2000) }));
            const ch = [];
            if (after.sheet && !before.sheet) ch.push('نافذة انفتحت');
            if (after.cur !== before.cur) ch.push('الشاشة: ' + (after.cur || '?'));
            if (dl) ch.push('تحميل: ' + dl.suggestedFilename());
            if (!ch.length && (after.h !== before.h || after.t !== before.t)) ch.push('المحتوى تغيّر');
            result = ch.join('، ') || 'ولا تغيير ظاهر';
            if (!ch.length) status = 'WARN';
            // نافذة: نجرب الإغلاق بـ Escape
            if (after.sheet) { await page.keyboard.press('Escape'); await sleep(300); if (await page.locator('#sheet').count()) { result += ' — ما تسكر بـ Escape'; status = 'WARN'; } else result += ' — تسكر'; }
          }
        }
      } catch (e) { result = 'خطأ: ' + e.message.split('\n')[0].slice(0, 120); status = 'FAIL'; }
      if (errs.length > e0) { result += ' — أخطاء الصفحة: ' + errs.slice(e0).join(' | ').slice(0, 200); status = 'FAIL'; }
      rows.push([...base, action, 'ينفذ وظيفته بدون أخطاء', result, 'owner', devName + '/' + lang, status, `screens/${devName}-${lang}-${v}.png`, '']);
      elRow(v, el, action, 'ينفذ وظيفته بدون أخطاء', result, status);
    }
  }
  await ctx.close();
  return errs;
}

async function responsive(state, br = browser, brName = 'chromium', only = null) {
  const sizes = [[320, 568], [360, 800], [375, 667], [390, 844], [393, 852], [412, 915], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1920, 1080]];
  const views = process.env.VIEWS ? process.env.VIEWS.split(',') : ['home', 'docs', 'upload', 'props', 'unit', 'ask', 'export', 'vat', 'more'];
  // 5.3.6: تكبير 200% = نفس الشاشة بنصف العرض بالبكسل المنطقي وكثافة 2 (مثل ما يسويه المتصفح لما تكبّر)
  const runs = only || [...sizes.map(([w, h]) => [w, h, 1, `${w}x${h}`]), [683, 384, 2, '1366x768@200%'], [640, 400, 2, '1280x800@200%'], [195, 422, 2, '390x844@200%']];
  for (const lang of ['ar', 'en']) for (const [w, h, dsf, label] of runs) {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, isMobile: brName === 'chromium' && w < 768, hasTouch: w < 1024, locale: lang, storageState: state });
    await ctx.addInitScript((l) => localStorage.setItem('kaydly.lang', l), lang);
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => d.dismiss().catch(() => {}));
    for (const v of views) {
      const okv = await enter(page, v);
      const m = await page.evaluate(() => {
        const W = window.innerWidth, H = window.innerHeight;
        const sw = document.scrollingElement.scrollWidth;
        const nav = document.querySelector('nav.nav, nav.bottom, .tabbar, nav'); const nr = nav ? nav.getBoundingClientRect() : null;
        const out = [], clipped = [];
        for (const e of document.querySelectorAll('button, a, input, select, .card, .hero, h1, h2, .kpi, table')) {
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
          if (e.closest('.scroll-x, .chips, .tabs, table, .table-wrap, [data-scroll]')) continue;
          if (r.right > W + 1 || r.left < -1) out.push((e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + [...e.classList].join('.')) + ` (${Math.round(r.left)}..${Math.round(r.right)})`);
          if ((e.tagName === 'BUTTON' || e.tagName === 'H1' || e.tagName === 'H2') && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible') clipped.push((e.innerText || '').slice(0, 30));
        }
        return { W, sw, hscroll: sw > W + 1, out: out.slice(0, 6), clipped: clipped.slice(0, 6), navTop: nr ? Math.round(nr.top) : null, dir: document.documentElement.dir };
      });
      const tag = `${brName === 'chromium' ? '' : brName + '-'}${label.replace('@', '-zoom').replace('%', '')}`;
      await page.screenshot({ path: `${SHOTS}/resp-${lang}-${tag}-${v}.png` });
      const st = !okv ? 'FAIL' : (m.hscroll || m.out.length) ? 'FAIL' : m.clipped.length ? 'WARN' : 'PASS';
      resp.push([lang, (brName === 'chromium' ? '' : brName + ' ') + label, v, m.dir, m.hscroll ? `تمرير أفقي ${m.sw}>${m.W}` : 'لا', m.out.join(' ; '), m.clipped.join(' ; '), errs.length ? errs.slice(-1)[0].slice(0, 100) : '', st, `screens/resp-${lang}-${tag}-${v}.png`]);
      elems.push([v, '(الشاشة كاملة)', 'فحص التجاوب', 'view', `${brName}/${label}`, lang, 'تجاوب', 'بدون تمرير أفقي أو عناصر برا الشاشة أو نص مقصوص', (m.hscroll ? `تمرير أفقي ${m.sw}>${m.W}; ` : '') + m.out.join(' ; ') + (m.clipped.length ? ' مقصوص: ' + m.clipped.join(' ; ') : '') || 'سليم', st, `screens/resp-${lang}-${tag}-${v}.png`, '', '']);
      if (st !== 'PASS') issues.push({ sev: st === 'FAIL' ? 'MEDIUM' : 'COSMETIC', v, msg: `مقاس ${label} ${lang}: ` + (m.hscroll ? 'تمرير أفقي ' : '') + m.out.join(',') + ' ' + m.clipped.join(','), dev: label });
    }
    await ctx.close();
  }
}

// فحص الأزرار المؤجلة (الخروج من هالجهاز)
async function special(state) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar', storageState: state });
  const page = await ctx.newPage(); page.on('dialog', (d) => d.accept().catch(() => {}));
  await enter(page, 'more');
  await page.click('[data-act=logout]'); const ok = await page.waitForSelector('#em', { timeout: 10000 }).then(() => true).catch(() => false);
  rows.push(['more', 'تسجيل الخروج', '[data-act=logout]', 'click', 'يرجع لشاشة الدخول', ok ? 'رجع لشاشة الدخول' : 'ما رجع', 'owner', 'mobile/ar', ok ? 'PASS' : 'FAIL', '', '']);
  elems.push(['more', '[data-act=logout]', 'تسجيل الخروج', 'button', 'chromium/mobile/412x915', 'ar', 'click', 'يرجع لشاشة الدخول', ok ? 'رجع لشاشة الدخول' : 'ما رجع', ok ? 'PASS' : 'FAIL', 'screens/mobile-ar-login.png', '', '']);
  await page.screenshot({ path: `${SHOTS}/mobile-ar-login.png` });
  await page.fill('#em', 'bad-email'); await page.click('button[type=submit]'); await sleep(500);
  const v = await page.evaluate(() => { const e = document.querySelector('#em'); return e.validity ? e.validity.valid : null; });
  rows.push(['login', 'بريد غير صحيح', '#em', 'type+submit', 'ينرفض قبل الإرسال', v === false ? 'المتصفح رفضه' : 'انقبل', 'زائر', 'mobile/ar', v === false ? 'PASS' : 'FAIL', 'screens/mobile-ar-login.png', '']);
  elems.push(['login', '#em', 'بريد غير صحيح', 'textbox', 'chromium/mobile/412x915', 'ar', 'type+submit', 'ينرفض قبل الإرسال', v === false ? 'المتصفح رفضه' : 'انقبل', v === false ? 'PASS' : 'FAIL', 'screens/mobile-ar-login.png', '', '']);
  await ctx.close();
}

const state = await setup();
const e1 = await audit(state, devices['Pixel 7'], 'mobile', 'ar');
const e2 = await audit(state, { viewport: { width: 1366, height: 768 } }, 'desktop', 'ar');
const e3 = await audit(state, devices['Pixel 7'], 'mobile', 'en');
await responsive(state);
// 5.3.6: Firefox وWebKit لو مثبتين على الجهاز؛ لو مو موجودين ينكتب NOT TESTED مع السبب (ما نثبتهم ونحسبهم ناجحين)
for (const name of ['firefox', 'webkit']) {
  let br = null;
  try { br = await require('playwright')[name].launch(); } catch (e) { BROWSERS.push({ name, status: 'NOT TESTED', reason: e.message.split('\n')[0].slice(0, 200) }); continue; }
  BROWSERS.push({ name, status: 'RUN' });
  await audit(state, { viewport: { width: 1366, height: 768 } }, 'desktop', 'ar', br, name);
  await responsive(state, br, name, [[390, 844, 1, '390x844'], [820, 1180, 1, '820x1180'], [1366, 768, 1, '1366x768']]);
  await br.close();
}
await special(state);

const cnt = (a, i) => a.reduce((m, r) => (m[r[i]] = (m[r[i]] || 0) + 1, m), {});
const H = ['Page', 'Element', 'Selector', 'Action', 'Expected Result', 'Actual Result', 'Role', 'Device', 'Status', 'Evidence', 'Fix Reference'];
fs.writeFileSync(OUT + '/ui-controls-matrix.csv', '\ufeff' + [H, ...rows].map((r) => r.map(csvq).join(',')).join('\n'));
fs.writeFileSync(OUT + '/responsive-tests.csv', '\ufeff' + [['Lang', 'Size', 'View', 'Dir', 'Horizontal scroll', 'Off-screen elements', 'Clipped text', 'Page error', 'Status', 'Evidence'], ...resp].map((r) => r.map(csvq).join(',')).join('\n'));
fs.writeFileSync(OUT + '/ui-issues.json', JSON.stringify(issues, null, 1));
const EH = ['Screen', 'Element ID', 'Element Name', 'Role', 'Viewport', 'Language', 'Action', 'Expected', 'Actual', 'Status', 'Evidence', 'Issue ID', 'Fix Commit'];
fs.writeFileSync(OUT + '/ui-elements-coverage.csv', '\ufeff' + [EH, ...elems].map((r) => r.map(csvq).join(',')).join('\n'));
fs.writeFileSync(OUT + '/page-errors-raw.log', rawErrs.join('\n') + '\n');
fs.writeFileSync(OUT + '/browsers.json', JSON.stringify(BROWSERS, null, 1));
console.log('elements', elems.length, JSON.stringify(cnt(elems, 9)), 'browsers', JSON.stringify(BROWSERS));
console.log('controls', rows.length, JSON.stringify(cnt(rows, 8)));
console.log('responsive', resp.length, JSON.stringify(cnt(resp, 8)));
console.log('page errors', [...e1, ...e2, ...e3].length, [...new Set([...e1, ...e2, ...e3])].slice(0, 10).join(' | '));
console.log('issues', issues.length);
await browser.close(); await db.end();
console.log('UI_AUDIT_DONE');

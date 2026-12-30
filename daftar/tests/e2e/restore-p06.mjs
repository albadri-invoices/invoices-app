// 5.3.6 (P0.6-01/02/03): التنظيف يفشل مغلقاً (أي قراءة فاشلة = صفر حذف)، الملكية من سجل في الخادم مو من سجل العميل،
// وبعد التحقق (verified) ما فيه تنظيف أبداً حتى لو فشل تغيير الاسم. يشتغل على أي نسخة من الأداة (RESTORE_TOOL) لدليل قبل/بعد.
// الاستخدام: node restore-p06.mjs backup.zip  (SUPABASE_URL و SUPABASE_ANON_KEY و DB_URL)
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pg from 'pg';
import crypto from 'node:crypto';

const [src] = process.argv.slice(2);
const TARGET = new URL(process.env.SUPABASE_URL);
const db = new pg.Pool({ connectionString: process.env.DB_URL || 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const TOOL = process.env.RESTORE_TOOL || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../tools/restore-backup.mjs');
const OUTDIR = fs.mkdtempSync('/tmp/rp06-');
// كل حالة بمستخدم جديد (الحساب له حد 3 مساحات)، والجلسة من نفس الخادم
let TOK = process.env.ACCESS_TOKEN, users = 0;
const H = () => ({ apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + TOK });
async function freshUser() {
  const email = `rp06-${process.pid}-${++users}@test.om`;
  await fetch(`${TARGET.origin}/auth/v1/otp`, { method: 'POST', body: JSON.stringify({ email }) });
  TOK = (await (await fetch(`${TARGET.origin}/auth/v1/verify`, { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) })).json()).access_token;
}

// ---- الوسيط ----
let rules = [], down = false;
const log = [];
const proxy = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks), u = req.url, m = req.method;
    if (down) return req.socket.destroy();
    let rule = null;
    for (const r of rules) if (r.left !== 0 && r.when(m, u, body)) { r.seen = (r.seen || 0) + 1; if (r.seen >= (r.nth || 1)) { rule = r; if (r.left > 0) r.left--; break; } }
    if (rule) log.push(`${rule.act} ${m} ${u.slice(0, 90)}`);
    if (rule && rule.act === 'drop') return req.socket.destroy();
    if (rule && rule.act === 'fake') { res.writeHead(rule.status || 200, { 'content-type': 'application/json' }); return res.end(rule.body || '[]'); }
    const up = http.request({ host: TARGET.hostname, port: TARGET.port, path: u, method: m, headers: { ...req.headers, host: TARGET.host, 'content-length': body.length } }, (ur) => {
      const rc = []; ur.on('data', (c) => rc.push(c)); ur.on('end', () => {
        let out = Buffer.concat(rc);
        if (rule && rule.act === 'lose') { if (rule.thenDown) down = true; return req.socket.destroy(); } // الخادم كتب، والرد ضاع
        if (rule && rule.act === 'corrupt' && out.length) { out = Buffer.from(out); out[0] ^= 0xff; }
        const hd = { ...ur.headers }; delete hd['content-length']; delete hd['transfer-encoding'];
        res.writeHead(ur.statusCode, hd); res.end(out);
      });
    });
    up.on('error', () => req.socket.destroy());
    up.end(body);
  });
});
await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
const PURL = `http://127.0.0.1:${proxy.address().port}`;

const run = (args, env = {}) => new Promise((resolve) => {
  const p = spawn('node', [TOOL, ...args], { env: { ...process.env, SUPABASE_URL: PURL, ACCESS_TOKEN: TOK, RESTORE_RETRIES: '3', RESTORE_TIMEOUT_MS: '8000', ...env } });
  let out = '', err = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  p.on('close', (code) => { let r; try { r = JSON.parse(out); } catch { r = { raw: (out + err).slice(0, 400) }; } resolve({ code, r }); });
});
const files = async (ws) => {
  const r = await fetch(`${TARGET.origin}/storage/v1/object/list/docs`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json' }, body: JSON.stringify({ prefix: ws, limit: 10000 }) });
  return (await r.json()).filter((x) => x.id != null).length;
};
const state = async (ws) => {
  if (!ws) return null;
  const q = (await db.query(`select (select name from workspaces where id = $1) name,
    (select count(*) from documents where workspace_id = $1)::int d, (select count(*) from units where workspace_id = $1)::int u,
    (select count(*) from properties where workspace_id = $1)::int p, (select count(*) from categories where workspace_id = $1)::int c`, [ws])).rows[0];
  return { ...q, f: await files(ws) };
};
const wsCount = async () => (await db.query('select count(*)::int n from workspaces')).rows[0].n;

// النسخة: الأرقام المتوقعة
function readZip(buf) {
  let e = buf.length - 22; while (buf.readUInt32LE(e) !== 0x06054b50) e--;
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const raw = buf.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + cs); out.push([name, method === 8 ? zlib.inflateRawSync(raw) : raw, method]); p += 46 + nl + xl + cl;
  }
  return out;
}
function writeDeflateZip(entries) {
  const loc = [], cen = []; let off = 0;
  for (const [name, data] of entries) {
    const nb = Buffer.from(name, 'utf8'), crc = zlib.crc32(data), comp = zlib.deflateRawSync(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, nb, comp); cen.push(c, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, end]);
}
const entries = readZip(fs.readFileSync(src));
const B = JSON.parse(entries.find(([n]) => n === 'backup.json')[1].toString('utf8'));
const WANT = { d: B.documents.length, u: B.units.length, p: B.properties.length, c: B.custom_services.length, f: B.checksums.files.length };
const methods = [...new Set(entries.map(([, , m]) => m))];
let k = 0;
const copy = () => { const f = `${OUTDIR}/b${++k}.zip`; fs.copyFileSync(src, f); return f; };
const exact = (s) => s && s.d === WANT.d && s.u === WANT.u && s.p === WANT.p && s.c === WANT.c && s.f === WANT.f;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const isDoc = (m, u) => m === 'POST' && u.startsWith('/rest/v1/documents');
// كل طلب كتابة يمر من الوسيط (POST قائمة الملفات قراءة)
const mut = () => log.filter((x) => x.w).length;
const fwdLog = (m, u) => { if (m !== 'GET' && m !== 'HEAD' && !u.startsWith('/storage/v1/object/list/')) log.push({ w: 1, m, u: u.slice(0, 80) }); };
proxy.on('request', (req) => fwdLog(req.method, req.url));
const muts = async (fn) => { const n0 = mut(); const r = await fn(); return { ...r, writes: mut() - n0, writeList: log.filter((x) => x.w).slice(n0).map((x) => `${x.m} ${x.u}`) }; };
// بصمة كاملة لمساحة: كل الصفوف بكل الأعمدة + أسماء الملفات
const fp = async (ws) => {
  if (!ws) return null;
  const q = (await db.query(`select (select name from workspaces where id = $1) n,
    (select md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by id), '')) from documents d where workspace_id = $1) d,
    (select md5(coalesce(string_agg(to_jsonb(u)::text, '|' order by id), '')) from units u where workspace_id = $1) u,
    (select md5(coalesce(string_agg(to_jsonb(p)::text, '|' order by id), '')) from properties p where workspace_id = $1) p,
    (select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by id), '')) from categories c where workspace_id = $1) c`, [ws])).rows[0];
  const r = await fetch(`${TARGET.origin}/storage/v1/object/list/docs`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json' }, body: JSON.stringify({ prefix: ws, limit: 10000 }) });
  const fl = r.ok ? (await r.json()).filter((x) => x.id != null).map((x) => x.name + ':' + (x.metadata && x.metadata.size)).sort().join(',') : 'ERR';
  return JSON.stringify({ ...q, fl });
};
const readJ = (p) => fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// يعيد بناء سلسلة البصمات (لو الصيغة فيها h) — مثل مهاجم يعرف الطريقة
const rechain = (p, jl) => {
  let prev = '', out = '';
  for (const e of jl) { if ('h' in e || prev) { delete e.h; e.h = crypto.createHash('sha256').update(prev + JSON.stringify(e)).digest('hex'); prev = e.h; } out += JSON.stringify(e) + '\n'; }
  fs.writeFileSync(p, out);
};
const writeJ = (p, jl) => fs.writeFileSync(p, jl.map((e) => JSON.stringify(e)).join('\n') + '\n');
const zipOf = (mutB) => { const b = structuredClone(B); mutB(b); const f = `${OUTDIR}/v${++k}.zip`; fs.writeFileSync(f, writeDeflateZip(entries.map(([n, d]) => [n, n === 'backup.json' ? Buffer.from(JSON.stringify(b, null, 1)) : d]))); return f; };
const finished = async () => { rules = []; down = false; const f = copy(); const a = await run([f]); return { f, ...a }; };
const interruptedAt = async (nth = 3) => { rules = [{ when: isDoc, nth, left: 1, act: 'lose', thenDown: true }]; down = false; const f = copy(); const a = await run([f]); rules = []; down = false; return { f, ...a }; };
console.log(`backup: ${WANT.d} docs, ${WANT.f} files`);
const deletes = () => log.filter((x) => x.w && (x.m === 'DELETE' || x.u.startsWith('/rest/v1/rpc/restore_cleanup'))).length;
const hasLedger = (await db.query("select to_regclass('public.restore_ops') is not null ok")).rows[0].ok;
const asUser = async (tok, fn, args) => { const r = await fetch(`${TARGET.origin}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify(args) }); return { status: r.status, body: await r.text() }; };
const ridOf = (j) => readJ(j).find((e) => e.t === 'start').restore_id;
const ownedUnit = async (ws) => (await db.query('select id from units where workspace_id = $1 order by id limit 1', [ws])).rows[0].id;
const readsOrCleanup = (m, u) => (m === 'GET' && /^\/rest\/v1\/(documents|units|properties|categories)\b/.test(u)) || u.startsWith('/rest/v1/rpc/restore_cleanup');

// P06-01 (أ-د): أي قراءة/تنظيف يفشل (500، 401، 403، انقطاع) = ولا سطر ينحذف، وما تنقال «فاضية»
for (const [label, rule] of [['500', { act: 'fake', status: 500, body: '{"message":"boom"}' }], ['401', { act: 'fake', status: 401, body: '{"message":"JWT expired"}' }],
  ['403', { act: 'fake', status: 403, body: '{"message":"permission denied"}' }], ['timeout/drop', { act: 'drop' }]]) {
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws); const s0 = await state(ws);
  rules = [{ when: readsOrCleanup, left: -1, ...rule }];
  const c = await run(['--cleanup', a.r.journal]); rules = [];
  const s = await state(ws);
  ok(a.code === 4 && c.code !== 0 && (await fp(ws)) === before && !s.name.includes('فاضية'),
    `P06-01 ${label} during cleanup reads: zero rows deleted (docs ${s0.d}->${s.d}, units ${s0.u}->${s.u}, props ${s0.p}->${s.p}, cats ${s0.c}->${s.c}, files ${s0.f}->${s.f}), exit ${c.code}, not called empty`);
}
// P06-01 (هـ): عطل في الخادم بنص الحذف = كل شي يرجع (ولا مستند انحذف قبل الوحدة اللي فشلت)
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws); const s0 = await state(ws);
  await db.query(`create or replace function public.p06_block_units() returns trigger language plpgsql as $f$ begin if old.workspace_id = '${ws}' then raise exception 'p06 injected failure'; end if; return old; end $f$`);
  await db.query('drop trigger if exists p06_block_units on public.units; create trigger p06_block_units before delete on public.units for each row execute function public.p06_block_units()');
  const c = await run(['--cleanup', a.r.journal]); const s = await state(ws);
  await db.query('drop trigger if exists p06_block_units on public.units; drop function if exists public.p06_block_units()');
  ok(c.code !== 0 && (await fp(ws)) === before && !s.name.includes('فاضية'), `P06-01 server failure in the middle of cleanup: all-or-nothing (docs ${s0.d}->${s.d}, units ${s0.u}->${s.u}, files ${s0.f}->${s.f}, exit ${c.code})`);
  const c2 = await run(['--cleanup', a.r.journal]); const s2 = await state(ws);
  ok(c2.code === 0 && s2.d === 0 && s2.u === 0 && s2.f === 0 && s2.name.includes('فاضية'), `P06-01 after the failure is gone, cleanup finishes and proves empty (${JSON.stringify(s2)})`);
}
// P06-01 (و): مستند مو من الاسترجاع مربوط بوحدة من الاسترجاع = الوحدة تبقى والربط ما ينقطع
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const unit = await ownedUnit(ws);
  const fid = (await db.query("insert into documents (workspace_id, kind, amount, currency, doc_no, unit_id) values ($1, 'invoice', 4, 'OMR', 'P06-FOREIGN-UNIT', $2) returning id", [ws, unit])).rows[0].id;
  const c = await run(['--cleanup', a.r.journal]);
  const r = (await db.query('select (select unit_id from documents where id = $1) u, (select count(*)::int from units where id = $2) n', [fid, unit])).rows[0];
  ok(c.code !== 0 && r.n === 1 && r.u === unit, `P06-01 foreign document on a restored unit: unit kept (${r.n}) and the link intact (${r.u === unit}), exit ${c.code}`);
}
// P06-01 (ز): سند مو من الاسترجاع مربوط (linked_id) بمستند من الاسترجاع = المستند يبقى والربط سليم
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id;
  const own = (await db.query("select id from documents where workspace_id = $1 and kind <> 'receipt' order by id limit 1", [ws])).rows[0].id;
  // بجلسة صاحب المساحة (فحص الربط في الخادم يحتاج مستخدم يشوف المستند)
  const ir = await fetch(`${TARGET.origin}/rest/v1/documents`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ workspace_id: ws, kind: 'receipt', amount: 2, paid_amount: 2, currency: 'OMR', doc_no: 'P06-FOREIGN-LINK', linked_id: own, link_manual: true, direction: 'out' }) });
  const fid = (await ir.json())[0].id;
  const pre = (await db.query('select linked_id from documents where id = $1', [fid])).rows[0].linked_id;
  ok(pre === own, `P06-01 (setup) the foreign receipt is really linked before cleanup (${pre === own})`);
  const c = await run(['--cleanup', a.r.journal]);
  const r = (await db.query('select (select linked_id from documents where id = $1) l, (select count(*)::int from documents where id = $2) n', [fid, own])).rows[0];
  ok(c.code !== 0 && r.n === 1 && r.l === own, `P06-01 foreign receipt linked to a restored document: document kept (${r.n}), link intact (${r.l === own})`);
}
// P06-01 (ح): ملف يستخدمه مستند مو من الاسترجاع = ما ينحذف
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id;
  const own = (await db.query('select id, image_path from documents where workspace_id = $1 and image_path is not null order by id limit 1', [ws])).rows[0];
  await db.query("insert into documents (workspace_id, kind, amount, currency, doc_no, image_path) values ($1, 'invoice', 1, 'OMR', 'P06-SHARED-FILE', $2)", [ws, own.image_path]);
  const c = await run(['--cleanup', a.r.journal]);
  const fl = await fetch(`${TARGET.origin}/storage/v1/object/list/docs`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json' }, body: JSON.stringify({ prefix: ws, limit: 10000 }) }).then((r) => r.json());
  const still = fl.some((x) => x.id != null && `${ws}/${x.name}` === own.image_path || x.name === own.image_path);
  ok(c.code !== 0 && still, `P06-01 file shared with a document that is not the restore's: file kept (${still})`);
}
// P06-01 (ط): مستند ينضاف بنفس لحظة التنظيف (معاملة مفتوحة) ومربوط بوحدة من الاسترجاع = الوحدة تبقى والربط سليم
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const unit = await ownedUnit(ws);
  const cl = await db.connect();
  await cl.query('begin');
  const fid = (await cl.query("insert into documents (workspace_id, kind, amount, currency, doc_no, unit_id) values ($1, 'invoice', 6, 'OMR', 'P06-CONCURRENT', $2) returning id", [ws, unit])).rows[0].id;
  const pc = run(['--cleanup', a.r.journal], { RESTORE_TIMEOUT_MS: '20000' });
  await new Promise((r) => setTimeout(r, 2500));
  await cl.query('commit'); cl.release();
  const c = await pc;
  const r = (await db.query('select (select unit_id from documents where id = $1) u, (select count(*)::int from units where id = $2) n', [fid, unit])).rows[0];
  ok(r.n === 1 && r.u === unit, `P06-01 document inserted concurrently with cleanup on a restored unit: unit kept (${r.n}), link intact (${r.u === unit}), exit ${c.code}`);
}
// P06-01 (ي): وحدة جديدة تنضاف (معاملة مفتوحة) لعقار من الاسترجاع وقت التنظيف = العقار يبقى والوحدة سليمة
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id;
  const prop = (await db.query('select id from properties where workspace_id = $1 order by id limit 1', [ws])).rows[0].id;
  const cl = await db.connect();
  await cl.query('begin');
  const uid = (await cl.query("insert into units (workspace_id, property_id, name) values ($1, $2, 'P06-CONCURRENT-UNIT') returning id", [ws, prop])).rows[0].id;
  const pc = run(['--cleanup', a.r.journal], { RESTORE_TIMEOUT_MS: '20000' });
  await new Promise((r) => setTimeout(r, 2500));
  await cl.query('commit'); cl.release();
  const c = await pc;
  const r = (await db.query('select (select property_id from units where id = $1) p, (select count(*)::int from properties where id = $2) n', [uid, prop])).rows[0];
  ok(r.n === 1 && r.p === prop, `P06-01 unit inserted concurrently with cleanup on a restored property: property kept (${r.n}), unit intact (${r.p === prop}), exit ${c.code}`);
}
// P06-02 (هـ): استرجاعان متزامنان لنفس المستخدم: تنظيف واحد ما يلمس الثاني
{
  await freshUser();
  rules = [{ when: isDoc, nth: 5, left: 1, act: 'lose', thenDown: true }]; down = false; // الاثنين ينقطعون بنص الطريق
  const [x, y] = await Promise.all([run([copy()]), run([copy()])]);
  rules = []; down = false;
  // لو وحدة منهم خلصت، نشغل التنظيف على الثانية؛ لو الاثنتين انقطعن، ننظف الأولى بس
  const victim = x.code !== 0 ? x : y, other = victim === x ? y : x;
  const before = await fp(other.r.workspace_id);
  const c = await run(['--cleanup', victim.r.journal]);
  ok(victim.r.workspace_id !== other.r.workspace_id && (await fp(other.r.workspace_id)) === before,
    `P06-02 two concurrent restores: cleaning one (exit ${c.code}) leaves the other workspace byte-for-byte unchanged (codes ${x.code}/${y.code})`);
}
// P06-02 (أ): سجل متعدّل (بصمات معادة) يدّعي ملكية مستند أضافه المستخدم في نفس المساحة = ما ينحذف
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id;
  const mine = (await db.query("insert into documents (workspace_id, kind, amount, currency, doc_no) values ($1, 'invoice', 9, 'OMR', 'P06-USER-OWN') returning id", [ws])).rows[0].id;
  const jl = readJ(a.r.journal); const st = jl.find((e) => e.t === 'start');
  const done = new Set(jl.filter((e) => e.t === 'done').map((e) => e.id));
  const key = Object.keys(st.plan.documents).find((k) => !done.has(st.plan.documents[k]));
  st.plan.documents[key] = mine; rechain(a.r.journal, jl);
  await run(['--cleanup', a.r.journal]);
  const n = (await db.query('select count(*)::int n from documents where id = $1', [mine])).rows[0].n;
  ok(n === 1, `P06-02 rebuilt journal claiming a user-created document in the same workspace: not deleted (${n})`);
}
// P06-02 (ب): سجل برقم عملية ما له سجل في الخادم = رفض وصفر كتابة
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws);
  const jl = readJ(a.r.journal); jl.find((e) => e.t === 'start').restore_id = crypto.randomUUID(); rechain(a.r.journal, jl);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(c.code !== 0 && c.writes === 0 && (await fp(ws)) === before, `P06-02 journal whose restore id has no server record: refused, zero writes (exit ${c.code}, writes ${c.writes})`);
}
// P06-02 (ج-و): سجل الخادم ما ينخدع
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const tokA = TOK; const before = await fp(ws);
  const existing = (await db.query('select id from documents where workspace_id = $1 limit 1', [ws])).rows[0].id;
  if (!hasLedger) {
    ok(false, 'P06-02 server ownership ledger exists (restore_ops / restore_items): NOT PRESENT in this version');
  } else {
    const rb = await asUser(tokA, 'restore_begin', { p_restore_id: crypto.randomUUID(), p_name: 'p06-claim', p_plan: { documents: [existing] } });
    ok(rb.status >= 400 && (await db.query('select count(*)::int n from documents where id = $1', [existing])).rows[0].n === 1, `P06-02 restore_begin with a plan naming an EXISTING document is refused (${rb.status})`);
    const rid = ridOf(a.r.journal);
    const ins = await fetch(`${TARGET.origin}/rest/v1/documents`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json', 'x-restore-id': rid }, body: JSON.stringify({ id: crypto.randomUUID(), workspace_id: ws, kind: 'invoice', amount: 1, currency: 'OMR' }) });
    ok(ins.status >= 400, `P06-02 inserting a row that is not in the restore's plan with its x-restore-id is refused (${ins.status})`);
    await freshUser(); const tokB = TOK;
    const cb = await asUser(tokB, 'restore_cleanup', { p_restore_id: rid });
    const sb = await asUser(tokB, 'restore_counts', { p_restore_id: rid });
    const ob = await fetch(`${TARGET.origin}/rest/v1/restore_ops?select=restore_id`, { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tokB } }).then((r) => r.json());
    const items = await fetch(`${TARGET.origin}/rest/v1/restore_items?select=item_id`, { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tokB } });
    TOK = tokA;
    ok(cb.status >= 400 && sb.status >= 400 && Array.isArray(ob) && ob.length === 0 && items.status >= 400 && (await fp(ws)) === before,
      `P06-02 another user cannot clean (${cb.status}), read counts (${sb.status}), list ops (${ob.length}) or items (${items.status}) of this restore; data unchanged`);
  }
}
// P06-03 (أ): التحقق نجح وتغيير الاسم يفشل (500 / 403 / 400 دايماً) = صفر حذف، البيانات كاملة، والإكمال يخلص، والتنظيف بعدها مرفوض
for (const st of [500, 403, 400]) {
  await freshUser();
  rules = [{ when: (m, u) => (m === 'PATCH' && u.startsWith('/rest/v1/workspaces')) || u.startsWith('/rest/v1/rpc/restore_finish'), left: -1, act: 'fake', status: st, body: '{"message":"rename boom"}' }];
  const d0 = deletes(); const f = copy(); const a = await run([f]); rules = [];
  const del = deletes() - d0; const s = await state(a.r.workspace_id);
  ok(del === 0 && exact(s) && a.code !== 0 && a.r.data_kept === true, `P06-03 rename fails (${st}) after verified: DELETE count ${del}, data exact ${exact(s)}, exit ${a.code}, data_kept ${a.r.data_kept}`);
  const rs = await run(['--resume', a.r.journal, f]); const s2 = await state(a.r.workspace_id);
  ok(rs.code === 0 && exact(s2) && !s2.name.startsWith('⏳'), `P06-03 (${st}) resume after the failed rename finishes with the final name (exit ${rs.code}, name ${s2.name})`);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(c.code !== 0 && c.writes === 0 && exact(await state(a.r.workspace_id)), `P06-03 (${st}) cleanup after a verified restore is refused, zero writes (exit ${c.code}, writes ${c.writes})`);
}
// P06-03 (ب): تغيير الاسم وصل للخادم وضاع الرد ثم انقطع الاتصال = صفر حذف، والإكمال يخلص
{
  await freshUser();
  rules = [{ when: (m, u) => (m === 'PATCH' && u.startsWith('/rest/v1/workspaces')) || u.startsWith('/rest/v1/rpc/restore_finish'), left: 1, act: 'lose', thenDown: true }];
  const d0 = deletes(); const f = copy(); const a = await run([f]); rules = []; down = false;
  const del = deletes() - d0; const s = await state(a.r.workspace_id);
  const rs = await run(['--resume', a.r.journal, f]);
  ok(del === 0 && exact(s) && rs.code === 0 && exact(await state(a.r.workspace_id)), `P06-03 rename applied but reply lost then outage: DELETE count ${del}, data exact, resume exit ${rs.code}`);
}
// P06-03 (ج): حفظ «تأكد» في الخادم يفشل = صفر حذف
{
  await freshUser();
  rules = [{ when: (m, u) => u.startsWith('/rest/v1/rpc/restore_mark_verified') || (m === 'PATCH' && u.startsWith('/rest/v1/workspaces')), left: -1, act: 'fake', status: 503, body: '{"message":"down"}' }];
  const d0 = deletes(); const f = copy(); const a = await run([f]); rules = [];
  const del = deletes() - d0; const s = await state(a.r.workspace_id);
  ok(del === 0 && exact(s), `P06-03 marking verified on the server fails: DELETE count ${del}, data exact ${exact(s)} (exit ${a.code})`);
}
console.log(`\n${pass} passed, ${fail} failed`);
proxy.close(); await db.end();
process.exit(fail ? 1 : 0);

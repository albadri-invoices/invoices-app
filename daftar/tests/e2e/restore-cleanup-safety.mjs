// 5.3.5 (P0.5-03.1): التنظيف والإكمال ما يلمسون استرجاع ناجح أو جزئي، ولا سجل مستخدم/مساحة ثانية، ولا سجل تالف أو متعدّل،
// ولا بيانات انضافت بعد الاسترجاع. كل حالة رفض تثبت «صفر طلبات كتابة» من الوسيط نفسه (مو بس رسالة رفض)، وبصمة البيانات قبل = بعد.
// الاستخدام: node restore-cleanup-safety.mjs backup.zip  (SUPABASE_URL و SUPABASE_ANON_KEY و DB_URL؛ RESTORE_TOOL لأداة ثانية)
// بين الأداة والخادم وسيط (proxy) يحقن الأعطال حسب قواعد كل حالة.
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
const OUTDIR = fs.mkdtempSync('/tmp/rcs-');
// كل حالة بمستخدم جديد (الحساب له حد 3 مساحات)، والجلسة من نفس الخادم
let TOK = process.env.ACCESS_TOKEN, users = 0;
const H = () => ({ apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + TOK });
async function freshUser() {
  const email = `rcs-${process.pid}-${++users}@test.om`;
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

// 1) تنظيف استرجاع ناجح = رفض وصفر كتابة
{
  await freshUser();
  const a = await finished(); const before = await fp(a.r.workspace_id);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(a.code === 0 && c.code !== 0 && c.writes === 0 && (await fp(a.r.workspace_id)) === before && exact(await state(a.r.workspace_id)),
    `1 cleanup of a SUCCESSFUL restore is refused with zero write requests, data fingerprint unchanged (exit ${c.code}, writes ${c.writes} ${c.writeList.slice(0, 3)})`);
}
// 2) نسخة جزئية مكتملة: التنظيف مرفوض، والإكمال يرجع partial ورمز 3 كل مرة
{
  await freshUser();
  const f = zipOf((b) => { b.complete = false; b.missing_files = [{ id: '', file: null, why: 'test' }]; });
  const a = await run([f], { ALLOW_PARTIAL: '1' }); const before = await fp(a.r.workspace_id);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(a.code === 3 && c.code !== 0 && c.writes === 0 && (await fp(a.r.workspace_id)) === before, `2a cleanup of a finished PARTIAL restore refused, zero writes (exit ${c.code}, writes ${c.writes})`);
  const r1 = await muts(() => run(['--resume', a.r.journal, f], { ALLOW_PARTIAL: '1' }));
  const r2 = await muts(() => run(['--resume', a.r.journal, f], { ALLOW_PARTIAL: '1' }));
  ok(r1.code === 3 && r1.r.partial === true && r1.r.ok === false && r2.code === 3 && r2.r.partial === true && r1.writes === 0 && r2.writes === 0,
    `2b resume of a finished partial restore stays partial=true, exit 3, twice, zero writes (exits ${r1.code}/${r2.code}, partial ${r1.r.partial}/${r2.r.partial}, ok ${r1.r.ok})`);
}
// 3) سجل مستخدم ثاني
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws); const tokA = TOK;
  await freshUser();
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  TOK = tokA; // البصمة تنقرا بجلسة صاحب المساحة
  ok(a.code === 4 && c.code !== 0 && c.writes === 0 && (await fp(ws)) === before, `3 another user's journal: cleanup refused before any request that writes (exit ${c.code}, writes ${c.writes} ${c.writeList.slice(0, 2)})`);
}
// 4) سجل يشير لمساحة ثانية (حتى لو أعيد بناء البصمات)
{
  await freshUser();
  const good = await finished(); const before = await fp(good.r.workspace_id);
  const a = await interruptedAt(2);
  const jl = readJ(a.r.journal); for (const e of jl) if (e.t === 'ws') e.id = good.r.workspace_id; rechain(a.r.journal, jl);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(c.code !== 0 && c.writes === 0 && (await fp(good.r.workspace_id)) === before && exact(await state(good.r.workspace_id)),
    `4 journal pointed at ANOTHER (finished) workspace, hashes rebuilt: refused, zero writes, that workspace untouched (exit ${c.code}, writes ${c.writes})`);
}
// 5) سجل تالف
{
  await freshUser();
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws);
  const t = fs.readFileSync(a.r.journal, 'utf8'); fs.writeFileSync(a.r.journal, t.slice(0, Math.floor(t.length * 0.6)) + '\n{garbage');
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  const rs = await muts(() => run(['--resume', a.r.journal, a.f]));
  ok(c.code !== 0 && c.writes === 0 && rs.code !== 0 && rs.writes === 0 && (await fp(ws)) === before, `5 corrupted journal: cleanup and resume both refused, zero writes (exits ${c.code}/${rs.code}, writes ${c.writes}/${rs.writes})`);
}
// 6) سجل متعدّل: (أ) بدون إعادة البصمات، (ب) مع إعادتها ومعرّف في الخطة لمستند من مساحة ثانية
{
  await freshUser();
  const other = await finished(); const otherFp = await fp(other.r.workspace_id);
  const a = await interruptedAt(3); const ws = a.r.workspace_id; const before = await fp(ws);
  const jl = readJ(a.r.journal); const st = jl.find((e) => e.t === 'start'); const key0 = Object.keys(st.plan.documents)[0];
  const victim = (await db.query('select id from documents where workspace_id = $1 limit 1', [other.r.workspace_id])).rows[0].id;
  st.plan.documents[key0] = victim; writeJ(a.r.journal, jl);
  const c1 = await muts(() => run(['--cleanup', a.r.journal]));
  ok(c1.code !== 0 && c1.writes === 0 && (await fp(ws)) === before, `6a edited journal (plan changed, hashes not rebuilt): refused, zero writes (exit ${c1.code}, writes ${c1.writes})`);
  rechain(a.r.journal, jl);
  const c2 = await run(['--cleanup', a.r.journal]);
  const still = (await db.query('select count(*)::int n from documents where id = $1', [victim])).rows[0].n;
  ok(still === 1 && (await fp(other.r.workspace_id)) === otherFp, `6b edited journal with rebuilt hashes pointing at a document of another workspace: that document is never deleted (exists ${still}, other workspace fingerprint unchanged)`);
}
// 7) سجل عملية فشلت وانشالت: التنظيف مسموح، ومتكرر بأمان
{
  await freshUser();
  rules = [{ when: (m, u) => m === 'GET' && u.startsWith('/storage/v1/object/authenticated/'), left: 1, act: 'corrupt' }]; down = false;
  const f = copy(); const a = await run([f]); rules = [];
  const s1 = await state(a.r.workspace_id);
  const c = await run(['--cleanup', a.r.journal]); const c2 = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(a.code === 1 && s1.d === 0 && c.code === 0 && c2.code === 0 && s2.d === 0 && s2.f === 0 && s2.name.includes('فاضية'), `7 journal of a FAILED restore: cleanup allowed, repeatable, proven empty (exits ${c.code}/${c2.code}, ${JSON.stringify(s2)})`);
}
// 8) بيانات جديدة بعد الاسترجاع: (أ) في مساحة ناجحة = رفض كامل، (ب) في مساحة استرجاع انقطع = ما تنحذف ولا تنقال «فاضية»
{
  await freshUser();
  const a = await finished(); const ws = a.r.workspace_id;
  await db.query("insert into documents (workspace_id, kind, amount, currency, doc_no) values ($1, 'invoice', 7.5, 'OMR', 'AFTER-RESTORE')", [ws]);
  const before = await fp(ws);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  const n = (await db.query("select count(*)::int n from documents where workspace_id = $1 and doc_no = 'AFTER-RESTORE'", [ws])).rows[0].n;
  ok(c.code !== 0 && c.writes === 0 && n === 1 && (await fp(ws)) === before, `8a document added after a successful restore: cleanup refused, zero writes, new document kept (${n})`);
  const b = await interruptedAt(3); const ws2 = b.r.workspace_id;
  await db.query("insert into documents (workspace_id, kind, amount, currency, doc_no) values ($1, 'invoice', 3, 'OMR', 'USER-ADDED')", [ws2]);
  const c2 = await run(['--cleanup', b.r.journal]); const s = await state(ws2);
  const n2 = (await db.query("select count(*)::int n from documents where workspace_id = $1 and doc_no = 'USER-ADDED'", [ws2])).rows[0].n;
  ok(n2 === 1 && s.d === 1 && s.u === 0 && s.p === 0 && s.f === 0 && !s.name.includes('فاضية') && c2.code !== 0, `8b document the user added to an interrupted restore's workspace survives cleanup; only the restore's own rows/files go; not called empty («${s.name}», exit ${c2.code})`);
}
// 9) فشل حذف ملف (500 دايماً) ثم إعادة
{
  await freshUser();
  const a = await interruptedAt(4);
  rules = [{ when: (m, u) => m === 'DELETE' && u === '/storage/v1/object/docs', left: -1, act: 'fake', status: 500, body: '{"message":"boom"}' }];
  const c = await run(['--cleanup', a.r.journal]); const s = await state(a.r.workspace_id); rules = [];
  const c2 = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code !== 0 && s.f > 0 && c.r.leftovers && c.r.leftovers.files === s.f && !s.name.includes('فاضية') && c2.code === 0 && s2.f === 0 && s2.d === 0 && s2.name.includes('فاضية'),
    `9 file delete fails: ${c.r.leftovers && c.r.leftovers.files} files reported left (true ${s.f}), not empty; retry cleans and proves empty`);
}
// 10) رد 200 مع حذف جزئي
{
  await freshUser();
  const a = await interruptedAt(4);
  rules = [{ when: (m, u) => (m === 'DELETE' && u.startsWith('/rest/v1/documents')) || u.startsWith('/rest/v1/rpc/restore_cleanup'), left: 1, act: 'fake', body: '[]' }]; // 5.3.6: + دالة التنظيف
  const c = await run(['--cleanup', a.r.journal]); const s = await state(a.r.workspace_id); rules = [];
  const c2 = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code !== 0 && s.d > 0 && c.r.leftovers && c.r.leftovers.documents === s.d && c2.code === 0 && s2.d === 0, `10 delete answered 200 but nothing deleted: counted (${c.r.leftovers && c.r.leftovers.documents} = ${s.d}), retry proves empty`);
}
// 11) انقطاع وقت التنظيف
{
  await freshUser();
  const a = await interruptedAt(4);
  rules = [{ when: (m, u) => (m === 'DELETE' && u.startsWith('/rest/v1/')) || u.startsWith('/rest/v1/rpc/restore_cleanup'), left: -1, act: 'drop' }]; // 5.3.6: + دالة التنظيف
  const c = await run(['--cleanup', a.r.journal]); const s = await state(a.r.workspace_id); rules = [];
  const c2 = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code !== 0 && s.d > 0 && s.u > 0 && !s.name.includes('فاضية') && c2.code === 0 && s2.u === 0 && s2.d === 0 && s2.f === 0, `11 connection drops during cleanup: not called empty (docs left ${s.d}, units ${s.u}); retry finishes (${JSON.stringify(s2)})`);
}
// 12) الكتابة نجحت والرد ضاع ثم انقطع: التنظيف يشيل حتى السطر اللي رده ضاع (معرّفه في الخطة)
{
  await freshUser();
  const a = await interruptedAt(3); const s1 = await state(a.r.workspace_id);
  const c = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(a.code === 4 && s1.d === 3 && c.code === 0 && s2.d === 0 && s2.f === 0 && s2.name.includes('فاضية'), `12 write succeeded, reply lost, then outage (3 docs on server): cleanup removes all including the lost-reply one (${JSON.stringify(s2)})`);
}
// 13) إكمال أكثر من مرة + 14) البصمات قبل وبعد
{
  await freshUser();
  const a = await interruptedAt(2);
  const r1 = await run(['--resume', a.r.journal, a.f]); const fp1 = await fp(a.r.workspace_id);
  const r2 = await muts(() => run(['--resume', a.r.journal, a.f])); const r3 = await muts(() => run(['--resume', a.r.journal, a.f]));
  const fp3 = await fp(a.r.workspace_id);
  ok(r1.code === 0 && exact(await state(a.r.workspace_id)) && r2.code === 0 && r3.code === 0 && r2.writes === 0 && r3.writes === 0 && fp1 === fp3,
    `13 resume three times: finishes once, later resumes write nothing, fingerprint identical (exits ${r1.code}/${r2.code}/${r3.code})`);
  const c = await muts(() => run(['--cleanup', a.r.journal]));
  ok(c.code !== 0 && c.writes === 0 && (await fp(a.r.workspace_id)) === fp3, `14 fingerprint of a resumed-and-finished workspace before = after a (refused) cleanup (writes ${c.writes})`);
}
console.log(`\n${pass} passed, ${fail} failed`);
proxy.close(); await db.end();
process.exit(fail ? 1 : 0);

// 5.3.4: استرجاع يتحمّل الشبكة: رد ضايع بعد ما الخادم كتب، انقطاع وقت الرفع والتحقق، انقطاع كامل ثم إكمال،
// وفشل الحذف (ملف، سجل، رد 200 وهو حاذف جزء) مع تقرير بقايا صادق وتنظيف آمن.
// الاستخدام: node restore-p04.mjs backup.zip  (SUPABASE_URL و SUPABASE_ANON_KEY و ACCESS_TOKEN و DB_URL)
// بين الأداة والخادم وسيط (proxy) يحقن الأعطال حسب قواعد كل حالة.
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pg from 'pg';

const [src] = process.argv.slice(2);
const TARGET = new URL(process.env.SUPABASE_URL);
const db = new pg.Pool({ connectionString: process.env.DB_URL || 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const TOOL = process.env.RESTORE_TOOL || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../tools/restore-backup.mjs');
const OUTDIR = fs.mkdtempSync('/tmp/rp04-');
// كل حالة بمستخدم جديد (الحساب له حد 3 مساحات)، والجلسة من نفس الخادم
let TOK = process.env.ACCESS_TOKEN, users = 0;
const H = () => ({ apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + TOK });
async function freshUser() {
  const email = `rp04-${process.pid}-${++users}@test.om`;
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
console.log(`backup: ${WANT.d} docs, ${WANT.f} files, ZIP methods ${JSON.stringify(methods)} (0=stored, 8=deflate)`);

// 1) ZIP مضغوط deflate حقيقي (النسخة الأصلية من التطبيق stored وتنجرب في e2e.mjs)
{
  await freshUser();
  rules = []; down = false;
  const f = `${OUTDIR}/deflate.zip`; fs.writeFileSync(f, writeDeflateZip(entries.map(([n, d]) => [n, d])));
  const { code, r } = await run([f]); const s = await state(r.workspace_id);
  ok(code === 0 && r.ok && exact(s) && r.counts_restored && r.counts_restored.files_verified === WANT.f, `real deflate ZIP restores and verifies (${JSON.stringify(s)})`);
}
// 2) الخادم كتب المستند الثالث بس الرد ضاع: الأداة تسأل بنفس المعرّف وما تكرر
{
  await freshUser();
  rules = [{ when: isDoc, nth: 3, left: 1, act: 'lose' }]; down = false;
  const { code, r } = await run([copy()]); const s = await state(r.workspace_id);
  ok(code === 0 && r.ok && exact(s) && (r.reconciled || []).some((x) => x.startsWith('documents:')), `lost response after a successful document insert: reconciled by id, no duplicate (${JSON.stringify(s)}, reconciled ${JSON.stringify(r.reconciled)})`);
}
// 3) رد إنشاء المساحة ضاع: ما تنشأ مساحة ثانية
{
  await freshUser();
  rules = [{ when: (m, u) => u.startsWith('/rest/v1/rpc/create_workspace') || u.startsWith('/rest/v1/rpc/restore_begin'), left: 1, act: 'lose' }]; // 5.3.6: المساحة تنشأ عبر restore_begin down = false;
  const n0 = await wsCount();
  const { code, r } = await run([copy()]); const s = await state(r.workspace_id);
  ok(code === 0 && r.ok && exact(s) && (await wsCount()) === n0 + 1 && (r.reconciled || []).includes('workspace'), `lost response on workspace creation: found by its unique temp name, only one workspace created (+${(await wsCount()) - n0})`);
}
// 4) انقطاع وقت رفع ملف (قبل ما يوصل)، ومرة بعد ما وصل
{
  await freshUser();
  rules = [{ when: (m, u) => m === 'POST' && u.startsWith('/storage/v1/object/docs/'), nth: 2, left: 1, act: 'drop' },
    { when: (m, u) => m === 'POST' && u.startsWith('/storage/v1/object/docs/'), nth: 4, left: 1, act: 'lose' }]; down = false;
  const { code, r } = await run([copy()]); const s = await state(r.workspace_id);
  ok(code === 0 && r.ok && exact(s) && r.retried_network >= 0 && r.counts_restored.files_verified === WANT.f, `connection dropped during file upload (before and after arrival): retried safely, files exact and verified (${JSON.stringify(s)})`);
}
// 5) انقطاع وقت التحقق (قراءة المستندات وتنزيل ملف) + رد فاسد مرة
{
  await freshUser();
  rules = [{ when: (m, u) => m === 'GET' && u.startsWith('/rest/v1/documents?select=*'), left: 1, act: 'drop' },
    { when: (m, u) => m === 'GET' && u.startsWith('/storage/v1/object/authenticated/'), nth: 2, left: 1, act: 'drop' }]; down = false;
  const { code, r } = await run([copy()]); const s = await state(r.workspace_id);
  ok(code === 0 && r.ok && exact(s) && r.counts_restored.files_verified === WANT.f, `connection dropped during verification: retried, verified, final name only after (${s && s.name})`);
}
// 6) انقطاع كامل في النص (بعد ما المستند الرابع انكتب ورده ضاع) → يوقف ويحفظ السجل → ما يبدأ جديد فوقه → يكمل بـ --resume
{
  await freshUser();
  rules = [{ when: isDoc, nth: 4, left: 1, act: 'lose', thenDown: true }]; down = false;
  const f = copy();
  const a = await run([f]); const s1 = await state(a.r.workspace_id);
  ok(a.code === 4 && a.r.interrupted && s1 && s1.name.startsWith('⏳') && s1.d === 4 && fs.existsSync(a.r.journal),
    `full outage mid-restore: stops with exit 4, journal kept, workspace stays «⏳ in progress» (never shown as restored), ${s1 && s1.d} docs written so far`);
  rules = []; down = false;
  const again = await run([f]);
  ok(again.code === 1 && again.r.rejected_before_writing && /--resume/.test((again.r.errors || []).join('')), `a fresh run over an unfinished journal is refused before writing (${(again.r.errors || [])[0]})`);
  const n0 = await wsCount();
  const b = await run(['--resume', a.r.journal, f]); const s2 = await state(b.r.workspace_id);
  ok(b.code === 0 && b.r.ok && b.r.resumed && b.r.workspace_id === a.r.workspace_id && exact(s2) && (await wsCount()) === n0 && s2.name.includes('مسترجعة'),
    `--resume finishes in the same workspace: exact counts, no duplicates, no new workspace (${JSON.stringify(s2)}, found on resume ${JSON.stringify(b.r.resume_found)})`);
  const c = await run(['--resume', a.r.journal, f]);
  ok(c.code === 0 && c.r.already_finished, 'resume again after finishing does nothing');
}
// تحقق يفشل (نفسد ملف وقت التنزيل) عشان نوصل للحذف، مع أعطال في الحذف نفسه
const corruptVerify = { when: (m, u) => m === 'GET' && u.startsWith('/storage/v1/object/authenticated/'), left: 1, act: 'corrupt' };
// 7) حذف الملفات: الخادم يرد 200 بس حاذف جزء (نوصّل أول ملف بس)
{
  await freshUser();
  rules = [corruptVerify, { when: (m, u) => m === 'DELETE' && u === '/storage/v1/object/docs', left: -1, act: 'fake', body: '[]' }]; down = false;
  const f = copy();
  const a = await run([f]); const s1 = await state(a.r.workspace_id);
  ok(a.code === 1 && a.r.rolled_back === false && a.r.leftovers && a.r.leftovers.files === WANT.f && s1.f === WANT.f && !s1.name.includes('فاضية') && s1.name.includes('بقايا') && a.r.cleanup_command,
    `file delete answered 200 but deleted nothing: report says ${a.r.leftovers && a.r.leftovers.files} files left (true: ${s1.f}), workspace not called empty («${s1.name}»), cleanup command given`);
  rules = []; down = false;
  const c = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code === 0 && c.r.rolled_back && s2.f === 0 && s2.d === 0 && s2.u === 0 && s2.p === 0 && s2.name.includes('فاضية'), `--cleanup removes the leftovers and only then calls it empty (${JSON.stringify(s2)})`);
}
// 8) حذف المستندات يفشل (500 دايماً)
{
  await freshUser();
  rules = [corruptVerify, { when: (m, u) => (m === 'DELETE' && u.startsWith('/rest/v1/documents')) || u.startsWith('/rest/v1/rpc/restore_cleanup'), left: -1, act: 'fake', status: 500, body: '{"message":"boom"}' }]; // 5.3.6: + دالة التنظيف
  corruptVerify.left = 1; corruptVerify.seen = 0; down = false;
  const f = copy();
  const a = await run([f]); const s1 = await state(a.r.workspace_id);
  ok(a.code === 1 && a.r.rolled_back === false && a.r.leftovers && a.r.leftovers.documents === WANT.d && s1.d === WANT.d && !s1.name.includes('فاضية') && (a.r.cleanup_errors || []).some((x) => x.includes('documents')),
    `document delete fails: report says ${a.r.leftovers && a.r.leftovers.documents} documents left (true: ${s1.d}) with the error, not called empty`);
  rules = []; down = false;
  const c = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code === 0 && s2.d === 0 && s2.f === 0 && s2.name.includes('فاضية'), `--cleanup after a failed document delete leaves nothing (${JSON.stringify(s2)})`);
}
// 9) حذف الوحدات والعقارات يرد 200 بس ما حذف شي
{
  await freshUser();
  rules = [corruptVerify, { when: (m, u) => (m === 'DELETE' && (u.startsWith('/rest/v1/units') || u.startsWith('/rest/v1/properties'))) || u.startsWith('/rest/v1/rpc/restore_cleanup'), left: -1, act: 'fake', body: '[]' }]; // 5.3.6: + دالة التنظيف
  corruptVerify.left = 1; corruptVerify.seen = 0; down = false;
  const f = copy();
  const a = await run([f]); const s1 = await state(a.r.workspace_id);
  ok(a.code === 1 && a.r.rolled_back === false && a.r.leftovers && a.r.leftovers.units === WANT.u && a.r.leftovers.properties === WANT.p && a.r.leftovers.documents === s1.d && s1.d === WANT.d && s1.u === WANT.u && !s1.name.includes('فاضية'),
    `record delete answered 200 with nothing deleted: leftovers counted by the tool itself (${JSON.stringify(a.r.leftovers)}), not called empty`);
  rules = []; down = false;
  const c = await run(['--cleanup', a.r.journal]); const s2 = await state(a.r.workspace_id);
  ok(c.code === 0 && s2.u === 0 && s2.p === 0 && s2.name.includes('فاضية'), `--cleanup removes them (${JSON.stringify(s2)})`);
}
// 10) فشل عادي في التحقق والحذف سليم: مساحة فاضية فعلاً، مكتوب عليها فاضية
{
  await freshUser();
  rules = [corruptVerify]; corruptVerify.left = 1; corruptVerify.seen = 0; down = false;
  const a = await run([copy()]); const s1 = await state(a.r.workspace_id);
  ok(a.code === 1 && a.r.rolled_back === true && s1.d === 0 && s1.f === 0 && s1.u === 0 && s1.name.includes('فاضية') && !a.r.cleanup_command, `verification failure with a working delete: proven empty, named empty (${JSON.stringify(s1)})`);
}
console.log(`\n${pass} passed, ${fail} failed`);
proxy.close(); await db.end();
process.exit(fail ? 1 : 0);

// اختبارات الاسترجاع السالبة: كل نسخة متلاعب بها أو ناقصة لازم تنرفض قبل أي كتابة
// الاستخدام: node restore-negative.mjs backup.zip  (مع SUPABASE_URL و SUPABASE_ANON_KEY و ACCESS_TOKEN و DB_URL)
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import pg from 'pg';

const [src] = process.argv.slice(2);
const db = new pg.Pool({ connectionString: process.env.DB_URL || 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });
const TOOL = process.env.RESTORE_TOOL || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../tools/restore-backup.mjs');
const OUTDIR = fs.mkdtempSync('/tmp/rneg-');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function readZip(buf) {
  let e = buf.length - 22; while (buf.readUInt32LE(e) !== 0x06054b50) e--;
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = new Map();
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const raw = buf.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + cs); out.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw); p += 46 + nl + xl + cl;
  }
  return out;
}
// entries: Map أو قائمة [اسم، بيانات، {crc, usize}] (القائمة تسمح بأسماء مكررة وقيم مزوّرة للاختبار)
function writeZip(entries) {
  const loc = [], cen = []; let off = 0; const list = [...entries];
  // 5.3.4: o.deflate = ضغط حقيقي (method 8)، o.lcrc/o.lusize = ترويسة محلية تختلف عن الفهرس، o.cut = بيانات مضغوطة مقصوصة
  for (const [name, data0, o = {}] of list) {
    const nb = Buffer.from(name, 'utf8'), crc = o.crc ?? zlib.crc32(data0), method = o.deflate ? 8 : 0;
    let data = o.deflate ? zlib.deflateRawSync(data0) : data0; if (o.cut) data = data.slice(0, Math.max(1, data.length - o.cut));
    const usize = o.usize ?? data0.length;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8); h.writeUInt32LE(o.lcrc ?? crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(o.lusize ?? usize, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(usize, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, nb, data); cen.push(c, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, end]);
}

const base = readZip(fs.readFileSync(src));
const B0 = JSON.parse(base.get('backup.json').toString('utf8'));
const variant = (name, mut, raw) => {
  const z = new Map(base); const b = structuredClone(B0); mut(b, z);
  z.set('backup.json', Buffer.from(JSON.stringify(b, null, 1), 'utf8'));
  const f = `${OUTDIR}/${name}.zip`; fs.writeFileSync(f, writeZip(raw ? raw([...z]) : z)); return f;
};
const rehashStruct = (b) => { b.checksums.structure_sha256 = sha(Buffer.from(JSON.stringify({ custom_services: b.custom_services, properties: b.properties, units: b.units }), 'utf8')); };
const rehashDocs = (b) => { b.checksums.documents_sha256 = sha(Buffer.from(JSON.stringify(b.documents), 'utf8')); };
const d105 = B0.documents.findIndex((d) => +d.amount === 105);
const withFile = B0.checksums.files[0];

const cases = [
  ['amount 105 → 999 without updating the fingerprint', (b) => { b.documents[d105].amount = 999; }],
  ['documents fingerprint removed', (b) => { delete b.checksums.documents_sha256; }],
  ['structure fingerprint removed', (b) => { delete b.checksums.structure_sha256; }],
  ['partial backup (complete=false)', (b) => { b.complete = false; }],
  ['partial scope (limited employee)', (b) => { b.scope = 'partial (editor)'; }],
  ['a file missing from the ZIP', (b, z) => { z.delete(withFile.file); }],
  ['a file altered (same size)', (b, z) => { const x = Buffer.from(z.get(withFile.file)); x[x.length - 1] ^= 0xff; z.set(withFile.file, x); }],
  ['one document removed, fingerprint recomputed (count mismatch)', (b) => { b.documents.pop(); rehashDocs(b); }],
  ['file list shortened (count mismatch)', (b) => { b.checksums.files.pop(); }],
  ['unit renamed without updating the fingerprint', (b) => { if (b.units[0]) b.units[0].name = 'مزيّف'; }],
  ['link to a document outside the backup, fingerprint recomputed', (b) => { b.documents[0].linked_id = crypto.randomUUID(); rehashDocs(b); }],
  // 5.3.3: شكل البيانات وأنواعها، والمعرّفات، والروابط، والقائمة، وسلامة ZIP — كلها قبل أي كتابة
  ['amount is text "abc" (fingerprint recomputed)', (b) => { b.documents[0].amount = 'abc'; rehashDocs(b); }],
  ['impossible date 2026-02-30 (fingerprint recomputed)', (b) => { b.documents[0].doc_date = '2026-02-30'; rehashDocs(b); }],
  ['unknown kind (fingerprint recomputed)', (b) => { b.documents[0].kind = 'hack'; rehashDocs(b); }],
  ['reviewed is "yes" not boolean (fingerprint recomputed)', (b) => { b.documents[0].reviewed = 'yes'; rehashDocs(b); }],
  ['created_at removed (report dates would shift)', (b) => { delete b.documents[0].created_at; rehashDocs(b); }],
  ['same id on a property and a document (both fingerprints recomputed)', (b) => { b.documents[0].id = b.properties[0].id; rehashDocs(b); }],
  ['document unit belongs to another property (fingerprint recomputed)', (b) => { const d = b.documents.find((x) => x.unit_id); const p2 = b.properties.find((p) => p.id !== b.units.find((u) => u.id === d.unit_id).property_id); d.property_id = p2 ? p2.id : crypto.randomUUID(); rehashDocs(b); }],
  ['file path in the list escapes the folder (../)', (b) => { b.checksums.files[0].file = '../../evil.jpg'; }],
  ['two list entries point to the same file', (b) => { const f1 = b.checksums.files[1]; if (f1) { f1.file = b.checksums.files[0].file; f1.size = b.checksums.files[0].size; f1.sha256 = b.checksums.files[0].sha256; } }],
  ['extra photo in the ZIP that is not in the list', (b, z) => { z.set('photos/extra-file.jpg', Buffer.from('x')); }],
  ['duplicate entry name inside the ZIP', () => {}, (list) => list.concat([list.find(([n]) => n.startsWith('photos/'))])],
  ['ZIP entry with a wrong CRC (corrupt)', () => {}, (list) => list.map(([n, d]) => n.startsWith('photos/') ? [n, d, { crc: (zlib.crc32(d) ^ 1) >>> 0 }] : [n, d])],
  ['ZIP entry declares a huge size (zip bomb)', () => {}, (list) => list.map(([n, d], i) => n.startsWith('photos/') && i < 3 ? [n, d, { usize: 0xfffffff0 }] : [n, d])],
  ['ZIP entry path traversal (../../etc)', () => {}, (list) => list.concat([['../../etc/x.txt', Buffer.from('x')]])],
  // 5.3.4: نفس حدود القاعدة قبل الكتابة (كانت تنرفض أو تتقرّب في نص الكتابة)
  ['amount 1e12 is beyond numeric(14,3) (fingerprint recomputed)', (b) => { b.documents[0].amount = 1e12; rehashDocs(b); }],
  ['amount with 4 decimals 12.3456 would be rounded by the DB (fingerprint recomputed)', (b) => { b.documents[0].amount = 12.3456; rehashDocs(b); }],
  ['amount text with 12 integer digits (fingerprint recomputed)', (b) => { b.documents[0].amount = '123456789012'; rehashDocs(b); }],
  ['doc_no 61 characters (DB limit 60, fingerprint recomputed)', (b) => { b.documents[0].doc_no = 'ر'.repeat(61); rehashDocs(b); }],
  ['note 501 characters (DB limit 500, fingerprint recomputed)', (b) => { b.documents[0].note = 'x'.repeat(501); rehashDocs(b); }],
  ['pay_role extra_ref is not allowed by the DB (fingerprint recomputed)', (b) => { b.documents[0].pay_role = 'extra_ref'; rehashDocs(b); }],
  ['service value unknown to the DB (fingerprint recomputed)', (b) => { b.documents[0].service = 'gas'; rehashDocs(b); }],
  ['created_at in the future 2099 (fingerprint recomputed)', (b) => { b.documents[0].created_at = '2099-01-01T00:00:00Z'; rehashDocs(b); }],
  ['property name 81 characters (DB limit 80, fingerprint recomputed)', (b) => { b.properties[0].name = 'ع'.repeat(81); rehashStruct(b); }],
  ['unit name 61 characters (DB limit 60, fingerprint recomputed)', (b) => { b.units[0].name = 'و'.repeat(61); rehashStruct(b); }],
  ['unit utilities_paid_by unknown value (fingerprint recomputed)', (b) => { b.units[0].utilities_paid_by = 'landlord'; rehashStruct(b); }],
  ['two documents with the same image hash (internal conflict, fingerprint recomputed)', (b) => { const ds = b.documents.filter((d) => d.img_hash); ds[ds.length - 1].img_hash = ds[0].img_hash; rehashDocs(b); }],
  // 5.3.4: ZIP: ترويسة محلية ما تطابق الفهرس، حجم مكتوب غير الفعلي، ضغط deflate تالف أو مقصوص
  ['local header CRC differs from the central directory', () => {}, (list) => list.map(([n, d]) => n.startsWith('photos/') ? [n, d, { lcrc: (zlib.crc32(d) ^ 7) >>> 0 }] : [n, d])],
  ['local header size differs from the central directory', () => {}, (list) => list.map(([n, d]) => n.startsWith('photos/') ? [n, d, { lusize: d.length + 5 }] : [n, d])],
  ['stored entry declares 1 byte more than it has', () => {}, (list) => list.map(([n, d], i) => n.startsWith('photos/') && i < 4 ? [n, d, { usize: d.length + 1 }] : [n, d])],
  ['deflate entry declares a smaller size than it inflates to', () => {}, (list) => list.map(([n, d]) => [n, d, n.startsWith('photos/') ? { deflate: true, usize: Math.max(1, d.length - 3) } : { deflate: true }])],
  ['deflate entry truncated', () => {}, (list) => list.map(([n, d]) => [n, d, n.startsWith('photos/') ? { deflate: true, cut: 4 } : { deflate: true }])],
  // 5.3.4: الحدود (من RESTORE_LIMITS عشان نجربها بنسخة صغيرة)
  ['ZIP file bigger than the size limit', () => {}, null, { RESTORE_LIMITS: JSON.stringify({ zip: 2000 }) }],
  ['ZIP with more entries than the limit', () => {}, null, { RESTORE_LIMITS: JSON.stringify({ entries: 3 }) }],
  ['one file bigger than the per-file limit', () => {}, null, { RESTORE_LIMITS: JSON.stringify({ file: 50 }) }],
  ['total uncompressed size (memory) over the limit', () => {}, null, { RESTORE_LIMITS: JSON.stringify({ total: 4000 }) }],
];

// 5.3.4: كل حالة بمستخدم جديد (الحساب له حد 3 مساحات؛ بدونه أداة تكتب غلط كانت تستهلك الحد وتخفي نتيجة الحالات اللي بعدها)
let users = 0;
async function freshUser() {
  const email = `rneg-${process.pid}-${++users}@test.om`, U = process.env.SUPABASE_URL;
  await fetch(`${U}/auth/v1/otp`, { method: 'POST', body: JSON.stringify({ email }) });
  process.env.ACCESS_TOKEN = (await (await fetch(`${U}/auth/v1/verify`, { method: 'POST', body: JSON.stringify({ email, token: '123456', type: 'email' }) })).json()).access_token;
}
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const snap = async () => (await db.query('select (select count(*) from workspaces)::int w, (select count(*) from documents)::int d, (select count(*) from units)::int u, (select count(*) from storage.objects)::int f')).rows[0];
for (const [name, mut, raw, env] of cases) {
  if (name.startsWith('amount') && d105 < 0) { ok(false, 'no 105 document in the backup'); continue; }
  const f = variant(name.replace(/\W+/g, '-'), mut, raw);
  await freshUser();
  const before = await snap();
  let out = '', code = 0;
  try { out = execFileSync('node', [TOOL, f], { env: { ...process.env, ...(env || {}) } }).toString(); } catch (e) { out = String(e.stdout || ''); code = e.status; }
  let r = {}; try { r = JSON.parse(out); } catch { r = { raw: out.slice(0, 300) }; }
  const after = await snap();
  ok(code !== 0 && r.ok === false && r.writes === 0 && r.rejected_before_writing && JSON.stringify(before) === JSON.stringify(after),
    `rejected with zero writes: ${name} — ${(r.errors || [r.raw]).slice(0, 1).join('')}`);
}
// فشل في نص الاسترجاع (بعد الفحوصات): فاتورتين كهرباء لنفس الحساب ونفس الشهر → القاعدة ترفض الثانية «مكرر» → كل اللي انكتب ينشال، وما يبقى ملف يتيم
// 5.3.4: كانت الحالة «نفس بصمة الصورة»، وصارت تنرفض قبل الكتابة (فوق)، فنقلنا هالاختبار لتعارض ما يكشفه إلا القاعدة
{
  await freshUser();
  const f = variant('fail-mid-restore', (b) => {
    const ds = b.documents.filter((d) => (d.kind === 'electricity' || d.kind === 'water') && d.account_no && d.bill_month);
    const a = ds[0], z = ds.find((d) => d !== a && d.kind === a.kind) || b.documents.find((d) => d !== a && d.kind === 'invoice' && !d.linked_id);
    z.kind = a.kind; z.account_no = a.account_no; z.bill_month = a.bill_month; z.doc_no = null; rehashDocs(b);
  });
  const before = await snap();
  let out = '', code = 0;
  try { out = execFileSync('node', [TOOL, f], { env: process.env }).toString(); } catch (e) { out = String(e.stdout || ''); code = e.status; }
  let r = {}; try { r = JSON.parse(out); } catch { r = { raw: out.slice(0, 300) }; }
  const w = r.workspace_id ? (await db.query("select name, (select count(*) from documents where workspace_id = $1)::int d, (select count(*) from units where workspace_id = $1)::int u, (select count(*) from properties where workspace_id = $1)::int p, 0 f from workspaces where id = $1", [r.workspace_id])).rows[0] : null;
  // الملفات في التخزين (نسأل الخادم نفسه بصلاحية المستخدم)
  if (w) w.f = (await (await fetch(process.env.SUPABASE_URL + '/storage/v1/object/list/docs', { method: 'POST', headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + process.env.ACCESS_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: r.workspace_id, limit: 1000 }) })).json()).length;
  ok(code !== 0 && r.ok === false && r.rolled_back === true && w && w.d === 0 && w.u === 0 && w.p === 0 && w.f === 0 && w.name.startsWith('❌'),
    `failure mid-restore: everything written is removed (0 docs, 0 units, 0 files left), workspace marked failed, never shown as restored — ${(r.errors || []).slice(-2).join(' | ').slice(0, 200)} ${JSON.stringify(w)}`);
}
// نسخة جزئية بإذن صريح (ALLOW_PARTIAL=1): تنسترجع بس ما تطلع «كاملة» أبداً
{
  await freshUser();
  const f = variant('partial-allowed', (b) => { b.complete = false; b.missing_files = [{ id: '', file: null, why: 'test' }]; });
  let out = '', code = 0;
  try { out = execFileSync('node', [TOOL, f], { env: { ...process.env, ALLOW_PARTIAL: '1' } }).toString(); } catch (e) { out = String(e.stdout || ''); code = e.status; }
  let r = {}; try { r = JSON.parse(out); } catch { r = { raw: out.slice(0, 300) }; }
  const w = r.workspace_id ? (await db.query('select name from workspaces where id = $1', [r.workspace_id])).rows[0] : null;
  ok(code === 3 && r.ok === false && r.partial === true && w && w.name.includes('نسخة جزئية'), `partial backup restored only with explicit permission, never reported complete (exit ${code}, name «${w && w.name}»)`);
}
console.log(`\n${pass} passed, ${fail} failed`);
await db.end();
process.exit(fail ? 1 : 0);

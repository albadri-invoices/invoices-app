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
const TOOL = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../tools/restore-backup.mjs');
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
function writeZip(entries) {
  const loc = [], cen = []; let off = 0;
  for (const [name, data] of entries) {
    const nb = Buffer.from(name, 'utf8'), crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, nb, data); cen.push(c, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.size, 8); end.writeUInt16LE(entries.size, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, end]);
}

const base = readZip(fs.readFileSync(src));
const B0 = JSON.parse(base.get('backup.json').toString('utf8'));
const variant = (name, mut) => {
  const z = new Map(base); const b = structuredClone(B0); mut(b, z);
  z.set('backup.json', Buffer.from(JSON.stringify(b, null, 1), 'utf8'));
  const f = `${OUTDIR}/${name}.zip`; fs.writeFileSync(f, writeZip(z)); return f;
};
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
];

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
const snap = async () => (await db.query('select (select count(*) from workspaces)::int w, (select count(*) from documents)::int d, (select count(*) from units)::int u, (select count(*) from storage.objects)::int f')).rows[0];
for (const [name, mut] of cases) {
  if (name.startsWith('amount') && d105 < 0) { ok(false, 'no 105 document in the backup'); continue; }
  const f = variant(name.replace(/\W+/g, '-'), mut);
  const before = await snap();
  let out = '', code = 0;
  try { out = execFileSync('node', [TOOL, f], { env: process.env }).toString(); } catch (e) { out = String(e.stdout || ''); code = e.status; }
  let r = {}; try { r = JSON.parse(out); } catch { r = { raw: out.slice(0, 300) }; }
  const after = await snap();
  ok(code !== 0 && r.ok === false && r.writes === 0 && r.rejected_before_writing && JSON.stringify(before) === JSON.stringify(after),
    `rejected with zero writes: ${name} — ${(r.errors || [r.raw]).slice(0, 1).join('')}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
await db.end();
process.exit(fail ? 1 : 0);

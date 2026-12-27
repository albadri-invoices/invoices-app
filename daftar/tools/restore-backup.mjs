#!/usr/bin/env node
// استرجاع نسخة احتياطية (ZIP من زر «تنزيل نسخة كاملة») إلى مساحة جديدة، والتحقق منها.
// الاستخدام:
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... ACCESS_TOKEN=<جلسة المستخدم> node tools/restore-backup.mjs backup.zip ["اسم المساحة"]
// - ينشئ مساحة جديدة باسم المستخدم (ما يلمس أي مساحة موجودة).
// - يتأكد من بصمة كل ملف (SHA-256) قبل رفعه، ويرفض النسخة لو ملف تغيّر.
// - بعد الاسترجاع يقارن كل مستند وكل ملف بالنسخة، ويطبع تقرير JSON. يرجع خطأ لو فيه أي اختلاف.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const [zipPath, wsName] = process.argv.slice(2);
const URL0 = process.env.SUPABASE_URL, ANON = process.env.SUPABASE_ANON_KEY, TOKEN = process.env.ACCESS_TOKEN;
if (!zipPath || !URL0 || !ANON || !TOKEN) { console.error('usage: SUPABASE_URL=.. SUPABASE_ANON_KEY=.. ACCESS_TOKEN=.. node tools/restore-backup.mjs backup.zip [name]'); process.exit(2); }

// ---- قراءة ZIP (stored أو deflate) ----
function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ملف ZIP غير صالح');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('فهرس ZIP تالف');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42); const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const raw = buf.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    out.set(name, method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : (() => { throw new Error('ضغط غير مدعوم ' + method); })());
    p += 46 + nl + xl + cl;
  }
  return out;
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const H = { apikey: ANON, Authorization: 'Bearer ' + TOKEN };
async function rest(method, path, body, extra = {}) {
  const r = await fetch(URL0 + '/rest/v1/' + path, { method, headers: { ...H, 'content-type': 'application/json', Prefer: 'return=representation', ...extra }, body: body == null ? undefined : JSON.stringify(body) });
  const t = await r.text(); const j = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${t.slice(0, 300)}`);
  return j;
}
async function all(path) {
  let out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(URL0 + '/rest/v1/' + path, { headers: { ...H, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
    if (!r.ok) throw new Error(`GET ${path}: ${r.status} ${await r.text()}`);
    const d = await r.json(); out = out.concat(d); if (d.length < 1000) return out;
  }
}
const CT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', xml: 'application/xml' };

const zip = readZip(fs.readFileSync(zipPath));
const b = JSON.parse(zip.get('backup.json').toString('utf8'));
if (!b.documents || !Array.isArray(b.documents)) throw new Error('backup.json ما فيه مستندات');
const report = { source_workspace: b.workspace, complete_backup: b.complete, counts_backup: b.counts, errors: [] };

// 1) تحقق من سلامة الملفات قبل أي كتابة
const manifest = new Map(((b.checksums || {}).files || []).map((f) => [f.doc_id, f]));
for (const [id, f] of manifest) {
  const data = zip.get(f.file);
  if (!data) report.errors.push(`ملف ناقص في ZIP: ${f.file}`);
  else if (sha(data) !== f.sha256 || data.length !== f.size) report.errors.push(`بصمة الملف ما تطابق: ${f.file}`);
}
if (b.checksums && b.checksums.documents_sha256) {
  // البصمة محسوبة على المستندات مع اسم الملف داخل النسخة
  const docsJson = JSON.stringify(b.documents);
  report.documents_hash_ok = sha(Buffer.from(docsJson, 'utf8')) === b.checksums.documents_sha256;
}
if (report.errors.length) { console.log(JSON.stringify(report, null, 1)); process.exit(1); }

// 2) مساحة جديدة
const ws = await rest('POST', 'rpc/create_workspace', { p_name: wsName || ((b.workspace && b.workspace.name) || 'نسخة') + ' (مسترجعة)' });
const wsId = typeof ws === 'string' ? ws : ws && (ws.id || ws.create_workspace || ws);
report.workspace_id = wsId;

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const catMap = new Map(), propMap = new Map(), unitMap = new Map(), docMap = new Map();
for (const c of b.custom_services || []) {
  const [r] = await rest('POST', 'categories', { ...pick(c, ['name', 'icon', 'keywords']), workspace_id: wsId });
  catMap.set(c.id, r.id);
}
for (const p of b.properties || []) {
  const [r] = await rest('POST', 'properties', { ...pick(p, ['name', 'city', 'notes']), workspace_id: wsId });
  propMap.set(p.id, r.id);
}
for (const u of b.units || []) {
  const [r] = await rest('POST', 'units', { ...pick(u, ['name', 'notes', 'elec_account', 'water_account', 'utilities_paid_by']), property_id: propMap.get(u.property_id), workspace_id: wsId });
  unitMap.set(u.id, r.id);
}

// 3) المستندات بنفس ترتيبها، بمعرّفات جديدة (المعرّف القديم ممكن يكون موجود في نفس القاعدة)
const COLS = ['account_no', 'amount', 'balance_due', 'bill_month', 'cancel_date', 'consumer_no', 'contract_no', 'currency', 'currency_confirmed', 'description',
  'direction', 'direction_manual', 'doc_date', 'doc_no', 'doc_subtype', 'due_date', 'end_date', 'extracted', 'img_hash', 'kind', 'landlord', 'lease_role',
  'lease_role_manual', 'monthly_rent', 'net_amount', 'note', 'paid_amount', 'party', 'property_text', 'ref_no', 'review_reasons', 'reviewed', 'service',
  'source', 'start_date', 'tenant', 'total_payable', 'vat_amount', 'vat_no', 'warranty_until'];
const docs = b.documents.slice().sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)) || String(x.id).localeCompare(String(y.id)));
let files = 0;
for (const d of docs) {
  const id = crypto.randomUUID(); docMap.set(d.id, id);
  const f = manifest.get(d.id);
  const path = f ? `${wsId}/${id}.${f.file.split('.').pop()}` : null;
  if (f) {
    const up = await fetch(`${URL0}/storage/v1/object/docs/${path}`, { method: 'POST', headers: { ...H, 'content-type': CT[f.file.split('.').pop()] || 'application/octet-stream', 'x-upsert': 'true' }, body: zip.get(f.file) });
    if (!up.ok) { report.errors.push(`رفع ${f.file}: ${up.status} ${await up.text()}`); continue; }
    files++;
  }
  const row = { ...pick(d, COLS), id, workspace_id: wsId, image_path: path,
    unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null, category_id: d.category_id ? catMap.get(d.category_id) || null : null };
  if (row.unit_id == null && d.property_id) row.property_id = propMap.get(d.property_id) || null;
  try { await rest('POST', 'documents', row); }
  catch (e) { report.errors.push(`مستند ${d.id}: ${e.message}`); }
}
// 4) الروابط اليدوية بعد ما كل المستندات صارت موجودة
for (const d of docs.filter((x) => x.link_manual)) {
  const nid = docMap.get(d.id);
  try { await rest('PATCH', `documents?id=eq.${nid}`, { link_manual: true, linked_id: d.linked_id ? docMap.get(d.linked_id) || null : null, unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null }); }
  catch (e) { report.errors.push(`ربط ${d.id}: ${e.message}`); }
}

// 5) تحقق: كل مستند وكل ملف
const got = await all(`documents?select=*&workspace_id=eq.${wsId}`);
const byId = new Map(got.map((x) => [x.id, x]));
const KEY = ['kind', 'amount', 'currency', 'currency_confirmed', 'doc_date', 'bill_month', 'doc_no', 'party', 'vat_amount', 'net_amount', 'paid_amount', 'balance_due', 'doc_subtype', 'contract_no', 'monthly_rent', 'start_date', 'end_date', 'img_hash'];
const norm = (v) => v == null ? null : typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v)) ? +v : String(v);
let fieldDiff = 0, linkDiff = 0, fileOk = 0;
for (const d of docs) {
  const r = byId.get(docMap.get(d.id));
  if (!r) { report.errors.push(`مستند ما رجع: ${d.id}`); continue; }
  for (const k of KEY) if (k in d && norm(d[k]) !== norm(r[k])) { fieldDiff++; if (fieldDiff <= 10) report.errors.push(`اختلاف ${k} في ${d.id}: ${d[k]} ≠ ${r[k]}`); }
  if ((d.unit_id ? unitMap.get(d.unit_id) : null) !== (r.unit_id || null)) { linkDiff++; report.errors.push(`الوحدة مختلفة في ${d.id}`); }
  if (d.linked_id && docMap.get(d.linked_id) !== r.linked_id) { linkDiff++; report.errors.push(`الربط مختلف في ${d.id}`); }
  const f = manifest.get(d.id);
  if (f) {
    const dl = await fetch(`${URL0}/storage/v1/object/authenticated/docs/${r.image_path}`, { headers: H });
    const data = dl.ok ? Buffer.from(await dl.arrayBuffer()) : null;
    if (data && sha(data) === f.sha256) fileOk++; else report.errors.push(`الملف بعد الاسترجاع ما يطابق: ${f.file}`);
  }
}
Object.assign(report, {
  counts_restored: { documents: got.length, properties: propMap.size, units: unitMap.size, services: catMap.size, files_uploaded: files, files_verified: fileOk },
  field_differences: fieldDiff, link_differences: linkDiff,
  ok: report.errors.length === 0 && got.length === b.documents.length && fileOk === manifest.size,
});
console.log(JSON.stringify(report, null, 1));
process.exit(report.ok ? 0 : 1);

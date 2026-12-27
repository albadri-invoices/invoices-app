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
  if (method !== 'GET') report.writes++;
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
const report = { ok: false, writes: 0, errors: [] };
const reject = () => { report.rejected_before_writing = true; console.log(JSON.stringify(report, null, 1)); process.exit(1); };
if (!zip.has('backup.json')) { report.errors.push('ما فيه backup.json'); reject(); }
let b;
try { b = JSON.parse(zip.get('backup.json').toString('utf8')); } catch { report.errors.push('backup.json تالف'); reject(); }
Object.assign(report, { source_workspace: b.workspace, complete_backup: b.complete, scope: b.scope, counts_backup: b.counts });
const ALLOW_PARTIAL = process.env.ALLOW_PARTIAL === '1';

// 1) فحص كامل قبل أي كتابة: أي خلل = رفض، وصفر كتابة
const E = (m) => report.errors.push(m);
const arr = (x) => Array.isArray(x) ? x : null;
const docsB = arr(b.documents), propsB = arr(b.properties), unitsB = arr(b.units), catsB = arr(b.custom_services);
if (b.format !== 2) E(`صيغة النسخة غير مدعومة (${b.format})`);
if (!docsB || !propsB || !unitsB || !catsB) E('أجزاء ناقصة في النسخة (المستندات أو العقارات أو الوحدات أو الخدمات)');
const ck = b.checksums || {};
if (!ck.documents_sha256) E('بصمة المستندات مفقودة');
if (!ck.structure_sha256) E('بصمة العقارات والوحدات والخدمات مفقودة');
if (!arr(ck.files)) E('قائمة بصمات الملفات مفقودة');
if (!ALLOW_PARTIAL) {
  if (b.complete !== true) E('النسخة مو كاملة (complete=false)');
  if (b.scope !== 'workspace') E(`النسخة جزئية حسب الصلاحية (${b.scope})`);
  if ((b.missing_files || []).length) E(`فيها ملفات ناقصة (${b.missing_files.length})`);
}
if (report.errors.length) reject();
if (sha(Buffer.from(JSON.stringify(docsB), 'utf8')) !== ck.documents_sha256) E('بصمة المستندات ما تطابق: النسخة متعدّلة أو تالفة');
if (sha(Buffer.from(JSON.stringify({ custom_services: catsB, properties: propsB, units: unitsB }), 'utf8')) !== ck.structure_sha256) E('بصمة العقارات والوحدات والخدمات ما تطابق');
const c = b.counts || {};
if (c.documents !== docsB.length) E(`عدد المستندات (${docsB.length}) ما يطابق المكتوب (${c.documents})`);
if (c.properties !== propsB.length || c.units !== unitsB.length || c.services !== catsB.length) E('عدد العقارات أو الوحدات أو الخدمات ما يطابق المكتوب');
if (c.files !== ck.files.length) E(`عدد الملفات (${ck.files.length}) ما يطابق المكتوب (${c.files})`);
const ids = new Set(docsB.map((d) => d.id));
if (ids.size !== docsB.length) E('معرّفات مستندات مكررة');
const manifest = new Map(ck.files.map((f) => [f.doc_id, f]));
if (manifest.size !== ck.files.length) E('ملفين لنفس المستند في القائمة');
for (const [id, f] of manifest) {
  if (!ids.has(id)) E(`ملف لمستند مو موجود: ${f.file}`);
  const data = zip.get(f.file);
  if (!data) E(`ملف ناقص في ZIP: ${f.file}`);
  else if (data.length !== f.size || sha(data) !== f.sha256) E(`بصمة الملف ما تطابق: ${f.file}`);
}
for (const d of docsB) {
  if (d.image_path && !manifest.has(d.id) && !ALLOW_PARTIAL) E(`مستند له أصل بس ملفه مو في النسخة: ${d.id}`);
  if (d.unit_id && !unitsB.some((u) => u.id === d.unit_id)) E(`مستند مربوط بوحدة مو في النسخة: ${d.id}`);
  if (d.property_id && !propsB.some((p) => p.id === d.property_id)) E(`مستند مربوط بعقار مو في النسخة: ${d.id}`);
  if (d.category_id && !catsB.some((x) => x.id === d.category_id)) E(`مستند مربوط بخدمة مو في النسخة: ${d.id}`);
  if (d.linked_id && !ids.has(d.linked_id)) E(`مستند مربوط بمستند مو في النسخة: ${d.id}`);
}
for (const u of unitsB) if (!propsB.some((p) => p.id === u.property_id)) E(`وحدة بدون عقارها: ${u.id}`);
if (report.errors.length) reject();
report.prechecks = 'passed';

// 2) مساحة جديدة
const ws = await rest('POST', 'rpc/create_workspace', { p_name: wsName || ((b.workspace && b.workspace.name) || 'نسخة') + ' (مسترجعة)' });
const wsId = typeof ws === 'string' ? ws : ws && (ws.id || ws.create_workspace || ws);
report.workspace_id = wsId;

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const catMap = new Map(), propMap = new Map(), unitMap = new Map(), docMap = new Map();
for (const c of catsB) {
  const [r] = await rest('POST', 'categories', { ...pick(c, ['name', 'icon', 'keywords']), workspace_id: wsId });
  catMap.set(c.id, r.id);
}
for (const p of propsB) {
  const [r] = await rest('POST', 'properties', { ...pick(p, ['name', 'city', 'notes']), workspace_id: wsId });
  propMap.set(p.id, r.id);
}
for (const u of unitsB) {
  const [r] = await rest('POST', 'units', { ...pick(u, ['name', 'notes', 'elec_account', 'water_account', 'utilities_paid_by']), property_id: propMap.get(u.property_id), workspace_id: wsId });
  unitMap.set(u.id, r.id);
}

// 3) المستندات بنفس ترتيبها، بمعرّفات جديدة (المعرّف القديم ممكن يكون موجود في نفس القاعدة)
const COLS = ['account_no', 'amount', 'balance_due', 'bill_month', 'cancel_date', 'consumer_no', 'contract_no', 'currency', 'currency_confirmed', 'description',
  'direction', 'direction_manual', 'doc_date', 'doc_no', 'doc_subtype', 'due_date', 'end_date', 'extracted', 'img_hash', 'kind', 'landlord', 'lease_role',
  'lease_role_manual', 'monthly_rent', 'net_amount', 'note', 'paid_amount', 'party', 'property_text', 'ref_no', 'review_reasons', 'reviewed', 'service',
  'source', 'start_date', 'tenant', 'total_payable', 'vat_amount', 'vat_no', 'warranty_until'];
const docs = docsB.slice().sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)) || String(x.id).localeCompare(String(y.id)));
let files = 0;
for (const d of docs) {
  const id = crypto.randomUUID(); docMap.set(d.id, id);
  const f = manifest.get(d.id);
  const path = f ? `${wsId}/${id}.${f.file.split('.').pop()}` : null;
  if (f) {
    report.writes++;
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

// 5) تحقق: كل حقل في كل مستند، والروابط، والعقارات والوحدات والخدمات، وكل ملف
const got = await all(`documents?select=*&workspace_id=eq.${wsId}`);
const byId = new Map(got.map((x) => [x.id, x]));
const norm = (v) => v == null || v === '' ? null : Array.isArray(v) ? JSON.stringify([...v].sort()) : typeof v === 'object' ? JSON.stringify(v)
  : typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v)) ? +v : String(v);
let fieldDiff = 0, linkDiff = 0, fileOk = 0, checked = 0;
const diff = (what) => { fieldDiff++; if (fieldDiff <= 20) report.errors.push(what); };
for (const d of docs) {
  const r = byId.get(docMap.get(d.id));
  if (!r) { report.errors.push(`مستند ما رجع: ${d.id}`); continue; }
  for (const k of COLS) { if (!(k in d)) continue; checked++; if (norm(d[k]) !== norm(r[k])) diff(`اختلاف ${k} في ${d.id}: ${JSON.stringify(d[k])} ≠ ${JSON.stringify(r[k])}`); }
  const want = (m, v) => v ? m.get(v) || '?' : null;
  for (const [k, m] of [['unit_id', unitMap], ['property_id', propMap], ['category_id', catMap], ['linked_id', docMap]])
    if (want(m, d[k]) !== (r[k] || null)) { linkDiff++; report.errors.push(`الرابط ${k} مختلف في ${d.id}`); }
  const f = manifest.get(d.id);
  if (f) {
    const dl = await fetch(`${URL0}/storage/v1/object/authenticated/docs/${r.image_path}`, { headers: H });
    const data = dl.ok ? Buffer.from(await dl.arrayBuffer()) : null;
    if (data && sha(data) === f.sha256) fileOk++; else report.errors.push(`الملف بعد الاسترجاع ما يطابق: ${f.file}`);
  }
}
const chk = async (table, src, map, keys) => {
  const rows = await all(`${table}?select=*&workspace_id=eq.${wsId}`); const m = new Map(rows.map((x) => [x.id, x]));
  if (rows.length !== src.length) report.errors.push(`${table}: العدد ${rows.length} ≠ ${src.length}`);
  for (const o of src) { const r = m.get(map.get(o.id)); if (!r) { report.errors.push(`${table}: ناقص ${o.id}`); continue; }
    for (const k of keys) if (norm(o[k]) !== norm(r[k])) diff(`${table}.${k} مختلف في ${o.id}`);
    if (table === 'units' && propMap.get(o.property_id) !== r.property_id) { linkDiff++; report.errors.push(`units.property_id مختلف في ${o.id}`); } }
};
await chk('categories', catsB, catMap, ['name', 'icon', 'keywords']);
await chk('properties', propsB, propMap, ['name', 'city', 'notes']);
await chk('units', unitsB, unitMap, ['name', 'notes', 'elec_account', 'water_account', 'utilities_paid_by']);
Object.assign(report, {
  counts_restored: { documents: got.length, properties: propMap.size, units: unitMap.size, services: catMap.size, files_uploaded: files, files_verified: fileOk },
  fields_checked: checked, field_differences: fieldDiff, link_differences: linkDiff,
});
report.ok = report.errors.length === 0 && got.length === docsB.length && fileOk === manifest.size && fieldDiff === 0 && linkDiff === 0;
console.log(JSON.stringify(report, null, 1));
process.exit(report.ok ? 0 : 1);

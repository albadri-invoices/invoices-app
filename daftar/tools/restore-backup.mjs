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

// ---- قراءة ZIP (stored أو deflate) مع فحص السلامة والحدود ----
// حدود: عدد الملفات، حجم كل ملف، والحجم الكلي بعد فك الضغط (حماية من ZIP المنفوخ)، وأسماء مكررة أو مسارات خطرة = رفض
const LIM = { entries: 60000, file: 30 * 1024 * 1024, total: 4 * 1024 * 1024 * 1024, json: 512 * 1024 * 1024 };
function readZip(buf) {
  const errs = [];
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ملف ZIP غير صالح');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = new Map();
  if (n > LIM.entries) throw new Error(`ZIP فيه ملفات أكثر من الحد (${n})`);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('فهرس ZIP تالف');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42); const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    p += 46 + nl + xl + cl;
    if (flags & 1) { errs.push(`ملف مشفّر في ZIP: ${name}`); continue; }
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((x) => x === '..' || x === '.') || /[\x00-\x1f]/.test(name)) { errs.push(`مسار خطر في ZIP: ${JSON.stringify(name)}`); continue; }
    if (name.endsWith('/')) continue;
    if (out.has(name)) { errs.push(`ملف مكرر داخل ZIP: ${name}`); continue; }
    const cap = name === 'backup.json' ? LIM.json : LIM.file;
    if (usize > cap) { errs.push(`ملف أكبر من الحد: ${name} (${usize})`); continue; }
    total += usize; if (total > LIM.total) throw new Error('حجم ZIP بعد فك الضغط أكبر من الحد');
    if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) { errs.push(`ترويسة ملف تالفة: ${name}`); continue; }
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    if (buf.slice(off + 30, off + 30 + lnl).toString('utf8') !== name) { errs.push(`اسم الملف ما يطابق الفهرس: ${name}`); continue; }
    const s0 = off + 30 + lnl + lxl;
    if (s0 + csize > buf.length) { errs.push(`ملف مقصوص: ${name}`); continue; }
    const raw = buf.slice(s0, s0 + csize);
    let data;
    try {
      if (method === 0) data = raw;
      else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: cap + 1 });
      else { errs.push(`ضغط غير مدعوم ${method}: ${name}`); continue; }
    } catch (x) { errs.push(`ما انفك ضغط ${name}: ${x.code || x.message}`); continue; }
    if (data.length !== usize) { errs.push(`حجم ${name} بعد الفك (${data.length}) ما يطابق المكتوب (${usize})`); continue; }
    if (zlib.crc32(data) !== crc) { errs.push(`CRC ما يطابق (الملف تالف): ${name}`); continue; }
    out.set(name, data);
  }
  return { files: out, errors: errs };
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

const report = { ok: false, writes: 0, errors: [] };
const reject = () => { report.rejected_before_writing = true; console.log(JSON.stringify(report, null, 1)); process.exit(1); };
let zip;
try { const z = readZip(fs.readFileSync(zipPath)); zip = z.files; report.errors.push(...z.errors); } catch (x) { report.errors.push(x.message); reject(); }
if (report.errors.length) reject();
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
// الوحدة لازم تكون في نفس العقار اللي مكتوب في المستند
for (const d of docsB) if (d.unit_id && d.property_id) { const u = unitsB.find((x) => x.id === d.unit_id); if (u && u.property_id !== d.property_id) E(`مستند وحدته من عقار ثاني: ${d.id}`); }

// شكل البيانات وأنواع الحقول قبل أي كتابة
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const isTs = (v) => typeof v === 'string' && !isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}[T ]/.test(v);
const isNum = (v) => (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && /^-?\d{1,11}(\.\d{1,3})?$/.test(v));
const KINDS = ['invoice', 'electricity', 'water', 'lease', 'lease_cancel', 'receipt', 'warranty', 'other'];
const T_NUM = ['amount', 'vat_amount', 'paid_amount', 'monthly_rent', 'total_payable', 'net_amount', 'balance_due', 'rounding_amount'];
const T_DATE = ['doc_date', 'bill_month', 'start_date', 'end_date', 'cancel_date', 'due_date', 'warranty_until'];
const T_BOOL = ['reviewed', 'direction_manual', 'lease_role_manual', 'currency_confirmed', 'link_manual'];
const T_ENUM = { direction: ['in', 'out', 'none'], lease_role: ['landlord', 'tenant'], doc_subtype: ['invoice', 'credit_note', 'debit_note', 'receipt'], pay_role: ['prepaid', 'extra', 'extra_ref'] };
const allIds = new Map();
const idOk = (o, what) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) { E(`${what}: سطر مو كائن`); return false; }
  if (typeof o.id !== 'string' || !UUID.test(o.id)) { E(`${what}: معرّف غير صالح ${JSON.stringify(o.id)}`); return false; }
  if (allIds.has(o.id)) E(`معرّف مكرر (${what} و ${allIds.get(o.id)}): ${o.id}`); else allIds.set(o.id, what);
  return true;
};
for (const c of catsB) if (idOk(c, 'خدمة') && (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 80)) E(`اسم خدمة غير صالح: ${c.id}`);
for (const p of propsB) if (idOk(p, 'عقار') && (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120)) E(`اسم عقار غير صالح: ${p.id}`);
for (const u of unitsB) if (idOk(u, 'وحدة') && (typeof u.name !== 'string' || !u.name.trim() || u.name.length > 120 || !UUID.test(String(u.property_id)))) E(`وحدة غير صالحة: ${u.id}`);
for (const d of docsB) {
  if (!idOk(d, 'مستند')) continue;
  const bad = (k, why) => E(`حقل ${k} غير صالح في ${d.id}: ${JSON.stringify(d[k])}${why ? ' (' + why + ')' : ''}`);
  if (!KINDS.includes(d.kind)) bad('kind');
  for (const k of T_NUM) if (d[k] != null && !isNum(d[k])) bad(k, 'لازم رقم');
  for (const k of T_DATE) if (d[k] != null && !isDate(d[k])) bad(k, 'لازم تاريخ YYYY-MM-DD');
  for (const k of T_BOOL) if (d[k] != null && typeof d[k] !== 'boolean') bad(k, 'لازم true/false');
  for (const [k, vals] of Object.entries(T_ENUM)) if (d[k] != null && !vals.includes(d[k])) bad(k);
  if (d.currency != null && !/^[A-Z]{3}$/.test(d.currency)) bad('currency');
  if (d.review_reasons != null && (!Array.isArray(d.review_reasons) || d.review_reasons.some((x) => typeof x !== 'string'))) bad('review_reasons');
  if (d.months != null && !(Number.isInteger(d.months) && d.months >= 0 && d.months <= 600)) bad('months');
  if (!isTs(d.created_at)) bad('created_at', 'وقت الإضافة الأصلي لازم يكون موجود وصالح');
  if (d.orig_created_at != null && !isTs(d.orig_created_at)) bad('orig_created_at');
  for (const k of ['unit_id', 'property_id', 'category_id', 'linked_id']) if (d[k] != null && !UUID.test(String(d[k]))) bad(k);
  for (const [k, v] of Object.entries(d)) if (typeof v === 'string' && v.length > 5000 && k !== 'extracted') bad(k, 'نص طويل جداً');
}
// قائمة الملفات: مسار داخل photos/ بامتداد معروف، بدون تكرار، وكل ملف في ZIP معروف
const seenFile = new Set();
for (const f of ck.files) {
  if (typeof f.file !== 'string' || !/^photos\/[^/]+\.(jpe?g|png|webp|pdf|xml)$/i.test(f.file)) E(`مسار ملف غير مسموح في القائمة: ${JSON.stringify(f.file)}`);
  if (seenFile.has(f.file)) E(`ملف مكرر في القائمة: ${f.file}`); seenFile.add(f.file);
  if (!Number.isInteger(f.size) || f.size < 0 || !/^[0-9a-f]{64}$/.test(String(f.sha256))) E(`بيانات ملف ناقصة في القائمة: ${f.file}`);
  const d = docsB.find((x) => x.id === f.doc_id);
  if (d && f.original_path && d.image_path && f.original_path !== d.image_path) E(`مسار الأصل في القائمة ما يطابق المستند: ${f.doc_id}`);
}
for (const name of zip.keys()) {
  if (name === 'backup.json' || (!name.includes('/') && /\.(csv|txt)$/i.test(name))) continue;
  if (!seenFile.has(name)) E(`ملف زايد في ZIP مو في القائمة: ${name}`);
}
if (report.errors.length) reject();
report.prechecks = 'passed';

// 2) مساحة جديدة
// المساحة تنشأ باسم «استرجاع جارٍ»، وما تاخذ اسمها النهائي إلا بعد ما يطابق كل شي. أي فشل = نشيل كل اللي انكتب فيها
const partial = b.complete !== true || b.scope !== 'workspace' || (b.missing_files || []).length > 0;
const finalName = (wsName || ((b.workspace && b.workspace.name) || 'نسخة') + ' (مسترجعة)') + (partial ? ' — نسخة جزئية' : '');
const ws = await rest('POST', 'rpc/create_workspace', { p_name: '⏳ استرجاع جارٍ — ' + finalName.slice(0, 60) });
const wsId = typeof ws === 'string' ? ws : ws && (ws.id || ws.create_workspace || ws);
report.workspace_id = wsId;
const uploaded = [], created = { documents: [], units: [], properties: [], categories: [] };
async function discard(why) {
  // نحذف بس اللي هالاسترجاع كتبه في مساحته الجديدة: الملفات أول (ما يبقى ملف يتيم)، بعدين المستندات والوحدات والعقارات والخدمات
  report.errors.push(why);
  const left = [];
  for (let i = 0; i < uploaded.length; i += 100) {
    const r = await fetch(`${URL0}/storage/v1/object/docs`, { method: 'DELETE', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: uploaded.slice(i, i + 100) }) }).catch(() => null);
    if (!r || !r.ok) left.push(...uploaded.slice(i, i + 100));
  }
  for (const [t, ids] of [['documents', created.documents.slice().reverse()], ['units', created.units], ['properties', created.properties], ['categories', created.categories]])
    for (let i = 0; i < ids.length; i += 100) await rest('DELETE', `${t}?id=in.(${ids.slice(i, i + 100).join(',')})`).catch((x) => left.push(t + ': ' + x.message));
  await rest('PATCH', `workspaces?id=eq.${wsId}`, { name: '❌ استرجاع فشل (فاضية، تقدر تحذفها)' }).catch(() => {});
  const still = await all(`documents?select=id&workspace_id=eq.${wsId}`).catch(() => [{}]);
  Object.assign(report, { ok: false, rolled_back: left.length === 0 && still.length === 0, left_behind: left, documents_left: still.length });
  console.log(JSON.stringify(report, null, 1));
  process.exit(1);
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const catMap = new Map(), propMap = new Map(), unitMap = new Map(), docMap = new Map();
for (const c of catsB) {
  const [r] = await rest('POST', 'categories', { ...pick(c, ['name', 'icon', 'keywords']), workspace_id: wsId }).catch((x) => discard(`خدمة ${c.id}: ${x.message}`));
  catMap.set(c.id, r.id); created.categories.push(r.id);
}
for (const p of propsB) {
  const [r] = await rest('POST', 'properties', { ...pick(p, ['name', 'city', 'notes']), workspace_id: wsId }).catch((x) => discard(`عقار ${p.id}: ${x.message}`));
  propMap.set(p.id, r.id); created.properties.push(r.id);
}
for (const u of unitsB) {
  const [r] = await rest('POST', 'units', { ...pick(u, ['name', 'notes', 'elec_account', 'water_account', 'utilities_paid_by']), property_id: propMap.get(u.property_id), workspace_id: wsId }).catch((x) => discard(`وحدة ${u.id}: ${x.message}`));
  unitMap.set(u.id, r.id); created.units.push(r.id);
}

// 3) المستندات بنفس ترتيبها، بمعرّفات جديدة (المعرّف القديم ممكن يكون موجود في نفس القاعدة)
const COLS = ['account_no', 'amount', 'balance_due', 'bill_month', 'cancel_date', 'consumer_no', 'contract_no', 'currency', 'currency_confirmed', 'description',
  'direction', 'direction_manual', 'doc_date', 'doc_no', 'doc_subtype', 'due_date', 'end_date', 'extracted', 'img_hash', 'kind', 'landlord', 'lease_role',
  'lease_role_manual', 'monthly_rent', 'net_amount', 'note', 'paid_amount', 'party', 'pay_role', 'prepaid_ref', 'property_text', 'ref_no', 'review_reasons', 'reviewed', 'rounding_amount', 'service',
  'source', 'start_date', 'tenant', 'total_payable', 'vat_amount', 'vat_no', 'warranty_until'];
// الترتيب: حسب وقت الإضافة الأصلي، بس المستند المربوط ينضاف بعد اللي مربوط فيه (عشان الربط التلقائي يطلع نفسه)
const byTime = docsB.slice().sort((x, y) => String(x.orig_created_at || x.created_at).localeCompare(String(y.orig_created_at || y.created_at)) || String(x.id).localeCompare(String(y.id)));
const docs = [], placed = new Set(); let pending = byTime;
while (pending.length) {
  const next = [];
  for (const d of pending) (!d.linked_id || placed.has(d.linked_id) || !ids.has(d.linked_id) ? (docs.push(d), placed.add(d.id)) : next.push(d));
  if (next.length === pending.length) { docs.push(...next); break; } // دائرة روابط: نكمل بالترتيب
  pending = next;
}
let files = 0;
for (const d of docs) {
  const id = crypto.randomUUID(); docMap.set(d.id, id);
  const f = manifest.get(d.id);
  const path = f ? `${wsId}/${id}.${f.file.split('.').pop()}` : null;
  if (f) {
    report.writes++;
    const up = await fetch(`${URL0}/storage/v1/object/docs/${path}`, { method: 'POST', headers: { ...H, 'content-type': CT[f.file.split('.').pop()] || 'application/octet-stream', 'x-upsert': 'true' }, body: zip.get(f.file) });
    if (!up.ok) await discard(`رفع ${f.file}: ${up.status} ${await up.text()}`);
    uploaded.push(path); files++;
  }
  const row = { ...pick(d, COLS), id, workspace_id: wsId, image_path: path, orig_created_at: d.orig_created_at || d.created_at,
    unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null, category_id: d.category_id ? catMap.get(d.category_id) || null : null };
  if (row.unit_id == null && d.property_id) row.property_id = propMap.get(d.property_id) || null;
  try { await rest('POST', 'documents', row); created.documents.push(id); }
  catch (e) { await discard(`مستند ${d.id}: ${e.message}`); }
}
// 4) الروابط اليدوية بعد ما كل المستندات صارت موجودة
for (const d of docs.filter((x) => x.link_manual)) {
  const nid = docMap.get(d.id);
  try { await rest('PATCH', `documents?id=eq.${nid}`, { link_manual: true, linked_id: d.linked_id ? docMap.get(d.linked_id) || null : null, unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null }); }
  catch (e) { await discard(`ربط ${d.id}: ${e.message}`); }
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
  checked++; if (Date.parse(d.orig_created_at || d.created_at) !== Date.parse(r.orig_created_at)) diff(`وقت الإضافة الأصلي ما انحفظ في ${d.id}: ${d.orig_created_at || d.created_at} ≠ ${r.orig_created_at}`);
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
const verified = report.errors.length === 0 && got.length === docsB.length && fileOk === manifest.size && fieldDiff === 0 && linkDiff === 0;
if (!verified) await discard('التحقق بعد الاسترجاع ما طابق النسخة');
await rest('PATCH', `workspaces?id=eq.${wsId}`, { name: finalName }).catch((x) => discard(`تسمية المساحة: ${x.message}`));
// النسخة الجزئية (بإذن ALLOW_PARTIAL) ما تطلع «كاملة» أبداً: اسمها يقول جزئية، والنتيجة partial، ورمز الخروج 3
Object.assign(report, { ok: !partial, partial, workspace_name: finalName });
console.log(JSON.stringify(report, null, 1));
process.exit(partial ? 3 : 0);

#!/usr/bin/env node
// استرجاع نسخة احتياطية (ZIP من زر «تنزيل نسخة كاملة») إلى مساحة جديدة، والتحقق منها.
// الاستخدام:
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... ACCESS_TOKEN=<جلسة المستخدم> node tools/restore-backup.mjs backup.zip ["اسم المساحة"]
//   ... node tools/restore-backup.mjs --resume backup.zip.restore-journal.jsonl backup.zip   (يكمل استرجاع انقطع)
//   ... node tools/restore-backup.mjs --cleanup backup.zip.restore-journal.jsonl              (ينظف استرجاع فشل ويتأكد إنه فضى)
// - ينشئ مساحة جديدة باسم المستخدم (ما يلمس أي مساحة موجودة).
// - يتأكد من بصمة كل ملف (SHA-256) قبل رفعه، ويرفض النسخة لو ملف تغيّر.
// - بعد الاسترجاع يقارن كل مستند وكل ملف بالنسخة، ويطبع تقرير JSON. يرجع خطأ لو فيه أي اختلاف.
// 5.3.4: سجل خطوات (journal) ينكتب قبل أي إرسال فيه المساحة ومعرّفات كل سطر ومسار كل ملف، فلو انقطع الاتصال أو ضاع الرد:
//   نسأل الخادم بنفس المعرّف بدل ما نعيد الكتابة (ما يتكرر شي)، ونقدر نكمل بـ --resume أو ننظف بـ --cleanup.
//   رموز الخروج: 0 تم، 1 رفض/فشل وانشال، 3 نسخة جزئية بإذن، 4 انقطع (المساحة باقية «استرجاع جارٍ» وتقدر تكمل)،
//   5 (5.3.5) رفض حماية بدون أي طلب كتابة: سجل تالف/متعدّل، لمستخدم أو خادم ثاني، مساحة مو لهالعملية، أو تنظيف عملية خلصت.
// 5.3.5: التنظيف يحذف بس معرّفات الخطة وملفاتها؛ أي شي انضاف للمساحة بعدين يبقى وينذكر.
// 5.3.6 (P0.6): الملكية ما تعتمد على السجل المحلي. الخادم يسجل كل عملية (restore_ops) وخطتها، ويعلّم كل سطر انضاف فعلاً
//   بترويسة x-restore-id. التنظيف دالة في الخادم (restore_cleanup) تشتغل بمعاملة وحدة: تقفل المساحة، تفحص كل الاعتماديات،
//   وبعدين تحذف بس اللي أنشأته العملية وما يعتمد عليه شي. أي فشل قراءة = المعاملة ترجع وما ينحذف شي (fail closed).
//   بعد ما يتأكد الاسترجاع (verified) ما فيه تنظيف أبداً، حتى لو فشل تغيير الاسم: البيانات تبقى ونعيد المحاولة بـ --resume.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); if (i < 0) return null; const v = argv[i + 1] || ''; argv.splice(i, 2); return v; };
const RESUME = opt('--resume'), CLEANUP = opt('--cleanup'), JOURNAL_OPT = opt('--journal');
const [zipPath, wsName] = argv;
const URL0 = process.env.SUPABASE_URL, ANON = process.env.SUPABASE_ANON_KEY, TOKEN = process.env.ACCESS_TOKEN;
if ((!zipPath && CLEANUP == null) || !URL0 || !ANON || !TOKEN) { console.error('usage: SUPABASE_URL=.. SUPABASE_ANON_KEY=.. ACCESS_TOKEN=.. node tools/restore-backup.mjs [--resume journal] backup.zip [name] | --cleanup journal'); process.exit(2); }

// ---- قراءة ZIP (stored أو deflate) مع فحص السلامة والحدود ----
// حدود: حجم ZIP نفسه، عدد الملفات، حجم كل ملف، والحجم الكلي بعد فك الضغط (= الذاكرة اللي نحجزها)، وأسماء مكررة أو مسارات خطرة = رفض
// RESTORE_LIMITS='{"zip":..,"entries":..,"file":..,"total":..,"json":..}' يغيّر الحدود (للاختبار أو لمساحة كبيرة)
const MB = 1024 * 1024;
const LIM = Object.assign({ zip: 2048 * MB, entries: 60000, file: 30 * MB, total: 3072 * MB, json: 512 * MB }, JSON.parse(process.env.RESTORE_LIMITS || '{}'));
function readZip(buf) {
  const errs = [];
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ملف ZIP غير صالح');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = new Map();
  if (n > LIM.entries) throw new Error(`ZIP فيه ملفات أكثر من الحد (${n} > ${LIM.entries})`);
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
    total += usize; if (total > LIM.total) throw new Error(`حجم ZIP بعد فك الضغط أكبر من الحد (${LIM.total})`);
    if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) { errs.push(`ترويسة ملف تالفة: ${name}`); continue; }
    // 5.3.4: الترويسة المحلية لازم تطابق الفهرس (طريقة الضغط، وإذا ما فيه data descriptor: CRC والأحجام)
    const lflags = buf.readUInt16LE(off + 6), lmethod = buf.readUInt16LE(off + 8), lcrc = buf.readUInt32LE(off + 14), lcs = buf.readUInt32LE(off + 18), lus = buf.readUInt32LE(off + 22);
    if (lmethod !== method || (!(lflags & 8) && (lcrc !== crc || lcs !== csize || lus !== usize))) { errs.push(`الترويسة المحلية ما تطابق الفهرس: ${name}`); continue; }
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    if (buf.slice(off + 30, off + 30 + lnl).toString('utf8') !== name) { errs.push(`اسم الملف ما يطابق الفهرس: ${name}`); continue; }
    const s0 = off + 30 + lnl + lxl;
    if (s0 + csize > buf.length || s0 + csize > e) { errs.push(`ملف مقصوص: ${name}`); continue; }
    if (method === 0 && csize !== usize) { errs.push(`ملف غير مضغوط حجمه المكتوب (${usize}) غير حجمه الفعلي (${csize}): ${name}`); continue; }
    const raw = buf.slice(s0, s0 + csize);
    let data;
    try {
      if (method === 0) data = raw;
      else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, Math.min(cap, usize) + 1) });
      else { errs.push(`ضغط غير مدعوم ${method}: ${name}`); continue; }
    } catch (x) { errs.push(`ما انفك ضغط ${name}: ${x.code || x.message}`); continue; }
    if (data.length !== usize) { errs.push(`حجم ${name} بعد الفك (${data.length}) ما يطابق المكتوب (${usize})`); continue; }
    if (zlib.crc32(data) !== crc) { errs.push(`CRC ما يطابق (الملف تالف): ${name}`); continue; }
    out.set(name, data);
  }
  return { files: out, errors: errs };
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- الشبكة: إعادة المحاولة بس للطلبات اللي تكرارها آمن، والإدخال يتأكد بالمعرّف قبل ما يعيد ----
const H = { apikey: ANON, Authorization: 'Bearer ' + TOKEN };
const RETRIES = Number(process.env.RESTORE_RETRIES ?? 4), TIMEOUT = Number(process.env.RESTORE_TIMEOUT_MS ?? 60000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (i) => sleep(Math.min(4000, 100 * 2 ** i));
class NetErr extends Error { constructor(m) { super(m); this.net = true; } }
const netMsg = (what, e) => `${what}: انقطع الاتصال (${(e && e.cause && e.cause.code) || (e && e.name) || 'network'})`;
async function http(url, o, what, tries = RETRIES) {
  let last;
  for (let i = 0; i <= tries; i++) {
    if (i) await backoff(i);
    try {
      const r = await fetch(url, { ...o, signal: AbortSignal.timeout(TIMEOUT) });
      const body = Buffer.from(await r.arrayBuffer());
      if (r.status >= 500 || r.status === 429 || r.status === 408) { last = new NetErr(`${what}: ${r.status} ${body.toString('utf8').slice(0, 200)}`); continue; }
      return { ok: r.ok, status: r.status, body, text: () => body.toString('utf8'), json: () => JSON.parse(body.toString('utf8') || 'null') };
    } catch (e) { last = new NetErr(netMsg(what, e)); }
  }
  throw last;
}
async function rest(method, path, body, extra = {}, tries = RETRIES) {
  if (method !== 'GET') report.writes++;
  const r = await http(URL0 + '/rest/v1/' + path, { method, headers: { ...H, 'content-type': 'application/json', Prefer: 'return=representation', ...extra }, body: body == null ? undefined : JSON.stringify(body) }, `${method} ${path.slice(0, 80)}`, tries);
  const t = r.text();
  if (!r.ok) { const e = new Error(`${method} ${path.slice(0, 120)}: ${r.status} ${t.slice(0, 300)}`); e.status = r.status; throw e; }
  try { return t ? JSON.parse(t) : null; } catch { throw new NetErr(`${method} ${path.slice(0, 80)}: رد مقطوع`); }
}
async function all(path) {
  let out = [];
  for (let from = 0; ; from += 1000) {
    const d = await rest('GET', path, null, { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' });
    out = out.concat(d); if (d.length < 1000) return out;
  }
}
async function listFiles(ws) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await http(`${URL0}/storage/v1/object/list/docs`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: ws, limit: 1000, offset: off }) }, 'قائمة الملفات');
    if (!r.ok) throw new Error(`قائمة الملفات: ${r.status} ${r.text().slice(0, 200)}`);
    const d = r.json(); out.push(...d.filter((x) => x.id != null).map((x) => `${ws}/${x.name}`)); if (d.length < 1000) return out;
  }
}
const CT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', xml: 'application/xml' };

// ---- سجل الخطوات: كل سطر ينكتب ويتثبت على القرص (fsync) قبل ما نرسل الطلب اللي يخصه ----
// 5.3.5: كل سطر فيه بصمة h = sha256(بصمة السطر اللي قبله + السطر)، فأي تعديل أو قص أو خلط بين سجلين ينكشف.
//   أول سطر (start) يربط العملية بـ restore_id فريد، والمستخدم (من الجلسة)، والخادم، وبصمة النسخة.
const JPATH = CLEANUP ?? RESUME ?? JOURNAL_OPT ?? (zipPath + '.restore-journal.jsonl');
let lastH = '';
const hashLine = (prev, e) => crypto.createHash('sha256').update(prev + JSON.stringify(e)).digest('hex');
const J = (o) => { const e = { ...o, at: new Date().toISOString() }; e.h = hashLine(lastH, e); lastH = e.h; const fd = fs.openSync(JPATH, 'a'); fs.writeSync(fd, JSON.stringify(e) + '\n'); fs.fsyncSync(fd); fs.closeSync(fd); };
class JournalErr extends Error {}
function readJournal() {
  const lines = fs.readFileSync(JPATH, 'utf8').split('\n').filter(Boolean);
  const out = []; let prev = '', legacy = null;
  for (const [i, l] of lines.entries()) {
    let e; try { e = JSON.parse(l); } catch { throw new JournalErr(`السجل تالف (السطر ${i + 1} مو JSON)`); }
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new JournalErr(`السجل تالف (السطر ${i + 1})`);
    const has = typeof e.h === 'string';
    if (legacy === null) legacy = !has; else if (legacy === has) throw new JournalErr('السجل متعدّل (بعض الأسطر بدون بصمة)');
    if (has) { const { h, ...rest } = e; if (hashLine(prev, rest) !== h) throw new JournalErr(`السجل متعدّل أو تالف (بصمة السطر ${i + 1} ما تطابق)`); prev = h; }
    out.push(e);
  }
  lastH = prev; out.legacy = !!legacy; return out;
}
const report = { ok: false, writes: 0, errors: [], reconciled: [], retried_network: 0 };
const print = () => console.log(JSON.stringify(report, null, 1));
// حالة العملية في سجل الخادم (قراءة بس). null = ما لها سجل في الخادم (سجل من نسخة قديمة أو مو لهالمستخدم)
const serverOp = async (rid) => { if (!rid) return null; const r = await rest('GET', `restore_ops?select=restore_id,workspace_id,status&restore_id=eq.${encodeURIComponent(rid)}`); return r[0] || null; };
const rpc = (fn, args, tries = RETRIES) => rest('POST', 'rpc/' + fn, args, {}, tries);
const findWs = async (name) => { const r = await rest('GET', `workspaces?select=id&name=eq.${encodeURIComponent(name)}`); return r.length === 1 ? r[0].id : null; };
// المستخدم من الجلسة نفسها (sub)
const UID = (() => { try { return JSON.parse(Buffer.from(TOKEN.split('.')[1], 'base64url').toString('utf8')).sub || null; } catch { return null; } })();
const SERVER = URL0.replace(/\/+$/, '');
// رفض حماية: ما نرسل ولا طلب كتابة، رمز 5
const refuse = (why) => { report.errors.push(why); Object.assign(report, { ok: false, refused: true, writes: 0 }); delete report.resume_command; delete report.cleanup_command; print(); process.exit(5); };
const rid8 = (st) => String(st.restore_id || '').slice(0, 8);
const FAILED = '❌ استرجاع فشل';
const failedName = (st, kind) => `${FAILED}${st.restore_id ? ' ' + rid8(st) : ''} ${kind}`;
// السجل لازم يخص هالمستخدم وهالخادم، ومساحته لازم تكون مساحة استرجاع ما خلص بنفس الرقم، أنشأها نفس المستخدم
async function bindCheck(jl, mode) {
  const st = jl.find((x) => x.t === 'start');
  if (!st || jl[0] !== st) refuse('السجل ما يبدأ ببداية استرجاع');
  if (!jl.legacy) {
    if (!st.restore_id || !st.uid || !st.server) refuse('السجل ناقص (رقم العملية أو المستخدم أو الخادم)');
    if (st.uid !== UID) refuse('السجل لمستخدم ثاني: ما نلمس شي');
    if (st.server !== SERVER) refuse(`السجل لخادم ثاني (${st.server})`);
  }
  const wsIds = [...new Set(jl.filter((x) => x.t === 'ws').map((x) => x.id))];
  if (wsIds.length > 1) refuse('السجل فيه أكثر من مساحة');
  let ws = wsIds[0] || null;
  if (!ws && st.temp_name && jl.some((x) => x.op === 'workspace')) ws = await findWs(st.temp_name);
  if (!ws) return { st, ws: null };
  const w = (await rest('GET', `workspaces?select=id,name,created_by&id=eq.${encodeURIComponent(ws)}`))[0];
  if (!w) refuse('مساحة السجل مو موجودة أو مو بحسابك: ما نلمس شي');
  if (UID && w.created_by !== UID) refuse('مساحة السجل ما أنشأها هالمستخدم: ما نلمس شي');
  const okNames = [st.temp_name];
  if (mode === 'cleanup') okNames.push(...['(فاضية، تقدر تحذفها)', '— فيها بقايا (شوف تقرير الاسترجاع)', '— فيها بيانات انضافت بعد الاسترجاع (ما انحذفت)'].map((k) => failedName(st, k)));
  if (mode === 'resume' && jl.some((x) => x.t === 'verified')) okNames.push(st.final_name);
  const legacyFailed = jl.legacy && mode === 'cleanup' && w.name.startsWith(FAILED);
  if (!okNames.includes(w.name) && !legacyFailed) refuse(`المساحة «${w.name}» مو مساحة استرجاع ${mode === 'cleanup' ? 'فاشل' : 'جارٍ'} لهالسجل: ما نلمس شي`);
  return { st, ws };
}

// تنظيف مساحة استرجاع فشل: نحذف بس اللي هالعملية أنشأته (معرّفات الخطة وملفاتها)، وبعدين نعدّ بنفسنا (ما نصدّق رد الحذف).
// أي شي ثاني في المساحة (انضاف بعدين) ما ينحذف، وينذكر في التقرير، والمساحة ما تنقال «فاضية».
const inList = (ids) => `in.(${ids.join(',')})`;
const chunks = (xs, n = 80) => { const o = []; for (let i = 0; i < xs.length; i += n) o.push(xs.slice(i, i + n)); return o; };
async function cleanupWs(ws, st) {
  const errs = [];
  let res;
  // 1) الخادم يحذف (معاملة وحدة، fail closed). لو فشل: ما انحذف شي، وما نقول فاضية
  try { res = await rpc('restore_cleanup', { p_restore_id: st.restore_id }); if (!res || !Array.isArray(res.files_to_delete)) throw new Error('رد غير صالح من الخادم'); } catch (e) { errs.push(`التنظيف في الخادم: ${e.message}`); res = null; }
  // 2) الملفات اللي الخادم قال تنحذف (أصول مستندات العملية بس، وما يستخدمها أي مستند باقي)، و3) الخادم يتأكد إنها راحت
  if (res && (res.files_to_delete || []).length) {
    for (const c of chunks(res.files_to_delete, 100)) {
      try {
        report.writes++;
        const r = await http(`${URL0}/storage/v1/object/docs`, { method: 'DELETE', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: c }) }, 'حذف ملفات');
        if (!r.ok) throw new Error(`${r.status} ${r.text().slice(0, 200)}`);
      } catch (e) { errs.push(`حذف ملفات: ${e.message}`); }
    }
    try { await rpc('restore_cleanup', { p_restore_id: st.restore_id }); } catch (e) { errs.push(`تأكيد حذف الملفات: ${e.message}`); }
  }
  // 4) الحقيقة من قراءة مستقلة في الخادم، مو من رد التنظيف (رد 200 ممكن يكون كاذب أو ناقص)
  let fin = null;
  try { fin = await rpc('restore_counts', { p_restore_id: st.restore_id }); if (!fin || typeof fin.left !== 'object') throw new Error('رد غير صالح'); }
  catch (e) { errs.push(`قراءة الباقي من الخادم: ${e.message}`); fin = null; }
  const nul = { documents: null, units: null, properties: null, categories: null, files: null };
  const left = fin ? fin.left : nul, foreign = fin ? fin.foreign : nul, files_left = fin ? fin.files_to_delete || [] : [];
  for (const [k2, v] of Object.entries(left)) if (v) errs.push(`${k2}: باقي ${v} من عناصر الاسترجاع`);
  const mineGone = Object.values(left).every((v) => v === 0), noForeign = Object.values(foreign).every((v) => v === 0);
  const empty = mineGone && noForeign;
  const name = failedName(st, empty ? '(فاضية، تقدر تحذفها)' : mineGone && Object.values(foreign).every((v) => v != null) ? '— فيها بيانات انضافت بعد الاسترجاع (ما انحذفت)' : '— فيها بقايا (شوف تقرير الاسترجاع)');
  if (fin && fin.status === 'discarding') { try { await rpc('restore_name_discarded', { p_restore_id: st.restore_id, p_name: name }); } catch (e) { errs.push(`تسمية المساحة: ${e.message}`); } }
  J({ t: 'cleanup', ws, empty, left, foreign, errors: errs });
  return { empty, mineGone, left, foreign, files_left, errs, name: fin && fin.status === 'discarding' ? name : null };
}

// وضع التنظيف: بس من السجل، بدون النسخة. ممنوع على عملية خلصت أو تأكدت (ناجحة أو جزئية)
if (CLEANUP != null) {
  let jl; try { jl = readJournal(); } catch (e) { refuse(e.message); }
  if (jl.some((x) => x.t === 'finished' || x.t === 'verified')) refuse('هالاسترجاع خلص وتأكد (كامل أو جزئي): التنظيف ممنوع عليه. لو تبي تحذف المساحة احذفها من التطبيق بنفسك');
  const { st, ws } = await bindCheck(jl, 'cleanup');
  // 5.3.6: الخادم هو المرجع. عملية مو مسجلة في الخادم (سجل قديم أو مو لهالمستخدم)، أو تأكدت/خلصت فيه = رفض وصفر كتابة
  if (!jl.legacy || ws) {
    let op = null; try { op = await serverOp(st.restore_id); } catch (e) { refuse(`ما قدرنا نقرأ حالة العملية من الخادم (${e.message}): ما نحذف شي`); }
    if (!op && ws) refuse('هالعملية ما لها سجل ملكية في الخادم (سجل من نسخة قديمة أو مو لهالمستخدم): ما نحذف شي. لو تبي تحذف المساحة احذفها من التطبيق بنفسك');
    if (op && ['verified', 'finished'].includes(op.status)) refuse(`الخادم يقول هالاسترجاع تأكد (${op.status}): التنظيف ممنوع`);
    if (op && ws && op.workspace_id !== ws) refuse('مساحة السجل غير مساحة العملية في الخادم: ما نلمس شي');
  }
  if (!ws) { Object.assign(report, { ok: true, cleanup: 'ما فيه مساحة انكتبت لهالسجل', restore_id: st.restore_id }); print(); process.exit(0); }
  const res = await cleanupWs(ws, st);
  Object.assign(report, { ok: res.empty, restore_id: st.restore_id, workspace_id: ws, rolled_back: res.mineGone, leftovers: res.left, foreign_data_kept: res.foreign, files_left: res.files_left, cleanup_errors: res.errs, workspace_name: res.name });
  print(); process.exit(res.empty ? 0 : 1);
}

const reject = () => { report.rejected_before_writing = true; print(); process.exit(1); };
let zip, zipSha;
try {
  const size = fs.statSync(zipPath).size;
  if (size > LIM.zip) throw new Error(`حجم ملف ZIP (${size}) أكبر من الحد (${LIM.zip})`);
  const buf = fs.readFileSync(zipPath); zipSha = sha(buf);
  const z = readZip(buf); zip = z.files; report.errors.push(...z.errors);
} catch (x) { report.errors.push(x.message); reject(); }
if (report.errors.length) reject();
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
// 5.3.4: نفس حدود القاعدة numeric(14,3): 11 خانة قبل الفاصلة و3 بعدها بالكثير (القاعدة كانت بتقرّب الزايد بصمت، والتحقق بعدين يفشل بعد الكتابة)
const isNum = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e11 && /^-?\d+(\.\d{1,3})?$/.test(String(v))) || (typeof v === 'string' && /^-?\d{1,11}(\.\d{1,3})?$/.test(v));
const clen = (s) => [...s].length; // القاعدة تعدّ حروف، مو وحدات UTF-16
const TXT_MAX = { doc_no: 60, description: 200, party: 120, currency: 6, vat_no: 30, account_no: 40, consumer_no: 40, ref_no: 60, contract_no: 40, landlord: 120, tenant: 120, property_text: 160, note: 500, img_hash: 64, prepaid_ref: 60 };
const KINDS = ['invoice', 'electricity', 'water', 'lease', 'lease_cancel', 'receipt', 'warranty', 'other'];
const T_NUM = ['amount', 'vat_amount', 'paid_amount', 'monthly_rent', 'total_payable', 'net_amount', 'balance_due', 'rounding_amount'];
const T_DATE = ['doc_date', 'bill_month', 'start_date', 'end_date', 'cancel_date', 'due_date', 'warranty_until'];
const T_BOOL = ['reviewed', 'direction_manual', 'lease_role_manual', 'currency_confirmed', 'link_manual'];
const T_ENUM = { direction: ['in', 'out', 'none'], lease_role: ['landlord', 'tenant'], doc_subtype: ['invoice', 'credit_note', 'debit_note', 'receipt'], pay_role: ['prepaid', 'extra'], service: ['electricity', 'water', 'rent', 'other'], source: ['ai', 'qr', 'xml', 'manual', 'import'] };
const allIds = new Map();
const idOk = (o, what) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) { E(`${what}: سطر مو كائن`); return false; }
  if (typeof o.id !== 'string' || !UUID.test(o.id)) { E(`${what}: معرّف غير صالح ${JSON.stringify(o.id)}`); return false; }
  if (allIds.has(o.id)) E(`معرّف مكرر (${what} و ${allIds.get(o.id)}): ${o.id}`); else allIds.set(o.id, what);
  return true;
};
// 5.3.4: نفس قيود القاعدة بالضبط (طول الاسم والحقول، القيم المسموحة)، عشان ما ينرفض شي في نص الكتابة
const optTxt = (v, max) => v == null || (typeof v === 'string' && clen(v) <= max);
const catNames = new Set();
for (const c of catsB) if (idOk(c, 'خدمة')) {
  if (typeof c.name !== 'string' || clen(c.name.trim()) < 1 || clen(c.name.trim()) > 40 || !optTxt(c.icon, 8)
    || (c.keywords != null && (!Array.isArray(c.keywords) || c.keywords.length > 20 || c.keywords.some((k) => typeof k !== 'string')))) E(`خدمة غير صالحة (الاسم 1-40 حرف، الأيقونة 8، الكلمات 20): ${c.id}`);
  else if (catNames.has(c.name)) E(`خدمتين بنفس الاسم «${c.name}» (القاعدة ما تقبل التكرار في نفس المساحة)`); else catNames.add(c.name);
}
for (const p of propsB) if (idOk(p, 'عقار') && (typeof p.name !== 'string' || clen(p.name) < 1 || clen(p.name) > 80 || !optTxt(p.city, 60) || !optTxt(p.notes, 500))) E(`عقار غير صالح (الاسم 1-80 حرف، المدينة 60، الملاحظات 500): ${p.id}`);
for (const u of unitsB) if (idOk(u, 'وحدة') && (typeof u.name !== 'string' || clen(u.name) < 1 || clen(u.name) > 60 || !UUID.test(String(u.property_id))
  || !optTxt(u.elec_account, 40) || !optTxt(u.water_account, 40) || !optTxt(u.notes, 500) || (u.utilities_paid_by != null && !['owner', 'tenant'].includes(u.utilities_paid_by)))) E(`وحدة غير صالحة (الاسم 1-60 حرف، الحسابات 40، الملاحظات 500): ${u.id}`);
const imgSeen = new Map();
for (const d of docsB) {
  if (!idOk(d, 'مستند')) continue;
  const bad = (k, why) => E(`حقل ${k} غير صالح في ${d.id}: ${JSON.stringify(d[k])}${why ? ' (' + why + ')' : ''}`);
  if (!KINDS.includes(d.kind)) bad('kind');
  for (const k of T_NUM) if (d[k] != null && !isNum(d[k])) bad(k, 'لازم رقم');
  for (const k of T_DATE) if (d[k] != null && !isDate(d[k])) bad(k, 'لازم تاريخ YYYY-MM-DD');
  for (const k of T_BOOL) if (d[k] != null && typeof d[k] !== 'boolean') bad(k, 'لازم true/false');
  for (const [k, vals] of Object.entries(T_ENUM)) if (d[k] != null && !vals.includes(d[k])) bad(k);
  if (d.currency != null && !/^[A-Z]{3}$/.test(d.currency)) bad('currency');
  for (const [k, max] of Object.entries(TXT_MAX)) if (d[k] != null && (typeof d[k] !== 'string' || clen(d[k]) > max)) bad(k, `نص لازم ما يزيد عن ${max} حرف`);
  if (d.img_hash) { if (imgSeen.has(d.img_hash)) E(`مستندين بنفس بصمة الصورة (${imgSeen.get(d.img_hash)} و ${d.id}): القاعدة بترفض الثاني «مكرر»`); else imgSeen.set(d.img_hash, d.id); }
  for (const k of ['created_at', 'orig_created_at']) if (isTs(d[k]) && Date.parse(d[k]) > Date.now() + 86400000) bad(k, 'وقت في المستقبل');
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

// 2) الخطة والسجل قبل أي كتابة: المعرّفات الجديدة لكل سطر تنحدد هنا وتنحفظ، فالإعادة والإكمال يستخدمون نفسها (ما يتكرر شي)
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const partial = b.complete !== true || b.scope !== 'workspace' || (b.missing_files || []).length > 0;
let plan, wsId = null, tempName, finalName;
let st0 = null;
if (RESUME != null) {
  let jl = [];
  try { jl = readJournal(); } catch (e) { refuse(e.message); }
  const st = jl.find((x) => x.t === 'start');
  if (!st) refuse('السجل ما فيه بداية استرجاع');
  if (st.zip_sha256 !== zipSha) refuse('السجل لنسخة ثانية (بصمة ZIP مختلفة)');
  if (jl.some((x) => x.t === 'discard' || x.t === 'cleanup')) refuse('هالمحاولة انلغت وانشال اللي فيها؛ نظّفها بـ --cleanup وابدأ استرجاع جديد');
  const fin = jl.find((x) => x.t === 'finished');
  if (fin) {
    // خلص من قبل: ما نكتب شي، ونرجع نفس النتيجة (الجزئية تبقى جزئية ورمزها 3)
    const wasPartial = fin.partial ?? st.partial ?? partial;
    Object.assign(report, { ok: !wasPartial, partial: wasPartial, already_finished: true, restore_id: st.restore_id, workspace_id: (jl.find((x) => x.t === 'ws') || {}).id, workspace_name: fin.name });
    print(); process.exit(wasPartial ? 3 : 0);
  }
  const bc = await bindCheck(jl, 'resume');
  // 5.3.6: الخادم هو المرجع: عملية انلغت فيه ما تكمل، وعملية ما لها سجل فيه (من نسخة قديمة) ما نكملها بالكتابة
  { let op = null; try { op = await serverOp(st.restore_id); } catch (e) { refuse(`ما قدرنا نقرأ حالة العملية من الخادم (${e.message})`); }
    if (bc.ws && !op) refuse('هالعملية ما لها سجل ملكية في الخادم (سجل من نسخة قديمة): ما نكمل. ابدأ استرجاع جديد');
    if (op && op.status === 'discarding') refuse('هالعملية انلغت في الخادم: ما تكمل');
    if (op && bc.ws && op.workspace_id !== bc.ws) refuse('مساحة السجل غير مساحة العملية في الخادم'); }
  st0 = st; ({ plan } = st); tempName = st.temp_name; finalName = st.final_name;
  wsId = bc.ws;
  report.resumed = true;
} else {
  if (fs.existsSync(JPATH)) {
    let jl; try { jl = readJournal(); } catch (e) { E(`فيه سجل سابق لنفس النسخة بس تالف (${e.message}): انقله أو احذفه بنفسك بعد ما تتأكد`); reject(); }
    // محاولة سابقة خلصت أو انشالت كاملة: نحفظ سجلها جنب، ونبدأ جديد. غير كذا لازم يختار المستخدم يكمل أو ينظف
    if (jl.some((x) => x.t === 'finished') || jl.some((x) => x.t === 'cleanup' && x.empty)) { fs.renameSync(JPATH, `${JPATH}.${Date.now()}`); lastH = ''; }
    else { E(`فيه استرجاع سابق لنفس النسخة ما خلص (${JPATH}): كمّله بـ --resume أو نظّفه بـ --cleanup`); reject(); }
  }
  const ids = (xs) => Object.fromEntries(xs.map((x) => [x.id, crypto.randomUUID()]));
  plan = { categories: ids(catsB), properties: ids(propsB), units: ids(unitsB), documents: ids(docsB) };
  finalName = (wsName || ((b.workspace && b.workspace.name) || 'نسخة') + ' (مسترجعة)') + (partial ? ' — نسخة جزئية' : '');
  // اسم مؤقت فريد: لو ضاع رد إنشاء المساحة نلقاها بالاسم بدل ما ننشئ ثانية
  const restore_id = crypto.randomUUID();
  tempName = `⏳ استرجاع جارٍ ${restore_id.slice(0, 8)} — ${finalName.slice(0, 50)}`;
  st0 = { restore_id, plan };
  J({ t: 'start', restore_id, uid: UID, server: SERVER, zip: zipPath, zip_sha256: zipSha, partial, temp_name: tempName, final_name: finalName, plan });
}
Object.assign(report, { journal: JPATH, resume_command: `node tools/restore-backup.mjs --resume ${JPATH} ${zipPath}`, cleanup_command: `node tools/restore-backup.mjs --cleanup ${JPATH}` });

function interrupted(e) {
  // انقطع الاتصال أكثر من مرة: ما نحذف ولا نسمّي (يمكن الحذف نفسه ما يوصل). المساحة باقية «استرجاع جارٍ» وما تبين كأنها مسترجعة
  report.errors.push(e.message);
  try { J({ t: 'interrupted', why: e.message }); } catch {}
  Object.assign(report, { ok: false, interrupted: true, workspace_id: wsId });
  print(); process.exit(4);
}
async function discard(why) {
  report.errors.push(why);
  J({ t: 'discard', why });
  if (!wsId) { Object.assign(report, { ok: false, rolled_back: true, nothing_written: 'ما انشأت مساحة، فما انكتب شي' }); delete report.resume_command; delete report.cleanup_command; print(); process.exit(1); }
  const res = await cleanupWs(wsId, st0);
  Object.assign(report, { ok: false, workspace_id: wsId, rolled_back: res.empty, leftovers: res.left, foreign_data_kept: res.foreign, files_left: res.files_left, cleanup_errors: res.errs, workspace_name: res.name });
  if (res.empty) { delete report.resume_command; delete report.cleanup_command; } else delete report.resume_command;
  print(); process.exit(1);
}
const guard = async (fn) => { try { return await fn(); } catch (e) { if (e.net) interrupted(e); else await discard(e.message); } };

async function createWs() {
  // 5.3.6: الخادم ينشئ المساحة ويسجل العملية وخطتها مرة وحدة. التكرار بنفس الرقم (رد ضاع) يرجع نفس المساحة
  const planIds = Object.fromEntries(['documents', 'units', 'properties', 'categories'].map((k) => [k, Object.values(plan[k] || {})]));
  for (let i = 0; i <= RETRIES; i++) {
    if (i) await backoff(i);
    J({ t: 'send', op: 'workspace', name: tempName });
    try {
      const id = await rpc('restore_begin', { p_restore_id: st0.restore_id, p_name: tempName, p_plan: planIds }, 0);
      J({ t: 'ws', id }); return id;
    } catch (e) {
      if (!e.net) throw e;
      report.retried_network++;
      const op = await serverOp(st0.restore_id);
      if (op && op.workspace_id) { report.reconciled.push('workspace'); J({ t: 'ws', id: op.workspace_id, reconciled: true }); return op.workspace_id; }
    }
  }
  throw new NetErr('إنشاء المساحة: انقطع الاتصال أكثر من مرة');
}
// إدخال سطر بمعرّف من الخطة: لو ضاع الرد أو انقطع، نسأل الخادم عن نفس المعرّف قبل ما نعيد
async function insertRow(table, row) {
  for (let i = 0; i <= RETRIES; i++) {
    if (i) await backoff(i);
    J({ t: 'send', table, id: row.id });
    try { await rest('POST', table, row, { 'x-restore-id': st0.restore_id }, 0); J({ t: 'done', table, id: row.id }); return; } catch (e) {
      if (!e.net && e.status !== 409) throw e;
      if (e.net) report.retried_network++;
      const got = await rest('GET', `${table}?select=id&id=eq.${row.id}`);
      if (got.length) { report.reconciled.push(`${table}:${row.id}`); J({ t: 'done', table, id: row.id, reconciled: true }); return; }
      if (!e.net) throw e; // 409 والسطر مو موجود = تعارض حقيقي من القاعدة
    }
  }
  throw new NetErr(`${table} ${row.id}: انقطع الاتصال أكثر من مرة`);
}
async function upload(path, data, type) {
  J({ t: 'send', file: path });
  report.writes++;
  const r = await http(`${URL0}/storage/v1/object/docs/${path}`, { method: 'POST', headers: { ...H, 'content-type': type, 'x-upsert': 'true' }, body: data }, `رفع ${path}`);
  if (!r.ok) throw new Error(`رفع ${path}: ${r.status} ${r.text().slice(0, 200)}`);
  J({ t: 'done', file: path });
}

// 3) المساحة
await guard(async () => { if (!wsId) wsId = await createWs(); });
report.workspace_id = wsId;

// 4) الكتابة (نفس الخطوات للبداية والإكمال: اللي موجود من قبل بنفس المعرّف ما ينكتب مرة ثانية)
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
const catMap = new Map(Object.entries(plan.categories)), propMap = new Map(Object.entries(plan.properties)), unitMap = new Map(Object.entries(plan.units)), docMap = new Map(Object.entries(plan.documents));
const pathOf = (d) => { const f = manifest.get(d.id); return f ? `${wsId}/${docMap.get(d.id)}.${f.file.split('.').pop()}` : null; };
await guard(async () => {
  const have = {};
  for (const t of ['categories', 'properties', 'units', 'documents']) have[t] = new Set((await all(`${t}?select=id&workspace_id=eq.${wsId}`)).map((x) => x.id));
  const haveFiles = new Set(await listFiles(wsId));
  if (report.resumed) report.resume_found = { ...Object.fromEntries(Object.entries(have).map(([k, v]) => [k, v.size])), files: haveFiles.size };
  for (const c of catsB) { const id = catMap.get(c.id); if (!have.categories.has(id)) await insertRow('categories', { ...pick(c, ['name', 'icon', 'keywords']), id, workspace_id: wsId }); }
  for (const p of propsB) { const id = propMap.get(p.id); if (!have.properties.has(id)) await insertRow('properties', { ...pick(p, ['name', 'city', 'notes']), id, workspace_id: wsId }); }
  for (const u of unitsB) { const id = unitMap.get(u.id); if (!have.units.has(id)) await insertRow('units', { ...pick(u, ['name', 'notes', 'elec_account', 'water_account', 'utilities_paid_by']), id, property_id: propMap.get(u.property_id), workspace_id: wsId }); }
  for (const d of docs) {
    const id = docMap.get(d.id), f = manifest.get(d.id), path = pathOf(d);
    if (f && !haveFiles.has(path)) await upload(path, zip.get(f.file), CT[f.file.split('.').pop().toLowerCase()] || 'application/octet-stream');
    if (have.documents.has(id)) continue;
    const row = { ...pick(d, COLS), id, workspace_id: wsId, image_path: path, orig_created_at: d.orig_created_at || d.created_at,
      unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null, category_id: d.category_id ? catMap.get(d.category_id) || null : null };
    if (row.unit_id == null && d.property_id) row.property_id = propMap.get(d.property_id) || null;
    await insertRow('documents', row);
  }
  // الروابط اليدوية بعد ما كل المستندات صارت موجودة (تكرارها آمن)
  for (const d of docs.filter((x) => x.link_manual))
    await rest('PATCH', `documents?id=eq.${docMap.get(d.id)}`, { link_manual: true, linked_id: d.linked_id ? docMap.get(d.linked_id) || null : null, unit_id: d.unit_id ? unitMap.get(d.unit_id) || null : null });
  J({ t: 'written' });
});

// 5) تحقق: كل حقل في كل مستند، والروابط، والعقارات والوحدات والخدمات، وكل ملف
const norm = (v) => v == null || v === '' ? null : Array.isArray(v) ? JSON.stringify([...v].sort()) : typeof v === 'object' ? JSON.stringify(v)
  : typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v)) ? +v : String(v);
let fieldDiff = 0, linkDiff = 0, fileOk = 0, checked = 0, got = [];
const diff = (what) => { fieldDiff++; if (fieldDiff <= 20) report.errors.push(what); };
await guard(async () => {
  got = await all(`documents?select=*&workspace_id=eq.${wsId}`);
  const byId = new Map(got.map((x) => [x.id, x]));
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
      if (r.image_path !== pathOf(d)) { report.errors.push(`مسار الأصل مختلف في ${d.id}`); continue; }
      const dl = await http(`${URL0}/storage/v1/object/authenticated/docs/${r.image_path}`, { headers: H }, `تنزيل ${r.image_path}`);
      if (dl.ok && sha(dl.body) === f.sha256) fileOk++; else report.errors.push(`الملف بعد الاسترجاع ما يطابق: ${f.file}`);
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
  // ما فيه ملف زايد في المساحة (مثلاً من رفع ضاع رده بمسار ثاني)
  const filesNow = await listFiles(wsId);
  if (filesNow.length !== manifest.size) report.errors.push(`عدد الملفات في المساحة ${filesNow.length} ≠ ${manifest.size}`);
});
Object.assign(report, {
  counts_restored: { documents: got.length, properties: propMap.size, units: unitMap.size, services: catMap.size, files_uploaded: manifest.size, files_verified: fileOk },
  fields_checked: checked, field_differences: fieldDiff, link_differences: linkDiff,
});
const verified = report.errors.length === 0 && got.length === docsB.length && fileOk === manifest.size && fieldDiff === 0 && linkDiff === 0;
if (!verified) await discard('التحقق بعد الاسترجاع ما طابق النسخة');
// 5.3.6: التحقق نجح = الحالة تنحفظ في الخادم أول. بعدها أي فشل (تغيير الاسم أو رد ضاع) ما يحذف شي أبداً:
// البيانات تبقى، والمساحة باسمها المؤقت، ونرجع 4 مع أمر --resume يعيد الإنهاء بس
async function afterVerified(fn, what) {
  try { return await fn(); } catch (e) {
    report.errors.push(`${what}: ${e.message}`);
    try { J({ t: 'finish_failed', why: e.message }); } catch {}
    Object.assign(report, { ok: false, verified: true, data_kept: true, finish_pending: true, workspace_id: wsId,
      note: 'البيانات انسترجعت وتأكدت وما انحذف شي. بس ما قدرنا نكمل الخطوة الأخيرة (تغيير الاسم). أعد المحاولة بأمر الإكمال' });
    delete report.cleanup_command; print(); process.exit(4);
  }
}
await afterVerified(() => rpc('restore_mark_verified', { p_restore_id: st0.restore_id }), 'حفظ حالة التحقق في الخادم');
J({ t: 'verified' });
await afterVerified(() => rpc('restore_finish', { p_restore_id: st0.restore_id, p_name: finalName }), 'إنهاء الاسترجاع (تغيير الاسم)');
J({ t: 'finished', name: finalName, partial });
// النسخة الجزئية (بإذن ALLOW_PARTIAL) ما تطلع «كاملة» أبداً: اسمها يقول جزئية، والنتيجة partial، ورمز الخروج 3
Object.assign(report, { ok: !partial, partial, restore_id: st0.restore_id, workspace_id: wsId, workspace_name: finalName });
delete report.resume_command; delete report.cleanup_command;
print();
process.exit(partial ? 3 : 0);

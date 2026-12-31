// P0.6-11 (5.3.6): مصفوفة الصلاحيات الفعلية لكل دور وعملية، على بيئة Supabase محلية معزولة (start-perm.sh):
// PostgREST حقيقي + خادم Supabase Storage حقيقي (تنزيل الملف فعلاً بالبايتات، وروابط موقعة بمدة)، ودالة المساعد نفسها.
// الأدوار: مالك، مدير (موظف بكل الصلاحيات حتى الحذف)، موظف كامل (صلاحيات الدور الافتراضية)، موظف محدود (كهرباء وماء بس،
// بدون رفع ولا تعديل)، محاسب، مشاهد، موظف انشالت عضويته، مستخدم من مساحة ثانية، وزائر غير مسجل.
// كل خانة: المتوقع حسب التصميم مقابل الفعلي. ما نعتبر SELECT من storage.objects دليل تنزيل: التنزيل يصير من Storage API.
// النتيجة: CSV في OUT. بيانات وهمية ومفتاح اختبار محلي فقط
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../e2e/package.json', import.meta.url));
const pg = require('pg');
const GW = 'http://127.0.0.1:3011';
const SECRET = 'super-secret-jwt-token-for-local-tests-only-0123456789';
const OUT = process.env.OUT || '/tmp/perm-matrix'; fs.mkdirSync(OUT, { recursive: true });
const db = new pg.Pool({ connectionString: 'postgres://supabase_admin:postgres@127.0.0.1:54331/postgres' });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(claims); return h + '.' + p + '.' + crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url'); };
const ANON = jwt({ role: 'anon', iss: 'local', exp: 4102444800 });
const tag = Date.now().toString(36);
const U = {}; const ROLES = ['owner', 'manager', 'staff_full', 'staff_limited', 'accountant', 'viewer', 'removed', 'other_ws', 'anon'];
const AR = { owner: 'مالك', manager: 'مدير (موظف بكل الصلاحيات)', staff_full: 'موظف كامل الصلاحيات (افتراضي)', staff_limited: 'موظف محدود (كهرباء وماء، بدون رفع/تعديل)',
  accountant: 'محاسب', viewer: 'مشاهد', removed: 'موظف أزيلت عضويته', other_ws: 'مستخدم من مساحة أخرى', anon: 'غير مسجل' };
for (const r of ROLES) if (r !== 'anon') U[r] = crypto.randomUUID();
const tok = (r) => r === 'anon' ? ANON : jwt({ sub: U[r], role: 'authenticated', aud: 'authenticated', email: `${r}-${tag}@perm.test`, exp: Math.floor(Date.now() / 1000) + 3600 });
const H = (r, extra = {}) => ({ apikey: ANON, Authorization: 'Bearer ' + tok(r), ...extra });
const rest = async (r, path, opt = {}) => {
  const res = await fetch(GW + '/rest/v1/' + path, { ...opt, headers: { 'content-type': 'application/json', Prefer: 'return=representation', ...H(r), ...(opt.headers || {}) } });
  const txt = await res.text(); let j = null; try { j = JSON.parse(txt); } catch {}
  return { status: res.status, j, txt };
};
const asUser = async (r, sql, params = []) => {
  const c = await db.connect();
  try {
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U[r], role: 'authenticated' })]);
    const out = await c.query(sql, params); await c.query('commit'); return out;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
};

// ---------- التجهيز ----------
for (const r of Object.keys(U)) await db.query("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')", [U[r], `${r}-${tag}@perm.test`]);
const WS = (await asUser('owner', 'select public.create_workspace($1) as w', ['صلاحيات P06 ' + tag])).rows[0].w;
const WS2 = (await asUser('other_ws', 'select public.create_workspace($1) as w', ['مساحة ثانية P06 ' + tag])).rows[0].w;
await db.query("update public.workspaces set services = array['invoices','utilities','rentals','receipts','warranties'] where id = $1", [WS]);
const mem = async (r, role, perms) => db.query('insert into public.members (workspace_id, user_id, role, perms) values ($1, $2, $3, $4)', [WS, U[r], role, perms ? JSON.stringify(perms) : null]);
await mem('manager', 'editor', { upload: true, edit: true, delete: true, props: true, export: true });
await mem('staff_full', 'editor', null);
await mem('staff_limited', 'editor', { services: ['utilities'], upload: false, edit: false });
await mem('accountant', 'accountant', null);
await mem('viewer', 'viewer', null);
await mem('removed', 'editor', null);
const ins = async (o) => (await asUser('owner', `insert into public.documents (workspace_id, ${Object.keys(o).join(',')}) values ($1, ${Object.keys(o).map((_, i) => '$' + (i + 2)).join(',')}) returning id`, [WS, ...Object.values(o)])).rows[0].id;
const INV = await ins({ kind: 'invoice', doc_no: 'INV-PERM-' + tag, party: 'مورد سري ' + tag, amount: 50, currency: 'OMR', currency_confirmed: true, doc_date: '2026-06-01' });
const EL = await ins({ kind: 'electricity', account_no: 'E-PERM', doc_no: 'EL-PERM-' + tag, amount: 7, currency: 'OMR', currency_confirmed: true, bill_month: '2026-06-01' });
const RC = await ins({ kind: 'receipt', doc_no: 'RC-PERM-' + tag, paid_amount: 50, currency: 'OMR', currency_confirmed: true, doc_date: '2026-06-02' });
const DEL = {}; for (const r of ROLES) DEL[r] = await ins({ kind: 'invoice', doc_no: `DEL-${r}-${tag}`, party: 'حذف ' + r, amount: 1, currency: 'OMR', currency_confirmed: true, doc_date: '2026-06-03' });
const LNK = {}; for (const r of ROLES) LNK[r] = await ins({ kind: 'receipt', doc_no: `LNK-${r}-${tag}`, paid_amount: 5, currency: 'OMR', currency_confirmed: true, doc_date: '2026-06-04' });
// الملفات الأصلية: المالك يرفعها فعلاً عن طريق Storage API
const FILES = {};
for (const [id, label] of [[INV, 'INV'], [EL, 'EL']]) {
  const name = `${WS}/${id}.jpg`, bytes = Buffer.from(`ORIGINAL-${label}-${tag}-` + crypto.randomBytes(16).toString('hex'));
  const up = await fetch(`${GW}/storage/v1/object/docs/${name}`, { method: 'POST', headers: { ...H('owner'), 'content-type': 'image/jpeg' }, body: bytes });
  if (!up.ok) throw new Error('upload ' + up.status + ' ' + await up.text());
  await asUser('owner', 'update public.documents set image_path = $1 where id = $2', [name, id]);
  FILES[label] = { name, bytes };
}
// روابط موقعة أنشأها أعضاء قبل ما تتغير صلاحيتهم (عشان نقيس وش يصير بعد التغيير)
const signFor = async (r, name, secs) => {
  const s = await fetch(`${GW}/storage/v1/object/sign/docs/${name}`, { method: 'POST', headers: { ...H(r), 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: secs }) });
  const j = await s.json().catch(() => ({})); return { status: s.status, url: j.signedURL ? GW + '/storage/v1' + j.signedURL : null };
};
const preRemoved = await signFor('removed', FILES.INV.name, 120);
const preLimited = await signFor('staff_full', FILES.INV.name, 120); // staff_full بيصير محدود بعدين
await asUser('owner', 'delete from public.members where workspace_id = $1 and user_id = $2', [WS, U.removed]);

// ---------- العمليات ----------
const rows = []; let fails = 0;
const rec = (r, op, expected, actual, evidence) => {
  const pass = String(expected) === String(actual);
  if (!pass) fails++;
  rows.push({ role: r, role_ar: AR[r], op, expected, actual, status: pass ? 'PASS' : 'FAIL', evidence: String(evidence).replace(/\s+/g, ' ').slice(0, 160) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${r.padEnd(13)} ${op.padEnd(26)} expected=${expected} actual=${actual}  ${String(evidence).slice(0, 90)}`);
};
const SEES_ALL = new Set(['owner', 'manager', 'staff_full', 'accountant', 'viewer']);
const CAN_EDIT = new Set(['owner', 'manager', 'staff_full']);
const CAN_DEL = new Set(['owner', 'manager']);
const download = async (r, name) => {
  const res = await fetch(`${GW}/storage/v1/object/authenticated/docs/${name}`, { headers: H(r) });
  const buf = Buffer.from(await res.arrayBuffer()); return { status: res.status, buf };
};
const ask = async (r) => {
  await fetch(GW + '/_test/aireqs/clear');
  const res = await fetch(GW + '/functions/v1/ask', { method: 'POST', headers: { ...H(r), 'content-type': 'application/json' }, body: JSON.stringify({ workspace_id: WS, question: 'كم مجموع كل المستندات؟', history: [] }) });
  const txt = await res.text();
  const reqs = await (await fetch(GW + '/_test/aireqs')).json();
  const sent = JSON.stringify(reqs);
  return { status: res.status, txt, leaksInv: sent.includes('INV-PERM-' + tag) || sent.includes('مورد سري ' + tag), seesEl: sent.includes('EL-PERM-' + tag), reqs: reqs.length };
};
for (const r of ROLES) {
  const all = SEES_ALL.has(r), lim = r === 'staff_limited';
  // 1) قراءة المستند (فاتورة) وفاتورة الكهرباء
  let x = await rest(r, `documents?select=id,doc_no&id=in.(${INV},${EL})`);
  const got = new Set((Array.isArray(x.j) ? x.j : []).map((d) => d.id));
  rec(r, 'read invoice', all ? 'yes' : 'no', got.has(INV) ? 'yes' : 'no', `HTTP ${x.status} rows=${got.size}`);
  rec(r, 'read electricity bill', all || lim ? 'yes' : 'no', got.has(EL) ? 'yes' : 'no', `HTTP ${x.status}`);
  // 2) التفاصيل: كل الأعمدة + سجل النشاط للمستند
  x = await rest(r, `documents?select=*&id=eq.${INV}`);
  const det = Array.isArray(x.j) && x.j.length === 1 && x.j[0].amount != null;
  const act = await rest(r, `activity?select=id,title&ref=eq.${INV}`);
  rec(r, 'read invoice details+activity', all ? 'yes' : 'no', det || (Array.isArray(act.j) && act.j.length > 0) ? 'yes' : 'no', `doc HTTP ${x.status} n=${Array.isArray(x.j) ? x.j.length : '-'}; activity HTTP ${act.status} n=${Array.isArray(act.j) ? act.j.length : '-'}`);
  // 3) التعديل
  x = await rest(r, `documents?id=eq.${INV}`, { method: 'PATCH', body: JSON.stringify({ description: 'تعديل ' + r }) });
  const dbDesc = (await db.query('select description from public.documents where id = $1', [INV])).rows[0].description;
  rec(r, 'update invoice', CAN_EDIT.has(r) ? 'yes' : 'no', dbDesc === 'تعديل ' + r ? 'yes' : 'no', `HTTP ${x.status} ${x.txt.slice(0, 80)}`);
  // 4) الحذف
  x = await rest(r, `documents?id=eq.${DEL[r]}`, { method: 'DELETE' });
  const gone = (await db.query('select count(*)::int n from public.documents where id = $1', [DEL[r]])).rows[0].n === 0;
  rec(r, 'delete document', CAN_DEL.has(r) ? 'yes' : 'no', gone ? 'yes' : 'no', `HTTP ${x.status} ${x.txt.slice(0, 80)}`);
  // 5) البحث
  x = await rest(r, `documents?select=id&party=ilike.*${encodeURIComponent('مورد سري ' + tag)}*`);
  rec(r, 'search hidden supplier', all ? 'found' : 'none', Array.isArray(x.j) && x.j.length ? 'found' : 'none', `HTTP ${x.status} n=${Array.isArray(x.j) ? x.j.length : '-'}`);
  // 6) التصدير (دفتر المحاسب على الخادم)
  x = await rest(r, `ledger?select=id&workspace_id=eq.${WS}`);
  const lg = new Set((Array.isArray(x.j) ? x.j : []).map((d) => d.id));
  rec(r, 'export ledger: invoice row', all ? 'yes' : 'no', lg.has(INV) ? 'yes' : 'no', `HTTP ${x.status} rows=${lg.size}`);
  rec(r, 'export ledger: electricity row', all || lim ? 'yes' : 'no', lg.has(EL) ? 'yes' : 'no', `HTTP ${x.status}`);
  // 7) الربط: سند دفع يتربط بالفاتورة
  x = await rest(r, `documents?id=eq.${LNK[r]}`, { method: 'PATCH', body: JSON.stringify({ linked_id: INV, link_manual: true }) });
  const linked = (await db.query('select linked_id from public.documents where id = $1', [LNK[r]])).rows[0].linked_id === INV;
  rec(r, 'link receipt to invoice', CAN_EDIT.has(r) ? 'yes' : 'no', linked ? 'yes' : 'no', `HTTP ${x.status} ${x.txt.slice(0, 80)}`);
  // 8) الاستعلامات المجمعة
  x = await rest(r, 'rpc/my_workspaces_summary', { method: 'POST', body: '{}' });
  const inSum = x.txt.includes(WS);
  rec(r, 'aggregate: workspace summary', r === 'anon' || r === 'removed' || r === 'other_ws' ? 'no' : 'yes', inSum ? 'yes' : 'no', `HTTP ${x.status}`);
  x = await rest(r, `alerts?select=*&workspace_id=eq.${WS}`);
  const alertLeak = x.txt.includes('INV-PERM-' + tag) || x.txt.includes('مورد سري ' + tag);
  rec(r, 'aggregate: alerts leak invoice', 'no', alertLeak && !all ? 'yes' : 'no', `HTTP ${x.status} n=${Array.isArray(x.j) ? x.j.length : '-'}`);
  // 9) المساعد
  const a = await ask(r);
  rec(r, 'assistant: invoice reaches AI', all ? 'yes' : 'no', a.leaksInv ? 'yes' : 'no', `HTTP ${a.status} ai_requests=${a.reqs} ${a.txt.slice(0, 60)}`);
  // 10) تنزيل الملف الأصلي فعلاً من Storage API
  let d = await download(r, FILES.INV.name);
  const same = d.status === 200 && Buffer.compare(d.buf, FILES.INV.bytes) === 0;
  rec(r, 'download invoice original', all ? 'bytes match' : 'denied', same ? 'bytes match' : 'denied', `HTTP ${d.status} ${d.buf.length}B`);
  d = await download(r, FILES.EL.name);
  rec(r, 'download electricity original', all || lim ? 'bytes match' : 'denied', d.status === 200 && Buffer.compare(d.buf, FILES.EL.bytes) === 0 ? 'bytes match' : 'denied', `HTTP ${d.status}`);
  // 11) رابط مؤقت: إنشاؤه، يشتغل، ثم ينتهي بعد مدته
  const s = await signFor(r, FILES.INV.name, 2);
  let sv = 'none';
  if (s.url) { const g = await fetch(s.url); sv = g.status === 200 && Buffer.compare(Buffer.from(await g.arrayBuffer()), FILES.INV.bytes) === 0 ? 'works' : 'broken ' + g.status; }
  rec(r, 'signed URL for invoice', all ? 'works' : 'none', sv, `sign HTTP ${s.status}`);
  if (s.url) {
    await new Promise((ok) => setTimeout(ok, 3500));
    const g = await fetch(s.url);
    rec(r, 'signed URL after expiry (2s)', 'rejected', g.status === 200 ? 'still works' : 'rejected', `HTTP ${g.status}`);
  }
}
// 12) بعد تغيير الصلاحيات
// المالك نفسه يضيّق صلاحية الموظف (التعديل على الصلاحيات للمالك بس)
await asUser('owner', 'update public.members set perms = $1 where workspace_id = $2 and user_id = $3', [JSON.stringify({ services: ['utilities'] }), WS, U.staff_full]);
let d = await download('staff_full', FILES.INV.name);
rec('staff_full', 'after narrowing: download invoice', 'denied', d.status === 200 ? 'bytes match' : 'denied', `HTTP ${d.status}`);
let s2 = await signFor('staff_full', FILES.INV.name, 60);
rec('staff_full', 'after narrowing: new signed URL', 'none', s2.url ? 'created' : 'none', `HTTP ${s2.status}`);
let g = preLimited.url ? await fetch(preLimited.url) : { status: 0 };
rec('staff_full', 'after narrowing: OLD signed URL (≤expiry)', 'works until expiry (design)', g.status === 200 ? 'works until expiry (design)' : 'rejected', `HTTP ${g.status}; created before change with expiresIn=120`);
g = preRemoved.url ? await fetch(preRemoved.url) : { status: 0 };
rec('removed', 'after removal: OLD signed URL (≤expiry)', 'works until expiry (design)', g.status === 200 ? 'works until expiry (design)' : 'rejected', `HTTP ${g.status}; sign before removal=${preRemoved.status}`);
d = await download('removed', FILES.INV.name);
rec('removed', 'after removal: download invoice', 'denied', d.status === 200 ? 'bytes match' : 'denied', `HTTP ${d.status}`);
// 13) SELECT على storage.objects لوحده مو دليل: نسجل الفرق إن وجد
const so = await rest('staff_limited', `rpc/storage_doc_unused`, { method: 'POST', body: JSON.stringify({ p_name: FILES.INV.name }) });
rec('staff_limited', 'rpc storage_doc_unused (internal helper)', 'not callable or boolean only', so.status === 200 ? (typeof so.j === 'boolean' ? 'not callable or boolean only' : 'leaks ' + so.txt.slice(0, 40)) : 'not callable or boolean only', `HTTP ${so.status} ${so.txt.slice(0, 60)}`);

const head = 'Role,Role (AR),Operation,Expected,Actual,Status,Evidence';
const csv = [head].concat(rows.map((x) => [x.role, x.role_ar, x.op, x.expected, x.actual, x.status, x.evidence].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','))).join('\n');
fs.writeFileSync(`${OUT}/permissions-matrix.csv`, '\uFEFF' + csv + '\n');
console.log(`\nPERM_MATRIX rows=${rows.length} pass=${rows.length - fails} fail=${fails}`);
await db.end();
process.exit(fails ? 1 : 0);

// خادم اختبار محلي يحاكي Supabase:
//  /             ملفات التطبيق (web/)
//  /auth/v1      دخول برمز (الرمز دائماً 123456) وإصدار JWT
//  /rest/v1      يمرر إلى PostgREST الحقيقي على قاعدة الاختبار
//  /storage/v1   تخزين في الذاكرة، والصلاحية تُفحص بسياسات storage.objects في القاعدة
//  /functions/v1 يمرر إلى دالة extract الحقيقية (Deno)
//  /anthropic    يحاكي Claude بردود من طابور يملؤه الاختبار
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const PORT = +(process.env.PORT || 8090);
const SECRET = process.env.JWT_SECRET || 'super-secret-jwt-token-for-local-tests-only-0123456789';
const PGRST = process.env.PGRST || 'http://127.0.0.1:3000';
const FN = process.env.FN || 'http://127.0.0.1:8000';
const WEB = path.resolve(process.env.WEB || new URL('../../web', import.meta.url).pathname);
const db = new pg.Pool({ connectionString: process.env.DB || 'postgres://supabase_admin:postgres@127.0.0.1:54329/postgres' });

const b64u = (b) => Buffer.from(b).toString('base64url');
export function sign(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64u(JSON.stringify(payload));
  const s = crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url');
  return `${h}.${p}.${s}`;
}
function verify(tok) {
  const [h, p, s] = String(tok || '').split('.');
  if (!s || crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url') !== s) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url').toString());
  return c.exp && c.exp < Date.now() / 1000 ? null : c;
}
const bearer = (req) => verify((req.headers.authorization || '').replace(/^Bearer /, ''));

export const ANON = sign({ role: 'anon', iss: 'supabase', exp: 4102444800 });
const otps = new Map();
const refresh = new Map();
const logouts = [];
const usedRefresh = new Map();
const files = new Map();
const aiQueue = [];
// 5.3.5: آخر طلبات الذكاء (للاختبار يقرأ نتيجة أداة المساعد كما حسبها الخادم). إضافة فقط، ما تغيّر أي رد
const aiReqs = [];
const log = [];

async function userFor(email) {
  const r = await db.query('select id, email, created_at from auth.users where email = $1', [email]);
  if (r.rows[0]) return r.rows[0];
  const id = crypto.randomUUID();
  const n = await db.query("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated') returning id, email, created_at", [id, email]);
  return n.rows[0];
}
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: u.created_at };
  // 5.3.6: حسابات الاختبار اللي تبدأ بـ short- رمزها يعيش 100 ثانية بس (أكثر من هامش المكتبة 90 ثانية) (عشان نختبر رمز منتهي على الجهاز)
  const ttl = /^short-/.test(String(u.email)) ? 100 : 3600;
  const access_token = sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp: now + ttl, iat: now });
  const refresh_token = crypto.randomBytes(16).toString('hex');
  refresh.set(refresh_token, u);
  return { access_token, token_type: 'bearer', expires_in: ttl, expires_at: now + ttl, refresh_token, user };
}

const send = (res, code, body, headers = {}) => {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(code, { 'content-type': isBuf ? 'application/octet-stream' : 'application/json', 'access-control-allow-origin': '*', ...headers });
  res.end(isBuf ? body : body == null ? '' : JSON.stringify(body));
};
const readBody = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });

async function proxy(req, res, target, body) {
  const url = target + req.url;
  const headers = { ...req.headers }; delete headers.host; delete headers['content-length']; delete headers.connection;
  const r = await fetch(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
  const out = Buffer.from(await r.arrayBuffer());
  const h = {}; r.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) h[k] = v; });
  h['access-control-allow-origin'] = '*';
  h['access-control-expose-headers'] = 'content-range, x-total-count';
  res.writeHead(r.status, h); res.end(out);
}

// يفحص سياسات التخزين في القاعدة بصلاحية المستخدم
async function storageCheck(claims, op, bucket, name) {
  const c = await db.connect();
  try {
    await c.query('begin');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    let ok;
    if (op === 'insert') {
      await c.query('insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)', [bucket, name, claims.sub]);
      ok = true;
      await c.query('commit');
      return ok;
    }
    const r = await c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
    ok = r.rowCount > 0;
    if (op === 'delete' && ok) await c.query('delete from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
    await c.query('commit');
    return ok;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    return false;
  } finally { c.release(); }
}

// storage-js يرسل الملف كـ multipart؛ نطلع الملف نفسه
function unpart(ct, body) {
  const b = ct.match(/boundary=(.+)$/);
  if (!b) return { type: ct, data: body };
  const parts = body.toString('latin1').split('--' + b[1]);
  for (const part of parts) {
    const i = part.indexOf('\r\n\r\n'); if (i < 0) continue;
    const head = part.slice(0, i); const t = head.match(/content-type:\s*([^\r\n]+)/i);
    if (t && !/text\/plain/.test(t[1])) return { type: t[1], data: Buffer.from(part.slice(i + 4, part.length - 2), 'latin1') };
  }
  return { type: ct, data: body };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (req.method === 'OPTIONS') {
      return send(res, 204, null, { 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS' });
    }
    const body = await readBody(req);
    log.push(`${req.method} ${p}`);

    // ---- أدوات الاختبار ----
    if (p === '/_test/ai') { aiQueue.push(...JSON.parse(body.toString())); return send(res, 200, { queued: aiQueue.length }); }
    if (p === '/_test/aireqs') return send(res, 200, aiReqs);
    if (p === '/_test/logouts') { if (req.method === 'POST') logouts.length = 0; return send(res, 200, logouts); }
    if (p === '/_test/state') return send(res, 200, { aiQueue: aiQueue.length, files: [...files.keys()], log: log.slice(-200) });

    // ---- Auth ----
    if (p === '/auth/v1/otp') {
      const { email } = JSON.parse(body.toString() || '{}');
      otps.set(String(email).toLowerCase(), '123456');
      return send(res, 200, {});
    }
    if (p === '/auth/v1/verify') {
      const { email, token } = JSON.parse(body.toString() || '{}');
      if (otps.get(String(email).toLowerCase()) !== token) return send(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      otps.delete(String(email).toLowerCase());
      return send(res, 200, session(await userFor(String(email).toLowerCase())));
    }
    if (p === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
      const { refresh_token } = JSON.parse(body.toString() || '{}');
      // 5.3.6: مثل GoTrue (refresh_token_reuse_interval = 10 ثواني): نفس رمز التجديد لو انستخدم قبل أقل من 10 ثواني يرجع جلسة
      const reused = usedRefresh.get(refresh_token);
      const usr = refresh.get(refresh_token) || (reused && Date.now() - reused.at < 10000 ? reused.u : null);
      if (!usr) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
      if (refresh.has(refresh_token)) usedRefresh.set(refresh_token, { u: usr, at: Date.now() });
      refresh.delete(refresh_token);
      return send(res, 200, session(usr));
    }
    if (p === '/auth/v1/user') {
      const c = bearer(req); if (!c) return send(res, 401, { msg: 'invalid JWT' });
      const r = await db.query('select id, email, created_at from auth.users where id = $1', [c.sub]);
      const x = r.rows[0];
      return send(res, 200, { id: x.id, aud: 'authenticated', role: 'authenticated', email: x.email, app_metadata: {}, user_metadata: {}, created_at: x.created_at });
    }
    // 5.3.6: مثل GoTrue: رمز منتهي أو غير صالح = 403 (قبل: 204 لأي طلب، فما كان يبين لو التطبيق يرسل رمز منتهي)،
    //   والخروج من كل الأجهزة يلغي كل رموز التجديد للمستخدم. كل محاولة تنسجل في /_test/logouts
    if (p === '/auth/v1/logout') {
      const c = bearer(req), scope = u.searchParams.get('scope') || 'local';
      logouts.push({ scope, valid: !!c, sub: c ? c.sub : null, at: Date.now() });
      if (!c) return send(res, 403, { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT: token is expired' });
      if (scope === 'global') { for (const [k, v] of [...refresh]) if (v && v.id === c.sub) refresh.delete(k); for (const [k, v] of [...usedRefresh]) if (v.u && v.u.id === c.sub) usedRefresh.delete(k); }
      return send(res, 204, null);
    }

    // ---- REST ----
    if (p.startsWith('/rest/v1/')) { req.url = req.url.replace('/rest/v1', ''); return await proxy(req, res, PGRST, body); }

    // ---- Storage ----
    let m = p.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/);
    if (m && req.method === 'POST') {
      const c = bearer(req); if (!c) return send(res, 401, { message: 'unauthorized' });
      const name = decodeURIComponent(m[2]);
      if (!(await storageCheck(c, 'select', m[1], name))) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      const t = sign({ url: m[1] + '/' + name, exp: Math.floor(Date.now() / 1000) + 900 });
      return send(res, 200, { signedURL: `/object/sign/${m[1]}/${name}?token=${t}` });
    }
    m = p.match(/^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/);
    if (m && req.method === 'GET' && m[1] !== 'sign' && m[1] !== 'public') {
      const c = bearer(req); if (!c) return send(res, 401, { message: 'unauthorized' });
      const name = decodeURIComponent(m[2]);
      const f = files.get(m[1] + '/' + name);
      if (!f || !(await storageCheck(c, 'select', m[1], name))) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      res.writeHead(200, { 'content-type': f.type || 'image/jpeg' }); return res.end(f.data);
    }
    // قائمة الملفات (مثل Supabase: البادئة + بحث بالاسم)
    m = p.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
    if (m && req.method === 'POST') {
      const c = bearer(req); if (!c) return send(res, 401, { message: 'unauthorized' });
      const { prefix = '', search = '', limit = 100, offset = 0 } = JSON.parse(body.toString() || '{}');
      const out = [];
      for (const k of files.keys()) {
        if (!k.startsWith(m[1] + '/' + (prefix ? prefix + '/' : ''))) continue;
        const name = k.slice(m[1].length + 1 + (prefix ? prefix.length + 1 : 0));
        if (name.includes('/') || (search && !name.startsWith(search))) continue;
        const f = files.get(k);
        if (await storageCheck(c, 'select', m[1], (prefix ? prefix + '/' : '') + name)) out.push({ name, id: f.id, updated_at: f.at, metadata: { eTag: '"' + f.etag + '"', size: f.data.length, mimetype: f.type } });
      }
      out.sort((a, b) => a.name < b.name ? -1 : 1);
      return send(res, 200, out.slice(offset, offset + limit));
    }
    m = p.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (m && req.method === 'POST') {
      const c = bearer(req); if (!c) return send(res, 401, { message: 'unauthorized' });
      const name = decodeURIComponent(m[2]);
      if (!(await storageCheck(c, 'insert', m[1], name))) return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      const f0 = unpart(req.headers['content-type'] || '', body);
      // مثل Supabase: لكل ملف معرّف ووقت تعديل وبصمة (eTag) تتغير لو انرفع ملف ثاني بنفس المسار
      files.set(m[1] + '/' + name, Object.assign(f0, { id: (files.get(m[1] + '/' + name) || {}).id || crypto.randomUUID(), at: new Date().toISOString(), etag: crypto.createHash('md5').update(f0.data).digest('hex') }));
      return send(res, 200, { Key: m[1] + '/' + name, Id: crypto.randomUUID() });
    }
    if (p.match(/^\/storage\/v1\/object\/([^/]+)$/) && req.method === 'DELETE') {
      const c = bearer(req); if (!c) return send(res, 401, { message: 'unauthorized' });
      const bucket = p.split('/')[4];
      const { prefixes } = JSON.parse(body.toString());
      const out = [];
      for (const n of prefixes) if (await storageCheck(c, 'delete', bucket, n)) { files.delete(bucket + '/' + n); out.push({ name: n }); }
      return send(res, 200, out);
    }

    // ---- Functions ----
    if (p.startsWith('/functions/v1/ask')) { req.url = req.url.replace('/functions/v1/ask', '/'); return await proxy(req, res, FN.replace('8000', '8001'), body); }
    if (p.startsWith('/functions/v1/')) { req.url = req.url.replace('/functions/v1/extract', '/'); return await proxy(req, res, FN, body); }

    // ---- Anthropic (وهمي) ----
    if (p.startsWith('/anthropic/v1/messages')) {
      const reqj = JSON.parse(body.toString());
      log.push('AI ' + reqj.model);
      aiReqs.push(reqj); if (aiReqs.length > 10) aiReqs.shift();
      const next = aiQueue.shift();
      if (!next) return send(res, 500, { type: 'error', error: { type: 'api_error', message: 'mock queue empty' } });
      if (next.status) return send(res, next.status, { type: 'error', error: { type: 'rate_limit_error', message: 'busy' } });
      if (next.raw) return send(res, 200, { id: 'msg_x', type: 'message', role: 'assistant', model: reqj.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 }, ...next.raw });
      return send(res, 200, {
        id: 'msg_' + crypto.randomBytes(6).toString('hex'), type: 'message', role: 'assistant', model: reqj.model,
        content: [{ type: 'text', text: JSON.stringify(next) }], stop_reason: 'end_turn', stop_sequence: null,
        usage: { input_tokens: 1500, output_tokens: 300 },
      });
    }

    // ---- ملفات موقّعة ----
    if (p.startsWith('/storage/v1/object/sign/')) {
      const name = decodeURIComponent(p.replace('/storage/v1/object/sign/', ''));
      const c = verify(u.searchParams.get('token'));
      const f = files.get(name);
      if (!c || c.url !== name || !f) return send(res, 400, { message: 'invalid signature' });
      res.writeHead(200, { 'content-type': f.type || 'image/jpeg' }); return res.end(f.data);
    }

    // ---- إعدادات التطبيق للاختبار ----
    if (p === '/config.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
      return res.end(`window.DAFTAR_CONFIG = { SUPABASE_URL: 'http://127.0.0.1:${PORT}', SUPABASE_ANON_KEY: '${ANON}' };`);
    }

    // ---- ملفات التطبيق ----
    let fp = path.join(WEB, decodeURIComponent(p === '/' ? '/index.html' : p));
    if (!fp.startsWith(WEB) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: String(e.message || e) });
  }
});
server.on('upgrade', (req, sock) => sock.destroy()); // لا يوجد Realtime محلياً
server.listen(PORT, '127.0.0.1', () => console.log('MOCK_READY ' + PORT));

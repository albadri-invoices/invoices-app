// بوابة محلية بنفس مسارات Supabase المستضاف: /rest/v1 ← PostgREST، /storage/v1 ← خادم Storage الحقيقي،
// /functions/v1/ask ← دالة المساعد، و/anthropic ← ذكاء اصطناعي وهمي يسجّل كل طلب (عشان نشوف وش وصل له من بيانات)
import http from 'node:http';
const PORT = +(process.env.PORT || 3011);
const T = { rest: 'http://127.0.0.1:3010', storage: 'http://127.0.0.1:5001', ask: 'http://127.0.0.1:8011' };
const aiReqs = [];
const proxy = (req, res, base, path, body) => {
  const u = new URL(path, base);
  const h = { ...req.headers }; delete h.host; h['content-length'] = body.length;
  const r = http.request(u, { method: req.method, headers: h }, (pr) => { res.writeHead(pr.statusCode, pr.headers); pr.pipe(res); });
  r.on('error', (e) => { res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message) })); });
  r.end(body);
};
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
  const p = req.url;
  if (p.startsWith('/rest/v1/')) return proxy(req, res, T.rest, p.slice(8), body);
  if (p.startsWith('/storage/v1/')) return proxy(req, res, T.storage, p.slice(11), body);
  if (p.startsWith('/functions/v1/ask')) return proxy(req, res, T.ask, p.slice('/functions/v1/ask'.length) || '/', body);
  if (p.startsWith('/anthropic/v1/messages')) {
    const j = JSON.parse(body.toString()); aiReqs.push(j); if (aiReqs.length > 50) aiReqs.shift();
    // أول طلب: يطلب الأداة بدون فلاتر (كل المستندات اللي يسمح فيها الخادم لهالمستخدم). الثاني (فيه نتيجة الأداة): جواب نصي
    const last = j.messages[j.messages.length - 1];
    const hasResult = Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result');
    const base = { id: 'msg_perm', type: 'message', role: 'assistant', model: j.model, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    res.writeHead(200, { 'content-type': 'application/json' });
    if (!hasResult) return res.end(JSON.stringify({ ...base, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_perm', name: 'query_documents', input: {} }] }));
    return res.end(JSON.stringify({ ...base, stop_reason: 'end_turn', content: [{ type: 'text', text: 'جواب اختبار' }] }));
  }
  if (p === '/_test/aireqs') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(aiReqs)); }
  if (p === '/_test/aireqs/clear') { aiReqs.length = 0; res.writeHead(204); return res.end(); }
  res.writeHead(404); res.end();
}).listen(PORT, '127.0.0.1', () => console.log('GATEWAY_READY ' + PORT));

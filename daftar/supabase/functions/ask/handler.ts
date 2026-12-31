// معالج «اسأل دفترك»
import { type DataInfo, disclosure, type Query, type Row, runQuery, system, TOOL } from "./lib.ts";

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown };
type Msg = { role: "user" | "assistant"; content: unknown };

export type Deps = {
  consumeAsk: (auth: string, ws: string) => Promise<{ error: string | null; status: number }>;
  loadData: (auth: string, ws: string) => Promise<{ name: string; rows: Row[]; units: string[]; info?: DataInfo }>;
  callClaude: (req: { system: string; messages: Msg[]; tools: unknown[] }) => Promise<{ stop_reason: string; content: Block[] }>;
  today?: () => string;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
}
const log = (ev: Record<string, unknown>) => console.log(JSON.stringify({ fn: "ask", at: new Date().toISOString(), ...ev }));

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "الطريقة غير مدعومة" }, 405);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "سجّل دخولك أولاً" }, 401);
  let body: { workspace_id?: string; question?: string; history?: Array<{ q: string; a: string }> };
  try { body = await req.json(); } catch { return json({ error: "طلب غير صحيح" }, 400); }
  const ws = String(body.workspace_id || "");
  const question = String(body.question || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(ws)) return json({ error: "مساحة غير صحيحة" }, 400);
  if (question.length < 3 || question.length > 500) return json({ error: "اكتب سؤالك (من 3 إلى 500 حرف)" }, 400);

  // 5.3.6 (مراجعة مستقلة R10): شكل «history» نفحصه قبل الخصم: لو مو قائمة أو فيها عنصر مو كائن = طلب غير صحيح (400) بدون خصم
  //   (قبل: الخطأ يطلع بعد ما ينخصم السؤال، والمستخدم ياخذ 502)
  if (body.history != null && (!Array.isArray(body.history) || body.history.some((h) => !h || typeof h !== "object"))) {
    return json({ error: "طلب غير صحيح" }, 400);
  }
  const q = await deps.consumeAsk(auth, ws);
  if (q.error) return json({ error: q.error }, q.status);

  const t0 = Date.now();
  try {
    const data = await deps.loadData(auth, ws);
    const today = (deps.today || (() => new Date().toISOString().slice(0, 10)))();
    const messages: Msg[] = [];
    for (const h of (body.history || []).slice(-3)) {
      messages.push({ role: "user", content: String(h.q).slice(0, 500) }, { role: "assistant", content: String(h.a).slice(0, 1500) });
    }
    messages.push({ role: "user", content: question });
    let refs: string[] = [];
    // deno-lint-ignore no-explicit-any
    const outs: any[] = [];
    for (let turn = 0; turn < 6; turn++) {
      const r = await deps.callClaude({ system: system(today, data.name, { docs: data.rows.length, units: data.units }), messages, tools: [TOOL] });
      if (r.stop_reason === "refusal") return json({ error: "ما أقدر أجاوب على هذا السؤال" }, 422);
      const uses = r.content.filter((b) => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || !uses.length) {
        const answer = r.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
        log({ ev: "ok", ws, turns: turn + 1, ms: Date.now() - t0 });
        // ملاحظة النقص من الخادم نفسه، حتى لو النموذج نسى يذكرها
        const note = disclosure(outs);
        const base = answer || "ما لقيت جواب واضح، جرّب تكتب السؤال بطريقة ثانية.";
        return json({ answer: note ? base + "\n" + note : base, complete: outs.every((o) => o.complete), notice: note || undefined, refs: refs.slice(0, 10) });
      }
      messages.push({ role: "assistant", content: r.content });
      messages.push({
        role: "user",
        content: uses.map((u) => {
          const out = runQuery(data.rows, (u.input || {}) as Query, data.info || {});
          outs.push(out);
          refs = out.rows.map((x) => x.id);
          return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) };
        }),
      });
    }
    return json({ answer: "السؤال احتاج خطوات كثيرة، جرّب تقسمه لسؤالين.", refs: refs.slice(0, 10) });
  } catch (e) {
    const err = e as { status?: number; message?: string };
    log({ ev: "fail", ws, status: err.status || 0, msg: String(err.message || "").slice(0, 200) });
    if (err.status === 429 || err.status === 529) return json({ error: "الضغط عالي الحين، جرّب بعد دقيقة" }, 429);
    return json({ error: "صار خطأ، جرّب مرة ثانية" }, 502);
  }
}

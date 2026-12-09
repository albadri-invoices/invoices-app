// معالج الطلب: يتحقق من المستخدم والحد الشهري، ثم يقرأ المستند بـ Claude
import { PROMPT, SCHEMA, type Raw, needsSecondPass, toDoc } from "./lib.ts";

export type Deps = {
  // يستدعي consume_scan بصلاحيات المستخدم نفسه؛ يرجع رسالة خطأ أو null
  consumeScan: (auth: string, workspaceId: string) => Promise<{ error: string | null; status: number }>;
  // يرسل الطلب لـ Claude ويرجع النتيجة كنص JSON
  readDoc: (model: "fast" | "strong", media: { type: string; data: string }, prompt: string, schema: unknown) => Promise<string>;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MEDIA = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_B64 = 8_000_000;

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "الطريقة غير مدعومة" }, 405);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "سجّل دخولك أولاً" }, 401);

  let body: { workspace_id?: string; data?: string; media_type?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "طلب غير صحيح" }, 400);
  }
  const ws = String(body.workspace_id || "");
  const data = String(body.data || "");
  const type = String(body.media_type || "image/jpeg");
  if (!/^[0-9a-f-]{36}$/i.test(ws)) return json({ error: "مساحة غير صحيحة" }, 400);
  if (!MEDIA.includes(type)) return json({ error: "نوع الملف غير مدعوم" }, 400);
  if (!data || data.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) return json({ error: "الملف كبير جداً أو غير صالح" }, 413);

  const q = await deps.consumeScan(auth, ws);
  if (q.error) return json({ error: q.error }, q.status);

  const media = { type, data };
  let model = "fast";
  try {
    let raw = JSON.parse(await deps.readDoc("fast", media, PROMPT, SCHEMA)) as Raw;
    let doc = toDoc(raw);
    if (needsSecondPass(doc)) {
      try {
        const raw2 = JSON.parse(await deps.readDoc("strong", media, PROMPT, SCHEMA)) as Raw;
        const doc2 = toDoc(raw2);
        // نعتمد القراءة الثانية إذا ما كانت أسوأ
        if (doc2.review_reasons.length <= doc.review_reasons.length) {
          raw = raw2;
          doc = doc2;
          model = "strong";
        }
      } catch (_) {
        // نكتفي بالقراءة الأولى
      }
    }
    return json({ doc, model });
  } catch (e) {
    const err = e as { status?: number; message?: string };
    if (err.status === 429) return json({ error: "الضغط عالي الحين، جرّب بعد دقيقة" }, 429);
    if (err.message === "refusal") return json({ error: "ما قدرت أقرأ هذا المستند" }, 422);
    console.error("extract failed", err.status, err.message);
    return json({ error: "صار خطأ في القراءة، جرّب مرة ثانية" }, 502);
  }
}

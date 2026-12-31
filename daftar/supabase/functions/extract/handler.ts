// معالج الطلب: يتحقق من المستخدم والحد الشهري، ثم يقرأ المستند بـ Claude
import { PROMPT, SCHEMA, type Raw, needsSecondPass, toDoc } from "./lib.ts";

export type Deps = {
  // يستدعي consume_scan بصلاحيات المستخدم نفسه؛ يرجع رسالة خطأ أو null
  consumeScan: (auth: string, workspaceId: string, key: string | null) => Promise<{ error: string | null; status: number }>;
  // يرسل الطلب لـ Claude ويرجع النتيجة كنص JSON
  readDoc: (model: "fast" | "strong", media: { type: string; data: string }, prompt: string, schema: unknown) => Promise<string>;
  now?: () => number;
};

// قاطع الدائرة (Circuit breaker): لو خدمة القراءة فشلت عدة مرات ورا بعض، نوقف الطلبات عليها شوي
// بدل ما نكدّس طلبات فاشلة. الحالة تبقى داخل نسخة الدالة الشغالة.
export const breaker = { fails: 0, openUntil: 0 };
const BREAK_AFTER = 5, BREAK_MS = 30_000;

export function log(ev: Record<string, unknown>) {
  console.log(JSON.stringify({ fn: "extract", at: new Date().toISOString(), ...ev }));
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// بصمة الملف نفسه (بايتات base64 بعد فكها)، نفس بصمة التطبيق (img_hash) وواتساب، فنفس الملف = نفس المفتاح من أي طريق
async function sha256Hex(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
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

  const now = deps.now || Date.now;
  if (breaker.openUntil > now()) {
    log({ ev: "breaker_open" });
    return json({ error: "خدمة القراءة مشغولة الحين، بنعيد المحاولة تلقائياً بعد شوي" }, 503);
  }
  let body: { workspace_id?: string; data?: string; media_type?: string; key?: string; currency?: string };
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

  // 5.3.6 (مراجعة مستقلة): مفتاح عدم الخصم مرتين ينحسب في الخادم من بصمة الملف اللي وصل فعلاً (SHA-256)،
  //   مو من مفتاح يرسله العميل: مفتاح واحد مع صور مختلفة كان يخلي كل القراءات بعد الأولى مجانية.
  //   نفس الملف المحفوظ في الطابور يرجع بنفس البايتات، فإعادة المحاولة ما تنخصم مرتين
  // base64 تالف في أي مكان (مو بس أول 200 حرف) = طلب مرفوض قبل الخصم
  let key: string;
  try { key = "img|" + await sha256Hex(data); } catch { return json({ error: "الملف كبير جداً أو غير صالح" }, 413); }
  const t0 = now();
  const q = await deps.consumeScan(auth, ws, key);
  if (q.error) return json({ error: q.error }, q.status);

  const media = { type, data };
  let model = "fast";
  try {
    let raw = JSON.parse(await deps.readDoc("fast", media, PROMPT, SCHEMA)) as Raw;
    const fb = String(body.currency || "OMR");
    let doc = toDoc(raw, fb);
    if (needsSecondPass(doc)) {
      try {
        const raw2 = JSON.parse(await deps.readDoc("strong", media, PROMPT, SCHEMA)) as Raw;
        const doc2 = toDoc(raw2, fb);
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
    breaker.fails = 0;
    log({ ev: "ok", ws, model, kind: doc.kind, ms: now() - t0, review: doc.review_reasons.length });
    return json({ doc, model });
  } catch (e) {
    const err = e as { status?: number; message?: string };
    const upstream = !err.status || err.status === 429 || err.status >= 500;
    if (upstream && err.message !== "refusal") {
      breaker.fails++;
      if (breaker.fails >= BREAK_AFTER) { breaker.openUntil = now() + BREAK_MS; breaker.fails = 0; log({ ev: "breaker_trip" }); }
    }
    log({ ev: "fail", ws, status: err.status || 0, msg: String(err.message || "").slice(0, 200), ms: now() - t0 });
    if (err.status === 429) return json({ error: "الضغط عالي الحين، جرّب بعد دقيقة" }, 429);
    if (err.message === "refusal") return json({ error: "ما قدرت أقرأ هذا المستند" }, 422);
    return json({ error: "صار خطأ في القراءة، جرّب مرة ثانية" }, 502);
  }
}

// واتساب: المستخدم يرسل صورة الفاتورة لرقم Bills Center، وتنحفظ في مساحته.
// الربط: من التطبيق ياخذ رمز من 6 أرقام ويرسله للرقم.
import { PROMPT, SCHEMA, type Raw, needsSecondPass, toDoc } from "../extract/lib.ts";

export type Link = { user_id: string; workspace_id: string };
export type Deps = {
  verifyToken: string;
  checkSignature: (raw: string, sig: string | null) => Promise<boolean>;
  seen: (msgId: string) => Promise<boolean>;                    // true لو انعالجت قبل
  claim: (phone: string, code: string) => Promise<string | null>;
  link: (phone: string) => Promise<Link | null>;
  fetchMedia: (mediaId: string) => Promise<{ bytes: Uint8Array; type: string }>;
  dupByHash: (ws: string, hash: string) => Promise<string | null>;
  consume: (l: Link, key: string) => Promise<{ error: string | null }>;
  readDoc: (model: "fast" | "strong", media: { type: string; data: string }, prompt: string, schema: unknown) => Promise<string>;
  save: (l: Link, row: Record<string, unknown>, bytes: Uint8Array, type: string) => Promise<{ error: string | null }>;
  reply: (phone: string, text: string) => Promise<void>;
  background?: (p: Promise<unknown>) => void;
};

const log = (ev: Record<string, unknown>) => console.log(JSON.stringify({ fn: "whatsapp", at: new Date().toISOString(), ...ev }));
const WA_KIND: Record<string, string> = { invoice: "فاتورة", electricity: "فاتورة كهرباء", water: "فاتورة ماء", receipt: "سند", lease: "عقد إيجار", lease_cancel: "إلغاء عقد" };
const MEDIA = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

export async function sha256hex(b: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", b);
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
}
function b64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

type WaMsg = { id: string; from: string; type: string; text?: { body: string }; image?: { id: string; mime_type?: string; caption?: string }; document?: { id: string; mime_type?: string; caption?: string } };

export async function processMessage(m: WaMsg, d: Deps) {
  const phone = String(m.from || "").replace(/\D/g, "");
  if (!phone || await d.seen(m.id)) return;
  if (m.type === "text") {
    const code = (String(m.text?.body || "").replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).match(/\b(\d{6})\b/) || [])[1];
    if (code) {
      const ws = await d.claim(phone, code);
      return d.reply(phone, ws ? "تم ربط رقمك بـ Bills Center ✓\nالحين أرسل صورة أي فاتورة أو عقد أو سند، وبنحفظها لك." : "الرمز غير صحيح أو انتهى. خذ رمز جديد من التطبيق: المزيد ← واتساب.");
    }
    const l = await d.link(phone);
    return d.reply(phone, l ? "أرسل صورة الفاتورة أو ملف PDF، وبنقرأها ونحفظها في Bills Center.\nتقدر تكتب اسم الخدمة مع الصورة (مثل: صيانة) وتنحفظ تحتها." : "أهلاً 👋 عشان تستخدم Bills Center من واتساب، افتح التطبيق ← المزيد ← واتساب، وأرسل لي الرمز اللي يطلع لك.");
  }
  const media = m.image || m.document;
  if (!media) return d.reply(phone, "أرسل صورة أو ملف PDF فقط.");
  const l = await d.link(phone);
  if (!l) return d.reply(phone, "رقمك مو مربوط بعد. افتح التطبيق ← المزيد ← واتساب، وأرسل لي الرمز.");
  try {
    const f = await d.fetchMedia(media.id);
    const type = (f.type || media.mime_type || "").split(";")[0];
    if (!MEDIA.includes(type)) return d.reply(phone, "نوع الملف غير مدعوم. أرسل صورة JPG أو PNG أو ملف PDF.");
    if (f.bytes.length > 5_500_000) return d.reply(phone, "الملف كبير (الحد 5 ميجا).");
    const hash = await sha256hex(f.bytes);
    if (await d.dupByHash(l.workspace_id, hash)) return d.reply(phone, "⚠️ هذي نفس الصورة انرفعت قبل، ما حفظتها مرة ثانية.");
    const q = await d.consume(l, "img|" + hash);
    if (q.error) return d.reply(phone, "⚠️ " + q.error);
    const mm = { type, data: b64(f.bytes) };
    let doc = toDoc(JSON.parse(await d.readDoc("fast", mm, PROMPT, SCHEMA)) as Raw);
    if (needsSecondPass(doc)) {
      try {
        const doc2 = toDoc(JSON.parse(await d.readDoc("strong", mm, PROMPT, SCHEMA)) as Raw);
        if (doc2.review_reasons.length <= doc.review_reasons.length) doc = doc2;
      } catch (_) { /* نكتفي بالأولى */ }
    }
    const row: Record<string, unknown> = { ...doc, img_hash: hash, source: "ai", extracted: { via: "whatsapp" } };
    // النص المكتوب مع الصورة (مثل اسم الخدمة: «صيانة») ينحفظ كملاحظة، وقاعدة البيانات تصنّف المستند حسبه
    const caption = String(media.caption || "").trim().slice(0, 500);
    // 5.3.6 (مراجعة مستقلة): ما نمسح ملاحظة القراءة (مثل المتأخرات في فاتورة الخدمة)، نضيف النص بعدها
    if (caption) row.note = row.note ? String(row.note) + " · " + caption : caption;
    delete row.needs_review;
    const s = await d.save(l, row, f.bytes, type);
    if (s.error) return d.reply(phone, "⚠️ ما انحفظ: " + s.error);
    const amt = doc.kind === "receipt" ? doc.paid_amount : doc.amount;
    log({ ev: "saved", ws: l.workspace_id, kind: doc.kind });
    return d.reply(phone, `انحفظ ✓ ${WA_KIND[doc.kind] || "مستند"}${doc.description ? "\n" + doc.description : ""}${amt != null ? `\nالمبلغ: ${amt} ${doc.currency}` : ""}` +
      (doc.review_reasons.length ? `\nيحتاج مراجعة: ${doc.review_reasons.join("، ")}` : ""));
  } catch (e) {
    log({ ev: "fail", msg: String((e as Error).message || e).slice(0, 200) });
    return d.reply(phone, "صار خطأ في القراءة، جرّب ترسلها مرة ثانية بعد شوي.");
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && d.verifyToken && url.searchParams.get("hub.verify_token") === d.verifyToken) {
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const raw = await req.text();
  if (!(await d.checkSignature(raw, req.headers.get("x-hub-signature-256")))) return new Response("bad signature", { status: 401 });
  let body: { entry?: Array<{ changes?: Array<{ value?: { messages?: WaMsg[] } }> }> };
  try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const msgs = (body.entry || []).flatMap((e) => (e.changes || []).flatMap((c) => c.value?.messages || [])).slice(0, 20);
  const work = (async () => { for (const m of msgs) await processMessage(m, d).catch((e) => log({ ev: "fail", msg: String(e).slice(0, 200) })); })();
  // نرد على Meta بسرعة ونكمل الشغل بالخلفية
  if (d.background) d.background(work); else await work;
  return new Response("ok", { status: 200 });
}

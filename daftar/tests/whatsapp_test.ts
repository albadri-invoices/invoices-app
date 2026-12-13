import { assert, assertEquals } from "jsr:@std/assert@1.0.8";
import { type Deps, handle } from "../supabase/functions/whatsapp/handler.ts";

const empty = Object.fromEntries(["invoice_no","date","vendor","description","amount","vat_amount","vat_no","warranty_months","currency","account_no","consumer_no","bill_month","current_month_dues","total_payable","bill_no","service","paid_amount","period","contract_no","landlord","tenant","property","start_date","end_date","monthly_rent","cancel_date"].map(k => [k, ""]));
const L = { user_id: "u", workspace_id: "w" };

function mk(over: Partial<Deps> = {}) {
  const replies: string[] = []; const saved: Record<string, unknown>[] = []; const seenIds = new Set<string>();
  const d: Deps = {
    verifyToken: "vt",
    checkSignature: async (_r, s) => s === "ok",
    seen: async (id) => { if (seenIds.has(id)) return true; seenIds.add(id); return false; },
    claim: async (_p, c) => c === "123456" ? "w" : null,
    link: async (p) => p === "96890000000" ? L : null,
    fetchMedia: async () => ({ bytes: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    dupByHash: async () => null,
    consume: async () => ({ error: null }),
    readDoc: async () => JSON.stringify({ confidence: 0.95, issues: [], not_invoice: false, ...empty, doc_type: "invoice", invoice_no: "7", date: "2026-03-01", vendor: "لولو", description: "لولو مشتريات", amount: "12.500", currency: "OMR" }),
    save: async (_l, row) => { saved.push(row); return { error: null }; },
    reply: async (_p, t) => { replies.push(t); },
    ...over,
  };
  return { d, replies, saved };
}
const post = (msgs: unknown[], sig = "ok") => new Request("http://x", { method: "POST", headers: { "x-hub-signature-256": sig }, body: JSON.stringify({ entry: [{ changes: [{ value: { messages: msgs } }] }] }) });

Deno.test("تحقق Meta من الرابط", async () => {
  const { d } = mk();
  assertEquals(await (await handle(new Request("http://x/?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42"), d)).text(), "42");
  assertEquals((await handle(new Request("http://x/?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42"), d)).status, 403);
});

Deno.test("توقيع غير صحيح مرفوض", async () => {
  const { d, replies } = mk();
  assertEquals((await handle(post([{ id: "1", from: "96890000000", type: "text", text: { body: "hi" } }], "bad"), d)).status, 401);
  assertEquals(replies.length, 0);
});

Deno.test("الربط بالرمز (أرقام عربية)", async () => {
  const { d, replies } = mk();
  await handle(post([{ id: "1", from: "96891111111", type: "text", text: { body: "ربط ١٢٣٤٥٦" } }]), d);
  assert(replies[0].includes("تم ربط"));
});

Deno.test("صورة من رقم مربوط تنحفظ، والرسالة المكررة تنتجاهل", async () => {
  const { d, replies, saved } = mk();
  const m = { id: "m1", from: "96890000000", type: "image", image: { id: "media1" } };
  await handle(post([m]), d);
  await handle(post([m]), d);
  assertEquals(saved.length, 1);
  assertEquals(saved[0].amount, 12.5);
  assert(String(saved[0].img_hash).length === 64);
  assertEquals(replies.length, 1);
  assert(replies[0].includes("انحفظ") && replies[0].includes("12.5"));
});

Deno.test("رقم غير مربوط وصورة مكررة وحد القراءات", async () => {
  let r = mk();
  await handle(post([{ id: "a", from: "96899999999", type: "image", image: { id: "x" } }]), r.d);
  assert(r.replies[0].includes("مو مربوط"));
  r = mk({ dupByHash: async () => "doc1" });
  await handle(post([{ id: "b", from: "96890000000", type: "image", image: { id: "x" } }]), r.d);
  assert(r.replies[0].includes("انرفعت قبل") && r.saved.length === 0);
  r = mk({ consume: async () => ({ error: "خلصت قراءات هذا الشهر" }) });
  await handle(post([{ id: "c", from: "96890000000", type: "image", image: { id: "x" } }]), r.d);
  assert(r.replies[0].includes("خلصت") && r.saved.length === 0);
});

Deno.test("النص مع الصورة ينحفظ ملاحظة عشان يتصنف للخدمة", async () => {
  const { d, saved } = mk();
  await handle(post([{ id: "cap1", from: "96890000000", type: "image", image: { id: "media9", caption: "  صيانة المكيف " } }]), d);
  assertEquals(saved.length, 1);
  assertEquals(saved[0].note, "صيانة المكيف");
});

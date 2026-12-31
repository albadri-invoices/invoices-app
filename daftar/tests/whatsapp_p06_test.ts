// 5.3.6 (مراجعة مستقلة): النص المكتوب مع الصورة ما يمسح ملاحظة المتأخرات اللي طلعت من قراءة فاتورة الخدمة (بيئة وهمية، ولا رسالة حقيقية)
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


Deno.test("فاتورة كهرباء فيها متأخرات + نص مع الصورة: الملاحظة فيها الاثنين", async () => {
  const { d, saved } = mk({ readDoc: async () => JSON.stringify({ confidence: 0.95, issues: [], not_invoice: false, ...empty, doc_type: "electricity", account_no: "EL-1", bill_month: "2026-03", current_month_dues: "20.000", total_payable: "35.000", vendor: "نماء", currency: "OMR", date: "2026-03-05" }) });
  await handle(post([{ id: "cap-el", from: "96890000000", type: "image", image: { id: "m-el", caption: "بيت الخوض" } }]), d);
  await new Promise((r) => setTimeout(r, 50));
  assertEquals(saved.length, 1);
  const note = String(saved[0].note || "");
  assert(note.includes("متأخرات"), "ملاحظة المتأخرات انمسحت: " + note);
  assert(note.includes("بيت الخوض"), "النص المكتوب ما انحفظ: " + note);
});

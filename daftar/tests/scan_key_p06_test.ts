// 5.3.6 (مراجعة مستقلة R6): مفتاح عدم الخصم مرتين لازم يكون من بصمة الملف اللي وصل، مو من مفتاح العميل
import { assertEquals, assertNotEquals } from "jsr:@std/assert@1.0.8";
import { handle, type Deps } from "../supabase/functions/extract/handler.ts";

const WS = "11111111-1111-1111-1111-111111111111";
const req = (b: unknown) => new Request("http://x/", { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(b) });
const doc = JSON.stringify({ doc_type: "invoice", invoice_no: "1", date: "2026-01-01", vendor: "x", amount: "1", currency: "OMR", confidence: "high" });
async function keysFor(calls: { data: string; key?: string }[]) {
  const got: (string | null)[] = [];
  const d: Deps = { consumeScan: async (_a, _w, k) => { got.push(k); return { error: null, status: 200 }; }, readDoc: async () => doc };
  for (const c of calls) await handle(req({ workspace_id: WS, media_type: "image/jpeg", ...c }), d);
  return got;
}
Deno.test("نفس مفتاح العميل مع صورتين مختلفتين: مفتاحين مختلفين (كل قراءة تنحسب)", async () => {
  const k = "img|" + "0".repeat(64);
  const [a, b] = await keysFor([{ data: "QUJD", key: k }, { data: "REVG", key: k }]);
  assertNotEquals(a, b);
  assertNotEquals(a, k);
});
Deno.test("نفس الصورة مرتين (إعادة محاولة): نفس المفتاح، حتى لو مفتاح العميل مختلف أو ناقص", async () => {
  const [a, b, c] = await keysFor([{ data: "QUJD", key: "img|" + "a".repeat(64) }, { data: "QUJD", key: "img|" + "b".repeat(64) }, { data: "QUJD" }]);
  assertEquals(a, b);
  assertEquals(a, c);
});
Deno.test("المفتاح بصيغة img|<64 hex> وهو SHA-256 لبايتات الملف اللي وصل (نفس img_hash في التطبيق)", async () => {
  const [a] = await keysFor([{ data: "QUJD" }]);
  // sha256 لبايتات الملف: base64 "QUJD" = "ABC"
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("ABC"))), (x) => x.toString(16).padStart(2, "0")).join("");
  assertEquals(a, "img|" + h);
});
Deno.test("base64 تالف بعد أول 200 حرف: 413 بدون خصم قراءة", async () => {
  const got = await keysFor([{ data: "QUJD".repeat(60) + "!!!!" }]);
  assertEquals(got.length, 0);
});

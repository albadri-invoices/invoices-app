import { assert, assertEquals } from "jsr:@std/assert@1.0.8";
import { handle } from "../supabase/functions/ask/handler.ts";
import { norm, type Row, runQuery } from "../supabase/functions/ask/lib.ts";

const WS = "11111111-1111-1111-1111-111111111111";
const R = (o: Partial<Row>): Row => ({ id: crypto.randomUUID(), kind: "invoice", direction: "out", date: "2025-03-01", party: null, description: null, amount: 10, currency: "OMR",
  unit: null, property: null, tenant: null, contract_no: null, account_no: null, warranty_until: null, vat_amount: null, ...o });
const rows = [
  R({ kind: "electricity", date: "2025-01-01", amount: 20.5, unit: "شقة 1", property: "عمارة الخوض" }),
  R({ kind: "electricity", date: "2025-02-01", amount: 30.25, unit: "شقة 2", property: "عمارة الخوض" }),
  R({ kind: "electricity", date: "2024-02-01", amount: 99, unit: "شقة 2", property: "عمارة الخوض" }),
  R({ kind: "invoice", date: "2025-05-10", amount: 45, party: "مؤسسة الصيانة", description: "صيانة مكيفات", property: "عمارة الخوض", vat_amount: 2.25 }),
  R({ kind: "receipt", direction: "in", date: "2025-02-03", amount: 180, tenant: "أحمد", unit: "شقة 1", property: "عمارة الخوض" }),
  R({ kind: "invoice", date: "2025-06-01", amount: 12, currency: "SAR", party: "بنده", vat_amount: 1.5 }),
];

Deno.test("تطبيع النص العربي", () => {
  assertEquals(norm("مؤسسة  الصيانه"), norm("مؤسسة الصيانة"));
  assertEquals(norm("أحمد ١٢"), "احمد 12");
});

Deno.test("المجموع دقيق حسب النوع والفترة", () => {
  const r = runQuery(rows, { kinds: ["electricity"], date_from: "2025-01-01", date_to: "2025-12-31" });
  assertEquals(r.count, 2);
  assertEquals(r.totals, { OMR: 50.75 });
});

Deno.test("تجميع حسب الوحدة والبحث بدون همزات", () => {
  const r = runQuery(rows, { direction: "out", property: "عماره الخوض", group_by: "unit" });
  assertEquals(r.totals.OMR, 194.75);
  assert(r.groups!.some((g) => g.key === "شقة 2" && g.totals.OMR === 129.25));
  const s = runQuery(rows, { text: "الصيانه" });
  assertEquals(s.count, 1);
  assertEquals(s.vat_total, { OMR: 2.25 });
});

Deno.test("العملات ما تنجمع مع بعض", () => {
  const r = runQuery(rows, { kinds: ["invoice"] });
  assertEquals(r.totals, { OMR: 45, SAR: 12 });
});

Deno.test("حلقة الأداة: Claude يطلب بحث ثم يجاوب", async () => {
  let n = 0; const seen: unknown[] = [];
  const res = await handle(new Request("http://x", { method: "POST", headers: { Authorization: "Bearer x" }, body: JSON.stringify({ workspace_id: WS, question: "كم دفعت كهرباء 2025؟" }) }), {
    consumeAsk: async () => ({ error: null, status: 200 }),
    loadData: async () => ({ name: "عمارة", rows, units: ["شقة 1"] }),
    callClaude: async (r) => {
      n++;
      if (n === 1) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "query_documents", input: { kinds: ["electricity"], date_from: "2025-01-01", date_to: "2025-12-31" } }] };
      seen.push(r.messages[r.messages.length - 1].content);
      return { stop_reason: "end_turn", content: [{ type: "text", text: "دفعت 50.750 ر.ع" }] };
    },
  });
  const j = await res.json();
  assertEquals(res.status, 200);
  assertEquals(j.answer, "دفعت 50.750 ر.ع");
  assertEquals(j.refs.length, 2);
  assert(JSON.stringify(seen).includes("50.75"));
});

Deno.test("الحد الشهري وتحديد الطلبات يوقف قبل Claude", async () => {
  let called = false;
  const res = await handle(new Request("http://x", { method: "POST", headers: { Authorization: "Bearer x" }, body: JSON.stringify({ workspace_id: WS, question: "كم؟؟" }) }), {
    consumeAsk: async () => ({ error: "طلبات كثيرة", status: 429 }),
    loadData: async () => { called = true; return { name: "", rows: [], units: [] }; },
    callClaude: async () => { called = true; return { stop_reason: "end_turn", content: [] }; },
  });
  assertEquals(res.status, 429);
  assert(!called);
});

Deno.test("الضريبة لكل عملة لحالها، والمرتجع بالسالب", () => {
  const r = runQuery(rows.concat([R({ kind: "invoice", date: "2025-05-11", amount: -21, vat_amount: -1, party: "مؤسسة الصيانة" })]), { kinds: ["invoice"] });
  assertEquals(r.totals, { OMR: 24, SAR: 12 });
  assertEquals(r.vat_total, { OMR: 1.25, SAR: 1.5 });
});

Deno.test("5.3.3: الترتيب بالمبلغ داخل كل عملة، والتجميع ما يجمع عملات مختلفة", () => {
  const rows = [
    R({ id: "o1", party: "أ", amount: 10, currency: "OMR" }), R({ id: "o2", party: "ب", amount: 30, currency: "OMR" }),
    R({ id: "u1", party: "ج", amount: 500, currency: "USD" }), R({ id: "o3", party: "ج", amount: 5, currency: "OMR" }),
  ];
  const out = runQuery(rows, { sort: "amount_desc", group_by: "party" });
  // العملة الرئيسية (الأكثر مستندات) OMR: ترتيبها 30، 10، 5، وبعدين الدولار
  assertEquals(out.rows.map((r) => r.id), ["o2", "o1", "o3", "u1"]);
  // «ج» عنده 500 دولار + 5 ريال: ما يتقدم على «ب» (30 ريال) بسبب جمع عملات مختلفة
  assertEquals(out.groups!.map((g) => g.key), ["ب", "أ", "ج"]);
  assertEquals(out.groups!.find((g) => g.key === "ج")!.totals, { OMR: 5, USD: 500 });
});

Deno.test("5.3.3: الاستعلام الناقص ينقال إنه ناقص (عملة غير مؤكدة، بدون مبلغ، بيانات مقطوعة)", () => {
  const rows = [R({ id: "a", amount: 10 }), R({ id: "b", amount: 99, unconfirmed: true }), R({ id: "c", amount: null })];
  const out = runQuery(rows, {});
  assertEquals(out.totals, { OMR: 10 });
  assertEquals(out.complete, false);
  assertEquals(out.notes!.some((n) => n.startsWith("unconfirmed_currency: 1")), true);
  assertEquals(out.notes!.some((n) => n.startsWith("no_amount: 1")), true);
  assertEquals(out.rows.find((r) => r.id === "b")!.amount, null);
  const full = runQuery([R({ id: "a", amount: 10 })], {});
  assertEquals(full.complete, true);
  const cut = runQuery([R({ id: "a", amount: 10 })], {}, { truncated: true, loaded: 20000 });
  assertEquals(cut.complete, false);
  assertEquals(cut.notes![0].startsWith("workspace_truncated"), true);
});

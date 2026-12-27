// اختبارات انحدار P0.4 لـ«اسأل دفترك»: اكتمال المجموع غير اكتمال القائمة، الترقيم الثابت، الفاتورة وسند دفعها، والإفصاح من الخادم نفسه
import { assert, assertEquals } from "jsr:@std/assert@1.0.8";
import * as lib from "../supabase/functions/ask/lib.ts";
import { handle } from "../supabase/functions/ask/handler.ts";
import type { Row } from "../supabase/functions/ask/lib.ts";

const WS = "11111111-1111-1111-1111-111111111111";
const R = (o: Partial<Row>): Row => ({ id: crypto.randomUUID(), kind: "invoice", direction: "out", date: "2025-03-01", party: null, description: null, amount: 10, currency: "OMR",
  unit: null, property: null, tenant: null, contract_no: null, account_no: null, warranty_until: null, vat_amount: null, ...o });
// deno-lint-ignore no-explicit-any
const run = (rows: Row[], q: any, info: any = {}) => lib.runQuery(rows, q, info) as any;

Deno.test("P0.4: 61 مورد: المجموع كامل لكن التجميع ناقص (60 من 61) وينقال صراحة", () => {
  const rows = Array.from({ length: 61 }, (_, i) => R({ party: "مورد " + i, amount: i + 1 }));
  const out = run(rows, { group_by: "party" });
  assertEquals(out.totals, { OMR: 1891 });
  assertEquals(out.totals_complete, true, "المجموع يشمل كل الـ61");
  assertEquals(out.groups_complete, false, "التجميع يعرض 60 بس");
  assertEquals(out.groups.length, 60);
  assertEquals(out.groups_total, 61);
  assertEquals(out.complete, false, "النتيجة كقائمة مو كاملة");
});

Deno.test("P0.4: 26 سطر: المجموع كامل، والقائمة 25 من 26", () => {
  const rows = Array.from({ length: 26 }, (_, i) => R({ amount: 1, date: "2025-01-" + String(i + 1).padStart(2, "0") }));
  const out = run(rows, {});
  assertEquals(out.totals, { OMR: 26 });
  assertEquals(out.totals_complete, true);
  assertEquals(out.rows_complete, false);
  assertEquals(out.rows.length, 25);
  assertEquals(out.rows_shown, 25);
  assertEquals(out.count, 26);
  assertEquals(out.limits, { rows: 25, groups: 60, workspace_docs: 20000 });
});

Deno.test("P0.4: مجموع ناقص (حد 20000) غير قائمة ناقصة", () => {
  const out = run([R({ amount: 5 })], {}, { truncated: true, loaded: 20000 });
  assertEquals(out.totals_complete, false);
  assertEquals(out.rows_complete, true);
  assertEquals(out.complete, false);
});

Deno.test("P0.4: العملات منفصلة في المجموع والتجميع", () => {
  const out = run([R({ amount: 100, party: "أ" }), R({ amount: 20, currency: "USD", party: "أ" })], { group_by: "party" });
  assertEquals(out.totals, { OMR: 100, USD: 20 });
  assertEquals(out.groups[0].totals, { OMR: 100, USD: 20 });
});

Deno.test("P0.4: فاتورة 105 + سند دفعها 40 والاتجاه متغير يدوياً لـ«مصروف»: المصروف 105 مو 145", () => {
  const inv = R({ id: "inv", amount: 105, role: "invoice" } as Partial<Row>);
  const pay = R({ id: "pay", kind: "receipt", direction: "out", amount: 40, role: "payment", linked_kind: "invoice" } as Partial<Row>);
  const acc = run([inv, pay], { direction: "out" });
  assertEquals(acc.totals, { OMR: 105 }, "الأساس المحاسبي: سند دفع فاتورة موجودة ما ينجمع مرة ثانية");
  assertEquals(acc.basis, "accounting");
  assertEquals(acc.payments_excluded, 1);
  const cash = run([inv, pay], { direction: "out", basis: "cash" });
  assertEquals(cash.totals, { OMR: 40 }, "التدفق النقدي: الدفعات فقط");
  assertEquals(cash.basis, "cash");
  // الصفوف تميز الفاتورة عن سند الدفع
  assertEquals(acc.rows.map((x: { id: string; role: string }) => x.id + ":" + x.role).sort(), ["inv:invoice", "pay:payment"]);
});

Deno.test("P0.4: الإشعار الدائن ينقص، والسند المستقل (إيجار) ينحسب دخل", () => {
  const out = run([R({ amount: 100, role: "invoice" } as Partial<Row>), R({ amount: -30, role: "credit_note" } as Partial<Row>),
    R({ kind: "receipt", direction: "in", amount: 180, role: "receipt" } as Partial<Row>)], { direction: "any" });
  assertEquals(out.by_direction, { out: { OMR: 70 }, in: { OMR: 180 } });
});

// ترقيم ثابت: نفس الوقت لأكثر من مستند على حدود الصفحة
const fakeDb = (docs: Array<{ id: string; created_at: string }>) => {
  const sorted = docs.slice().sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  return (after: { created_at: string; id: string } | null, size: number) => Promise.resolve(sorted.filter((d) => !after || d.created_at < after.created_at ||
    (d.created_at === after.created_at && d.id < after.id)).slice(0, size));
};
Deno.test("P0.4: الترقيم بالوقت ثم المعرّف: أوقات متساوية على حدود الصفحة ما تتكرر ولا تضيع", async () => {
  const docs = Array.from({ length: 2503 }, (_, i) => ({ id: String(i).padStart(6, "0") + "-x", created_at: i < 1200 ? "2026-01-02T08:00:00+00:00" : "2026-01-0" + (1 + (i % 2)) + "T07:00:00+00:00" }));
  const r = await lib.pageAll(fakeDb(docs), { size: 1000, max: 20000 });
  assertEquals(r.rows.length, 2503);
  assertEquals(new Set(r.rows.map((x) => x.id)).size, 2503);
  assertEquals(r.truncated, false);
  // بالضبط 2000 مع حد 2000: مو ناقص
  const exact = await lib.pageAll(fakeDb(docs.slice(0, 2000)), { size: 1000, max: 2000 });
  assertEquals([exact.rows.length, exact.truncated], [2000, false]);
  const over = await lib.pageAll(fakeDb(docs), { size: 1000, max: 2000 });
  assertEquals([over.rows.length, over.truncated], [2000, true]);
});
Deno.test("P0.4: شرط الصفحة التالية لـPostgREST (بين علامات تنصيص عشان + و: في الوقت)", () => {
  assertEquals(lib.keysetFilter({ created_at: "2026-01-02T08:00:00.5+00:00", id: "abc" }),
    'created_at.lt."2026-01-02T08:00:00.5+00:00",and(created_at.eq."2026-01-02T08:00:00.5+00:00",id.lt."abc")');
});

// الإفصاح من الخادم نفسه (ما نعتمد على تعليمات النموذج بس)
Deno.test("P0.4: المعالج يضيف ملاحظة النقص للجواب حتى لو النموذج ما ذكرها", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => R({ amount: 1, party: "م" + (i % 3) }));
  rows.push(R({ amount: 7, unconfirmed: true }));
  let turn = 0;
  const res = await handle(new Request("http://x", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ workspace_id: WS, question: "كم المصاريف؟" }) }), {
    consumeAsk: () => Promise.resolve({ error: null, status: 200 }),
    loadData: () => Promise.resolve({ name: "w", rows, units: [], info: { truncated: true, loaded: 20000 } }),
    callClaude: () => Promise.resolve(turn++ === 0
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "query_documents", input: {} }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "المصاريف 30 ر.ع" }] }),
  });
  const j = await res.json();
  assertEquals(j.complete, false);
  assert(/20000/.test(j.answer), "يذكر حد 20000: " + j.answer);
  assert(/عملته غير مؤكدة/.test(j.answer), "يذكر العملة غير المؤكدة: " + j.answer);
  assert(/25 من 31/.test(j.answer), "يذكر إن القائمة 25 من 31: " + j.answer);
  assert(j.answer.startsWith("المصاريف 30 ر.ع"), "جواب النموذج يبقى أول شي");
});

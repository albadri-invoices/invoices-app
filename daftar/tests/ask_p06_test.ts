// 5.3.6 (مراجعة مستقلة R8): المساعد يطابق قاعدة التطبيق: ما يخلط الدخل والمصاريف، ما يجمع «none»، والسالب يبقى سالب
import { assertEquals } from "jsr:@std/assert@1.0.8";
import { runQuery, type Row } from "../supabase/functions/ask/lib.ts";
const R = (o: Partial<Row>): Row => ({ id: crypto.randomUUID(), kind: "invoice", direction: "out", date: "2025-03-01", party: null, description: null, amount: 10, currency: "OMR",
  unit: null, property: null, tenant: null, contract_no: null, account_no: null, warranty_until: null, unconfirmed: false, ...o } as Row);
Deno.test("بدون فلتر اتجاه: دخل 180 ومصروف 70 ما ينجمعون في رقم واحد", () => {
  const out = runQuery([R({ amount: 70 }), R({ kind: "receipt", direction: "in", amount: 180, role: "receipt" } as Partial<Row>)], { direction: "any" });
  assertEquals(out.totals, {});
  assertEquals(out.by_direction, { out: { OMR: 70 }, in: { OMR: 180 } });
  assertEquals(out.notes.some((n: string) => n.startsWith("mixed_directions")), true);
});
Deno.test("مستند معلوماتي (none) ما يدخل المجموع", () => {
  const out = runQuery([R({ amount: 70 }), R({ kind: "warranty", direction: "none", amount: 500 })], {});
  assertEquals(out.totals, { OMR: 70 });
});
Deno.test("فلتر مصروف: المجموع للمصاريف بس، والمجموعات ما تخلط", () => {
  const out = runQuery([R({ amount: 70, party: "أ" }), R({ kind: "receipt", direction: "in", amount: 180, party: "أ", role: "receipt" } as Partial<Row>)], { direction: "out", group_by: "party" });
  assertEquals(out.totals, { OMR: 70 });
  assertEquals(out.groups && out.groups[0].totals, { OMR: 70 });
});
import { handle } from "../supabase/functions/ask/handler.ts";
const WS = "11111111-1111-1111-1111-111111111111";
for (const history of ["نص", [null], [1, 2], { q: "x" }]) {
  Deno.test(`سجل محادثة بشكل غلط (${JSON.stringify(history)}): 400 بدون خصم سؤال`, async () => {
    let charged = 0;
    const res = await handle(new Request("http://x", { method: "POST", headers: { Authorization: "Bearer x" }, body: JSON.stringify({ workspace_id: WS, question: "كم صرفت؟", history }) }), {
      consumeAsk: async () => { charged++; return { error: null, status: 200 }; },
      loadData: async () => ({ name: "x", rows: [], units: [] }),
      callClaude: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "x" }] }),
    } as any);
    assertEquals(res.status, 400);
    assertEquals(charged, 0);
  });
}

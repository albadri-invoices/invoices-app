// 5.3.6 (مراجعة مستقلة R9): رمز عملة يحتمل أكثر من عملة ما ينحفظ «مؤكد»
import { assertEquals } from "jsr:@std/assert@1.0.8";
import { toDoc } from "../supabase/functions/extract/lib.ts";
const base = { doc_type: "invoice", invoice_no: "1", date: "2026-01-01", vendor: "x", amount: "10", confidence: "high" } as any;
for (const sym of ["$", "Rs", "R", "درهم"]) {
  Deno.test(`الرمز «${sym}» يحتمل أكثر من عملة: غير مؤكد ومعه سبب مراجعة`, () => {
    const d = toDoc({ ...base, currency: sym }, "OMR");
    assertEquals(d.currency_confirmed, false);
    assertEquals(d.review_reasons.some((r: string) => r.includes("يحتمل أكثر من عملة")), true);
  });
}
for (const [sym, code] of [["USD", "USD"], ["US$", "USD"], ["ر.ع", "OMR"], ["€", "EUR"], ["CAD", "CAD"]]) {
  Deno.test(`الرمز «${sym}» واضح: ${code} مؤكد`, () => {
    const d = toDoc({ ...base, currency: sym }, "OMR");
    assertEquals(d.currency, code);
    assertEquals(d.currency_confirmed !== false, true);
  });
}
import { num } from "../supabase/functions/extract/lib.ts";
// 5.3.6 (مراجعة مستقلة): أشكال كتابة الأرقام في الفواتير
for (const [txt, want] of [["1.234,50", 1234.5], ["1,234.50", 1234.5], ["1,234", 1234], ["12,50", 12.5], ["1.234.567", 1234567], ["١٢٣٫٤٥٠", 123.45], ["7.250", 7.25], ["OMR 1 234.500", 1234.5], ["-30.000", -30]] as const) {
  Deno.test(`الرقم «${txt}» = ${want}`, () => assertEquals(num(txt), want));
}

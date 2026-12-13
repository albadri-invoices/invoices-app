import { assert, assertEquals } from "jsr:@std/assert@1.0.8";
import { breaker, handle, type Deps } from "../supabase/functions/extract/handler.ts";
import { cleanMonth, num, parseZatcaQr, toDoc } from "../supabase/functions/extract/lib.ts";

const WS = "11111111-1111-1111-1111-111111111111";
const base = { confidence: 0.95, issues: [], not_invoice: false };
const empty = Object.fromEntries(["invoice_no","date","vendor","description","amount","vat_amount","vat_no","warranty_months","currency","account_no","consumer_no","bill_month","current_month_dues","total_payable","bill_no","service","paid_amount","period","contract_no","landlord","tenant","property","start_date","end_date","monthly_rent","cancel_date"].map(k => [k, ""]));

function req(body: unknown, auth = "Bearer x") {
  return new Request("http://x/extract", { method: "POST", headers: { Authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body) });
}
function deps(answers: Record<string, unknown>, quota: { error: string | null; status: number } = { error: null, status: 200 }) {
  const calls: string[] = [];
  const d: Deps = {
    consumeScan: async () => quota,
    readDoc: async (m) => { calls.push(m); const a = answers[m]; if (a instanceof Error) throw a; return JSON.stringify(a); },
  };
  return { d, calls };
}

Deno.test("الأرقام العربية والكسور", () => {
  assertEquals(num("١٢٫٥٠٠"), 12.5);
  assertEquals(num("1,234.5678"), 1234.568);
  assertEquals(num("12.345", 2), 12.35);
  assertEquals(cleanMonth("042019"), "2019-04-01");
  assertEquals(cleanMonth("2019-4"), "2019-04-01");
});

Deno.test("فاتورة كهرباء: مستحقات الشهر فقط مع ملاحظة المتأخرات", () => {
  const d = toDoc({ ...base, ...empty, doc_type: "electricity", invoice_no: "B1", account_no: "123", bill_month: "2025-11", current_month_dues: "20.500", total_payable: "35.500", currency: "OMR" } as never);
  assertEquals(d.amount, 20.5);
  assertEquals(d.bill_month, "2025-11-01");
  assert(d.note!.includes("35.500") && d.note!.includes("15.000"));
  assertEquals(d.review_reasons, []);
});

Deno.test("فاتورة بضمان سنتين", () => {
  const d = toDoc({ ...base, ...empty, doc_type: "invoice", invoice_no: "9", date: "2026-02-10", vendor: "شرف DG", amount: "199.000", warranty_months: "24", currency: "OMR" } as never);
  assertEquals(d.warranty_until, "2028-02-10");
  assertEquals(d.party, "شرف DG");
});

Deno.test("سند قبض إيجار", () => {
  const d = toDoc({ ...base, ...empty, doc_type: "receipt", service: "rent", tenant: "سالم", paid_amount: "200", date: "2026-01-03", period: "2026-01" } as never);
  assertEquals(d.service, "rent");
  assertEquals(d.paid_amount, 200);
  assertEquals(d.bill_month, "2026-01-01");
});

Deno.test("ريال سعودي بخانتين", () => {
  const d = toDoc({ ...base, ...empty, doc_type: "invoice", invoice_no: "1", date: "2026-01-01", amount: "115.005", currency: "SAR" } as never);
  assertEquals(d.currency, "SAR");
  assertEquals(d.amount, 115.01);
});

Deno.test("رمز QR للفاتورة السعودية", () => {
  const enc = new TextEncoder();
  const tlv = (t: number, v: string) => { const b = enc.encode(v); return [t, b.length, ...b]; };
  const bytes = [...tlv(1, "مؤسسة التموين"), ...tlv(2, "300000000000003"), ...tlv(3, "2026-05-01T10:00:00Z"), ...tlv(4, "115.00"), ...tlv(5, "15.00")];
  const d = parseZatcaQr(btoa(String.fromCharCode(...bytes)))!;
  assertEquals(d.party, "مؤسسة التموين");
  assertEquals(d.amount, 115);
  assertEquals(d.vat_amount, 15);
  assertEquals(d.doc_date, "2026-05-01");
  assertEquals(parseZatcaQr("hello world"), null);
});

Deno.test("قراءة واضحة: نموذج واحد فقط", async () => {
  const { d, calls } = deps({ fast: { ...base, ...empty, doc_type: "invoice", invoice_no: "5", date: "2026-01-01", amount: "3.000", currency: "OMR" } });
  const r = await handle(req({ workspace_id: WS, data: "aGVsbG8=", media_type: "image/jpeg" }), d);
  assertEquals(r.status, 200);
  assertEquals((await r.json()).doc.amount, 3);
  assertEquals(calls, ["fast"]);
});

Deno.test("قراءة ناقصة: يعيدها بالنموذج الأقوى", async () => {
  const { d, calls } = deps({
    fast: { ...base, ...empty, doc_type: "invoice", amount: "3.000", confidence: 0.4 },
    strong: { ...base, ...empty, doc_type: "invoice", invoice_no: "5", date: "2026-01-01", amount: "3.000" },
  });
  const j = await (await handle(req({ workspace_id: WS, data: "aGVsbG8=", media_type: "image/jpeg" }), d)).json();
  assertEquals(calls, ["fast", "strong"]);
  assertEquals(j.model, "strong");
  assertEquals(j.doc.review_reasons, []);
});

Deno.test("الحد الشهري يوقف القراءة قبل Claude", async () => {
  const { d, calls } = deps({}, { error: "خلصت قراءات هذا الشهر", status: 402 });
  const r = await handle(req({ workspace_id: WS, data: "aGVsbG8=" }), d);
  assertEquals(r.status, 402);
  assertEquals(calls, []);
});

Deno.test("طلبات غير صحيحة", async () => {
  const { d } = deps({});
  assertEquals((await handle(req({ workspace_id: WS, data: "aGVsbG8=" }, ""), d)).status, 401);
  assertEquals((await handle(req({ workspace_id: "x", data: "aGVsbG8=" }), d)).status, 400);
  assertEquals((await handle(req({ workspace_id: WS, data: "aGVsbG8=", media_type: "text/html" }), d)).status, 400);
  assertEquals((await handle(new Request("http://x", { method: "OPTIONS" }), d)).status, 200);
});

Deno.test("ضغط على Claude", async () => {
  const e = Object.assign(new Error("rate"), { status: 429 });
  const { d } = deps({ fast: e });
  assertEquals((await handle(req({ workspace_id: WS, data: "aGVsbG8=" }), d)).status, 429);
});

Deno.test("مفتاح الملف يوصل لعداد القراءات (عدم الخصم مرتين)", async () => {
  let got: string | null = "none";
  const d: Deps = { consumeScan: async (_a, _w, k) => { got = k; return { error: null, status: 200 }; }, readDoc: async () => JSON.stringify({ ...base, ...empty, doc_type: "invoice", invoice_no: "1", date: "2026-01-01", vendor: "x", amount: "1", currency: "OMR" }) };
  const h = "a".repeat(64);
  await handle(req({ workspace_id: WS, data: "QUJD", media_type: "image/jpeg", key: "img|" + h }), d);
  assertEquals(got, "img|" + h);
  await handle(req({ workspace_id: WS, data: "QUJD", media_type: "image/jpeg", key: "bad" }), d);
  assertEquals(got, null);
});

Deno.test("قاطع الدائرة: بعد 5 أخطاء ورا بعض يوقف 30 ثانية", async () => {
  breaker.fails = 0; breaker.openUntil = 0;
  let t = 1000, calls = 0;
  const d: Deps = { now: () => t, consumeScan: async () => ({ error: null, status: 200 }), readDoc: async () => { calls++; throw Object.assign(new Error("x"), { status: 529 }); } };
  for (let i = 0; i < 5; i++) assertEquals((await handle(req({ workspace_id: WS, data: "QUJD", media_type: "image/jpeg" }), d)).status, 502);
  const n = calls;
  const r = await handle(req({ workspace_id: WS, data: "QUJD", media_type: "image/jpeg" }), d);
  assertEquals(r.status, 503);
  assertEquals(calls, n);
  t += 31_000;
  assertEquals((await handle(req({ workspace_id: WS, data: "QUJD", media_type: "image/jpeg" }), d)).status, 502);
  breaker.fails = 0; breaker.openUntil = 0;
});

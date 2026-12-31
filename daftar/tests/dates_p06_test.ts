// P0.6-08 (5.3.6): تاريخ التقرير الموحد في المساعد (reportDay) = قاعدة SQL report_date. يشتغل تحت TZ=Asia/Muscat وTZ=UTC
import { assertEquals } from "jsr:@std/assert@1.0.8";
import { reportDay, utcDay } from "../supabase/functions/ask/lib.ts";

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const cases: Array<[string, Record<string, string | null>, string | null]> = [
  ["إضافة 2026-01-01T01:00:00+04:00 = يوم 2025-12-31 UTC (مو قص النص)", { created_at: "2026-01-01T01:00:00+04:00" }, "2025-12-31"],
  ["نفس اللحظة بصيغة UTC", { created_at: "2025-12-31T21:00:00+00:00" }, "2025-12-31"],
  ["إضافة 2026-01-01T00:30:00Z", { created_at: "2026-01-01T00:30:00Z" }, "2026-01-01"],
  ["إضافة بمسافة بدل T (صيغة Postgres)", { created_at: "2026-01-01 03:59:00+04" }, "2025-12-31"],
  ["تاريخ الإضافة الأصلي (مسترجع) قبل تاريخ الإضافة", { orig_created_at: "2024-06-30T23:30:00-01:00", created_at: "2026-05-01T10:00:00Z" }, "2024-07-01"],
  ["تاريخ المستند 31 ديسمبر وشهر الخدمة يناير ← تاريخ المستند", { doc_date: "2025-12-31", bill_month: "2026-01-01" }, "2025-12-31"],
  ["بدون تاريخ مستند ← شهر الخدمة", { doc_date: null, bill_month: "2026-01-01", created_at: "2025-11-01T00:00:00Z" }, "2026-01-01"],
  ["عقد ← بداية العقد", { start_date: "2026-03-01", created_at: "2026-02-01T00:00:00Z" }, "2026-03-01"],
  ["29 فبراير في سنة كبيسة كما هو", { doc_date: "2024-02-29" }, "2024-02-29"],
  ["1 يناير مدني ما يتغير يومه", { doc_date: "2026-01-01" }, "2026-01-01"],
  ["سند بلا تاريخ ← يوم الإضافة UTC", { doc_date: null, created_at: "2026-03-01T02:00:00+04:00" }, "2026-02-28"],
  ["كل التواريخ مفقودة", {}, null],
];
for (const [name, d, want] of cases) {
  Deno.test(`[TZ=${tz}] ${name}`, () => assertEquals(reportDay(d), want));
}
Deno.test(`[TZ=${tz}] القص القديم كان يعطي يوم غلط (يوثق الخلل)`, () => {
  const old = (d: Record<string, string>) => (d.doc_date || d.bill_month || d.start_date || d.orig_created_at || d.created_at || "").slice(0, 10);
  assertEquals(old({ created_at: "2026-01-01T01:00:00+04:00" }), "2026-01-01");
  assertEquals(utcDay("2026-01-01T01:00:00+04:00"), "2025-12-31");
});

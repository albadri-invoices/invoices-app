// «اسأل دفترك»: أداة بحث وحساب دقيقة على مستندات المساحة، يستخدمها Claude بدل ما يحسب بنفسه.
// بدون اعتماد على Deno أو الشبكة، عشان يسهل اختباره.

export type Row = {
  id: string; kind: string; direction: string; date: string | null; party: string | null; description: string | null;
  amount: number | null; currency: string; unit: string | null; property: string | null; tenant: string | null;
  contract_no: string | null; account_no: string | null; warranty_until: string | null; vat_amount: number | null;
  // true = العملة غير مؤكدة: المستند ينعد لحاله وما يدخل المجاميع
  unconfirmed?: boolean;
};
// معلومات عن اكتمال البيانات (مثلاً: المساحة أكبر من الحد اللي نحمّله)
export type DataInfo = { truncated?: boolean; loaded?: number };

export type Query = {
  kinds?: string[]; direction?: "in" | "out" | "none" | "any"; date_from?: string; date_to?: string;
  property?: string; unit?: string; party?: string; text?: string; group_by?: "none" | "month" | "year" | "unit" | "property" | "party" | "kind";
  sort?: "date_desc" | "date_asc" | "amount_desc";
};

const KINDS = ["invoice", "electricity", "water", "receipt", "lease", "lease_cancel", "warranty", "other"];

export const TOOL = {
  name: "query_documents",
  description: "Filter the user's documents and get exact totals. Always use this for any number; never add numbers yourself. " +
    "Amounts are per document (for receipts it is the paid amount). direction: out = expense, in = income, none = info only. " +
    "Text filters are fuzzy and ignore Arabic letter variants. Returns totals per currency (never mixed), optional groups, and up to 25 matching rows. " +
    "Check 'complete': if false, say the answer is partial and why (see 'notes').",
  input_schema: {
    type: "object",
    properties: {
      kinds: { type: "array", items: { type: "string", enum: KINDS }, description: "invoice=purchases, electricity, water, receipt=payment/rent receipt, lease=rent contract" },
      direction: { type: "string", enum: ["in", "out", "none", "any"] },
      date_from: { type: "string", description: "YYYY-MM-DD inclusive" },
      date_to: { type: "string", description: "YYYY-MM-DD inclusive" },
      property: { type: "string", description: "building / property name contains" },
      unit: { type: "string", description: "unit (flat/shop) name contains" },
      party: { type: "string", description: "vendor / company / tenant contains" },
      text: { type: "string", description: "any text in description, party, tenant, contract or account number" },
      group_by: { type: "string", enum: ["none", "month", "year", "unit", "property", "party", "kind"] },
      sort: { type: "string", enum: ["date_desc", "date_asc", "amount_desc"] },
    },
    additionalProperties: false,
  },
};

export const norm = (s: unknown) => String(s ?? "").toLowerCase()
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
  .replace(/[ً-ْـ]/g, "").replace(/\s+/g, " ").trim();

const has = (v: unknown, q?: string) => !q || norm(v).includes(norm(q));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function runQuery(rows: Row[], q: Query, info: DataInfo = {}) {
  const kinds = (q.kinds || []).filter((k) => KINDS.includes(k));
  const dir = q.direction && q.direction !== "any" ? q.direction : null;
  const list = rows.filter((r) =>
    (!kinds.length || kinds.includes(r.kind)) && (!dir || r.direction === dir) &&
    (!q.date_from || (r.date && r.date >= q.date_from)) && (!q.date_to || (r.date && r.date <= q.date_to)) &&
    has(r.property, q.property) && has(r.unit, q.unit) && (has(r.party, q.party) || has(r.tenant, q.party)) &&
    (!q.text || [r.description, r.party, r.tenant, r.contract_no, r.account_no, r.unit, r.property].some((x) => has(x, q.text)))
  );
  const totals: Record<string, number> = {};
  const notes: string[] = [];
  // الضريبة لكل عملة لحالها (ما نجمع ريال على دولار)
  const vat: Record<string, number> = {};
  let unconfirmed = 0, noAmount = 0;
  for (const r of list) {
    if (r.unconfirmed) { unconfirmed++; continue; }
    if (r.amount == null) { noAmount++; continue; }
    totals[r.currency] = r3((totals[r.currency] || 0) + r.amount);
    if (r.vat_amount) vat[r.currency] = r3((vat[r.currency] || 0) + r.vat_amount);
  }
  let groups: Array<{ key: string; count: number; totals: Record<string, number> }> | undefined;
  if (q.group_by && q.group_by !== "none") {
    const key = (r: Row) => {
      switch (q.group_by) {
        case "month": return (r.date || "").slice(0, 7) || "بدون تاريخ";
        case "year": return (r.date || "").slice(0, 4) || "بدون تاريخ";
        case "unit": return r.unit || "بدون وحدة";
        case "property": return r.property || "بدون عقار";
        case "party": return r.party || r.tenant || "غير معروف";
        default: return r.kind;
      }
    };
    const m = new Map<string, { key: string; count: number; totals: Record<string, number> }>();
    for (const r of list) {
      const k = key(r);
      const g = m.get(k) || { key: k, count: 0, totals: {} };
      g.count++;
      if (r.amount != null && !r.unconfirmed) g.totals[r.currency] = r3((g.totals[r.currency] || 0) + r.amount);
      m.set(k, g);
    }
    // ترتيب المجموعات: بالتاريخ للشهر والسنة. غير كذا: بالعملة الرئيسية للنتيجة أولاً (ما نجمع عملات مختلفة)، ثم عدد المستندات
    const main = Object.keys(totals).sort((a, b) => list.filter((r) => r.currency === b).length - list.filter((r) => r.currency === a).length || a.localeCompare(b))[0];
    const all = [...m.values()].sort((a, b) => q.group_by === "month" || q.group_by === "year" ? a.key.localeCompare(b.key)
      : (main ? Math.abs(b.totals[main] || 0) - Math.abs(a.totals[main] || 0) : 0) || b.count - a.count || a.key.localeCompare(b.key));
    groups = all.slice(0, 60);
    if (all.length > 60) notes.push(`groups_truncated: showing 60 of ${all.length}`);
  }
  // الترتيب بالمبلغ: داخل كل عملة لحالها (العملة الأكثر أولاً)، ما نقارن ريال بدولار
  const curN = (c: string) => list.filter((r) => r.currency === c).length;
  const curRank = new Map(Object.keys(totals).sort((a, b) => curN(b) - curN(a) || a.localeCompare(b)).map((c, i) => [c, i]));
  const sorted = list.slice().sort((a, b) =>
    q.sort === "amount_desc" ? ((curRank.get(a.currency) ?? 99) - (curRank.get(b.currency) ?? 99)) || (b.amount ?? -Infinity) - (a.amount ?? -Infinity)
    : q.sort === "date_asc" ? String(a.date).localeCompare(String(b.date)) : String(b.date).localeCompare(String(a.date)));
  if (info.truncated) notes.push(`workspace_truncated: only the latest ${info.loaded} documents were searched`);
  if (unconfirmed) notes.push(`unconfirmed_currency: ${unconfirmed} matching documents have an unconfirmed currency and are NOT in the totals`);
  if (noAmount) notes.push(`no_amount: ${noAmount} matching documents have no amount`);
  if (list.length > 25) notes.push(`rows_truncated: showing 25 of ${list.length} rows (totals include all)`);
  return {
    count: list.length, complete: !info.truncated && !unconfirmed && !noAmount, notes: notes.length ? notes : undefined,
    totals, vat_total: Object.keys(vat).length ? vat : undefined, groups,
    rows: sorted.slice(0, 25).map((r) => ({
      id: r.id, kind: r.kind, date: r.date, direction: r.direction, party: r.party || r.tenant, description: r.description,
      amount: r.unconfirmed ? null : r.amount, currency: r.currency, currency_unconfirmed: r.unconfirmed || undefined, unit: r.unit, property: r.property, warranty_until: r.warranty_until || undefined,
    })),
  };
}

export function system(today: string, ws: string, stats: { docs: number; units: string[] }) {
  return [
    `You are «دفتر», a bookkeeping assistant for the workspace "${ws}". Today is ${today}.`,
    `The workspace has ${stats.docs} documents. Units: ${stats.units.slice(0, 80).join(" | ") || "none"}.`,
    "Answer in the same language the user writes in (if they write Arabic, use short, friendly Gulf Arabic). Keep answers short and friendly. Use the query_documents tool for EVERY figure; never compute sums yourself.",
    "If the question is about a period, set date_from/date_to. 'السنة الماضية' means the previous calendar year. Expenses: direction out. Income: direction in.",
    "Give the number with its currency (ر.ع for OMR, ر.س for SAR). Never add or compare amounts in different currencies; give each currency separately. Mention how many documents it is based on. If nothing matches, say so and suggest what to upload.",
    "If the tool result has complete=false, say clearly that the figure is partial and why (unconfirmed currency, missing amounts, or only part of the documents searched). Never present a partial figure as the full total.",
    "Never invent documents. Do not answer questions unrelated to the user's documents, bills, rent and property; politely say you only answer about their دفتر.",
    "Plain text only, no markdown tables, at most 8 short lines.",
  ].join("\n");
}

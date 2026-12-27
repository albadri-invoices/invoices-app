// «اسأل دفترك»: أداة بحث وحساب دقيقة على مستندات المساحة، يستخدمها Claude بدل ما يحسب بنفسه.
// بدون اعتماد على Deno أو الشبكة، عشان يسهل اختباره.

export type Row = {
  id: string; kind: string; direction: string; date: string | null; party: string | null; description: string | null;
  amount: number | null; currency: string; unit: string | null; property: string | null; tenant: string | null;
  contract_no: string | null; account_no: string | null; warranty_until: string | null; vat_amount: number | null;
};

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
    "Text filters are fuzzy and ignore Arabic letter variants. Returns totals per currency, optional groups, and up to 25 matching rows.",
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

export function runQuery(rows: Row[], q: Query) {
  const kinds = (q.kinds || []).filter((k) => KINDS.includes(k));
  const dir = q.direction && q.direction !== "any" ? q.direction : null;
  const list = rows.filter((r) =>
    (!kinds.length || kinds.includes(r.kind)) && (!dir || r.direction === dir) &&
    (!q.date_from || (r.date && r.date >= q.date_from)) && (!q.date_to || (r.date && r.date <= q.date_to)) &&
    has(r.property, q.property) && has(r.unit, q.unit) && (has(r.party, q.party) || has(r.tenant, q.party)) &&
    (!q.text || [r.description, r.party, r.tenant, r.contract_no, r.account_no, r.unit, r.property].some((x) => has(x, q.text)))
  );
  const totals: Record<string, number> = {};
  // الضريبة لكل عملة لحالها (ما نجمع ريال على دولار)
  const vat: Record<string, number> = {};
  for (const r of list) {
    if (r.amount == null) continue;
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
      if (r.amount != null) g.totals[r.currency] = r3((g.totals[r.currency] || 0) + r.amount);
      m.set(k, g);
    }
    groups = [...m.values()].sort((a, b) => q.group_by === "month" || q.group_by === "year" ? a.key.localeCompare(b.key)
      : Object.values(b.totals).reduce((s, x) => s + x, 0) - Object.values(a.totals).reduce((s, x) => s + x, 0)).slice(0, 60);
  }
  const sorted = list.slice().sort((a, b) =>
    q.sort === "amount_desc" ? (b.amount || 0) - (a.amount || 0)
    : q.sort === "date_asc" ? String(a.date).localeCompare(String(b.date)) : String(b.date).localeCompare(String(a.date)));
  return {
    count: list.length, totals, vat_total: Object.keys(vat).length ? vat : undefined, groups,
    rows: sorted.slice(0, 25).map((r) => ({
      id: r.id, kind: r.kind, date: r.date, direction: r.direction, party: r.party || r.tenant, description: r.description,
      amount: r.amount, currency: r.currency, unit: r.unit, property: r.property, warranty_until: r.warranty_until || undefined,
    })),
  };
}

export function system(today: string, ws: string, stats: { docs: number; units: string[] }) {
  return [
    `You are «دفتر», a bookkeeping assistant for the workspace "${ws}". Today is ${today}.`,
    `The workspace has ${stats.docs} documents. Units: ${stats.units.slice(0, 80).join(" | ") || "none"}.`,
    "Answer in the same language the user writes in (if they write Arabic, use short, friendly Gulf Arabic). Keep answers short and friendly. Use the query_documents tool for EVERY figure; never compute sums yourself.",
    "If the question is about a period, set date_from/date_to. 'السنة الماضية' means the previous calendar year. Expenses: direction out. Income: direction in.",
    "Give the number with its currency (ر.ع for OMR, ر.س for SAR). Mention how many documents it is based on. If nothing matches, say so and suggest what to upload.",
    "Never invent documents. Do not answer questions unrelated to the user's documents, bills, rent and property; politely say you only answer about their دفتر.",
    "Plain text only, no markdown tables, at most 8 short lines.",
  ].join("\n");
}

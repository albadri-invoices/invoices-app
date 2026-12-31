// «اسأل دفترك»: أداة بحث وحساب دقيقة على مستندات المساحة، يستخدمها Claude بدل ما يحسب بنفسه.
// بدون اعتماد على Deno أو الشبكة، عشان يسهل اختباره.

export type Row = {
  id: string; kind: string; direction: string; date: string | null; party: string | null; description: string | null;
  amount: number | null; currency: string; unit: string | null; property: string | null; tenant: string | null;
  contract_no: string | null; account_no: string | null; warranty_until: string | null; vat_amount: number | null;
  // true = العملة غير مؤكدة: المستند ينعد لحاله وما يدخل المجاميع
  unconfirmed?: boolean;
  // 5.3.4: دور المستند في الحساب: فاتورة / إشعار دائن / إشعار مدين / سند يسدد مستند مربوط (payment) / سند مستقل (receipt)
  role?: "invoice" | "credit_note" | "debit_note" | "payment" | "receipt" | "other";
  linked_kind?: string | null;
};
// معلومات عن اكتمال البيانات (مثلاً: المساحة أكبر من الحد اللي نحمّله)
export type DataInfo = { truncated?: boolean; loaded?: number };

export type Query = {
  kinds?: string[]; direction?: "in" | "out" | "none" | "any"; date_from?: string; date_to?: string;
  property?: string; unit?: string; party?: string; text?: string; group_by?: "none" | "month" | "year" | "unit" | "property" | "party" | "kind";
  sort?: "date_desc" | "date_asc" | "amount_desc";
  // accounting (الافتراضي) = المبلغ المحاسبي: الفواتير والإشعارات والسندات المستقلة؛ سند يسدد فاتورة مربوطة ما ينجمع مرة ثانية.
  // cash = التدفق النقدي: سندات الدفع فقط (المدفوع مقدماً المكتوب في الفاتورة ما يدخل، وينقال في الملاحظات)
  basis?: "accounting" | "cash";
};
export const LIMITS = { rows: 25, groups: 60, workspace_docs: 20000 };
// ترقيم ثابت للتحميل: بالوقت ثم المعرّف (تنازلي)، والصفحة التالية تبدأ بعد آخر (وقت، معرّف). ما يعتمد على الإزاحة (offset)
export type Cursor = { created_at: string; id: string } | null;
const quote = (v: string) => '"' + String(v).replace(/["\\]/g, "") + '"';
export const keysetFilter = (c: { created_at: string; id: string }) =>
  `created_at.lt.${quote(c.created_at)},and(created_at.eq.${quote(c.created_at)},id.lt.${quote(c.id)})`;
export async function pageAll<T extends { created_at: string; id: string }>(fetchPage: (after: Cursor, size: number) => Promise<T[]>, opts = { size: 1000, max: LIMITS.workspace_docs }) {
  const rows: T[] = []; let after: Cursor = null;
  for (;;) {
    const size = Math.min(opts.size, opts.max - rows.length);
    if (size <= 0) {
      // وصلنا الحد: نتأكد إذا فيه مستندات أكثر فعلاً (بالضبط الحد = مو ناقص)
      const more = await fetchPage(after, 1);
      return { rows, truncated: more.length > 0 };
    }
    const page = await fetchPage(after, size);
    rows.push(...page);
    if (page.length < size) return { rows, truncated: false };
    const last = page[page.length - 1]; after = { created_at: last.created_at, id: last.id };
  }
}

const KINDS = ["invoice", "electricity", "water", "receipt", "lease", "lease_cancel", "warranty", "other"];

export const TOOL = {
  name: "query_documents",
  description: "Filter the user's documents and get exact totals. Always use this for any number; never add numbers yourself. " +
    "Amounts are per document (for receipts it is the paid amount). direction: out = expense, in = income, none = info only. " +
    "Text filters are fuzzy and ignore Arabic letter variants. Returns totals per currency (never mixed), optional groups, and up to 25 matching rows. " +
    "basis=accounting (default) counts invoices, bills, credit/debit notes and independent receipts; a receipt that pays a linked invoice/bill is NOT added again (role=payment). basis=cash counts payment receipts only. " +
    "totals_complete says if the totals include every matching document; rows_complete/groups_complete say if the lists are cut (max 25 rows, 60 groups). " +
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
      basis: { type: "string", enum: ["accounting", "cash"], description: "accounting (default) or cash flow" },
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
  const byDir: Record<string, Record<string, number>> = {};
  const notes: string[] = [];
  const basis = q.basis === "cash" ? "cash" : "accounting";
  const isPay = (r: Row) => r.role === "payment" || (r.kind === "receipt" && !!r.linked_kind && r.linked_kind !== "lease");
  // هل المستند يدخل المجموع حسب الأساس؟
  const counts = (r: Row) => basis === "cash" ? r.kind === "receipt" : !isPay(r);
  // الضريبة لكل عملة لحالها (ما نجمع ريال على دولار)
  const vat: Record<string, number> = {};
  let unconfirmed = 0, noAmount = 0, paymentsExcluded = 0, notPayments = 0;
  for (const r of list) {
    if (!counts(r)) { if (basis === "cash") notPayments++; else paymentsExcluded++; continue; }
    if (r.unconfirmed) { unconfirmed++; continue; }
    if (r.amount == null) { noAmount++; continue; }
    const dk = r.direction || "none"; (byDir[dk] ||= {})[r.currency] = r3((byDir[dk][r.currency] || 0) + r.amount);
    if (r.vat_amount && basis === "accounting") vat[r.currency] = r3((vat[r.currency] || 0) + r.vat_amount);
  }
  // 5.3.6 (مراجعة مستقلة R8): «المجموع» ما يخلط الدخل مع المصاريف ولا يجمع المستندات المعلوماتية (none)، مثل التطبيق.
  //   بفلتر اتجاه: مجموع هالاتجاه. بدون فلتر: لو فيه اتجاه واحد (دخل أو مصروف) نعطيه، لو الاثنين: المجموع فاضي وby_direction فيه الأرقام
  const dirs = ["in", "out"].filter((k) => byDir[k] && Object.keys(byDir[k]).length);
  const pick = dir ? dir : dirs.length === 1 ? dirs[0] : null;
  if (pick && byDir[pick]) Object.assign(totals, byDir[pick]);
  if (!dir && dirs.length > 1) notes.push("mixed_directions: income and expenses are never added together; totals is empty, use by_direction (in = income, out = expense)");
  if (!dir && byDir.none) notes.push("info_only: documents with direction none (not income or expense) are not in the totals");
  let groupsTotal = 0;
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
      if (r.amount != null && !r.unconfirmed && counts(r) && pick && (r.direction || "none") === pick) g.totals[r.currency] = r3((g.totals[r.currency] || 0) + r.amount);
      m.set(k, g);
    }
    // ترتيب المجموعات: بالتاريخ للشهر والسنة. غير كذا: بالعملة الرئيسية للنتيجة أولاً (ما نجمع عملات مختلفة)، ثم عدد المستندات
    const main = Object.keys(totals).sort((a, b) => list.filter((r) => r.currency === b).length - list.filter((r) => r.currency === a).length || a.localeCompare(b))[0];
    const all = [...m.values()].sort((a, b) => q.group_by === "month" || q.group_by === "year" ? a.key.localeCompare(b.key)
      : (main ? Math.abs(b.totals[main] || 0) - Math.abs(a.totals[main] || 0) : 0) || b.count - a.count || a.key.localeCompare(b.key));
    groupsTotal = all.length;
    groups = all.slice(0, LIMITS.groups);
    if (all.length > LIMITS.groups) notes.push(`groups_truncated: showing ${LIMITS.groups} of ${all.length} groups (totals include all)`);
  }
  // الترتيب بالمبلغ: داخل كل عملة لحالها (العملة الأكثر أولاً)، ما نقارن ريال بدولار
  const curN = (c: string) => list.filter((r) => r.currency === c).length;
  const curRank = new Map(Object.keys(totals).sort((a, b) => curN(b) - curN(a) || a.localeCompare(b)).map((c, i) => [c, i]));
  const sorted = list.slice().sort((a, b) =>
    q.sort === "amount_desc" ? ((curRank.get(a.currency) ?? 99) - (curRank.get(b.currency) ?? 99)) || (b.amount ?? -Infinity) - (a.amount ?? -Infinity)
    : q.sort === "date_asc" ? String(a.date).localeCompare(String(b.date)) : String(b.date).localeCompare(String(a.date)));
  if (info.truncated) notes.push(`workspace_truncated: only the latest ${info.loaded} documents were searched (limit ${LIMITS.workspace_docs})`);
  if (unconfirmed) notes.push(`unconfirmed_currency: ${unconfirmed} matching documents have an unconfirmed currency and are NOT in the totals`);
  if (noAmount) notes.push(`no_amount: ${noAmount} matching documents have no amount`);
  if (paymentsExcluded) notes.push(`payments_not_added: ${paymentsExcluded} receipts pay a linked invoice/bill already counted; not added again (use basis=cash for cash flow)`);
  if (basis === "cash") notes.push("cash_basis: only payment receipts are counted; prepaid amounts written on invoices are not included");
  if (list.length > LIMITS.rows) notes.push(`rows_truncated: showing ${LIMITS.rows} of ${list.length} rows (totals include all)`);
  const totalsComplete = !info.truncated && !unconfirmed && !noAmount;
  const rowsComplete = list.length <= LIMITS.rows;
  const groupsComplete = !groups || groupsTotal <= LIMITS.groups;
  const role = (r: Row) => r.role || (isPay(r) ? "payment" : r.kind === "receipt" ? "receipt" : r.kind === "invoice" && r.amount != null && r.amount < 0 ? "credit_note" : r.kind === "invoice" ? "invoice" : "other");
  return {
    count: list.length, basis, complete: totalsComplete && rowsComplete && groupsComplete,
    totals_complete: totalsComplete, rows_complete: rowsComplete, groups_complete: groupsComplete,
    rows_shown: Math.min(list.length, LIMITS.rows), groups_total: groups ? groupsTotal : undefined, limits: LIMITS,
    unconfirmed_count: unconfirmed || undefined, no_amount_count: noAmount || undefined, payments_excluded: paymentsExcluded || undefined, not_payments: notPayments || undefined,
    notes: notes.length ? notes : undefined,
    totals, by_direction: byDir, vat_total: Object.keys(vat).length ? vat : undefined, groups,
    rows: sorted.slice(0, LIMITS.rows).map((r) => ({
      id: r.id, kind: r.kind, role: role(r), date: r.date, direction: r.direction, party: r.party || r.tenant, description: r.description,
      amount: r.unconfirmed ? null : r.amount, currency: r.currency, currency_unconfirmed: r.unconfirmed || undefined, unit: r.unit, property: r.property, warranty_until: r.warranty_until || undefined,
    })),
  };
}

// 5.3.4: ملاحظة النقص يكتبها الخادم نفسه تحت الجواب (ما نعتمد على إن النموذج يذكرها)
// deno-lint-ignore no-explicit-any
export function disclosure(outs: any[]): string {
  const lines = new Set<string>();
  for (const o of outs) {
    if (o.notes?.some((n: string) => n.startsWith("workspace_truncated"))) lines.add(`البحث شمل آخر ${LIMITS.workspace_docs} مستند بس، فالأرقام ممكن تكون ناقصة.`);
    if (o.unconfirmed_count) lines.add(`${o.unconfirmed_count} مستند عملته غير مؤكدة وما دخل المجموع.`);
    if (o.no_amount_count) lines.add(`${o.no_amount_count} مستند بدون مبلغ وما دخل المجموع.`);
    if (!o.rows_complete) lines.add(`القائمة تعرض ${o.rows_shown} من ${o.count} (المجموع يشمل الكل).`);
    if (!o.groups_complete) lines.add(`التجميع يعرض ${LIMITS.groups} من ${o.groups_total} (المجموع يشمل الكل).`);
  }
  return lines.size ? "ملاحظة: " + [...lines].join(" ") : "";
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

// 5.3.6: تاريخ التقرير الموحد (نفس SQL report_date ونفس التطبيق docDay): التواريخ المدنية كما هي،
//   وتاريخ الإضافة (طابع وقت فيه منطقة زمنية) يتحول ليوم UTC أول بدل ما ينقص نصه
const civilDay = (v: unknown) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")); return m ? m[1] : ""; };
export const utcDay = (v: unknown) => {
  if (!v) return "";
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  return isNaN(t) ? civilDay(s) : new Date(t).toISOString().slice(0, 10);
};
export const reportDay = (d: { doc_date?: string | null; bill_month?: string | null; start_date?: string | null; orig_created_at?: string | null; created_at?: string | null }) =>
  civilDay(d.doc_date) || civilDay(d.bill_month) || civilDay(d.start_date) || utcDay(d.orig_created_at) || utcDay(d.created_at) || null;

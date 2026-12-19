// ملف مجمّع تلقائياً من supabase/functions — لا تعدّله يدوياً

// ===== supabase/functions/ask/lib.ts =====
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
  let vat = 0;
  for (const r of list) {
    if (r.amount == null) continue;
    totals[r.currency] = r3((totals[r.currency] || 0) + r.amount);
    if (r.vat_amount) vat = r3(vat + r.vat_amount);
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
    count: list.length, totals, vat_total: vat || undefined, groups,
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

// ===== supabase/functions/ask/handler.ts =====
// معالج «اسأل دفترك»

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown };
type Msg = { role: "user" | "assistant"; content: unknown };

export type Deps = {
  consumeAsk: (auth: string, ws: string) => Promise<{ error: string | null; status: number }>;
  loadData: (auth: string, ws: string) => Promise<{ name: string; rows: Row[]; units: string[] }>;
  callClaude: (req: { system: string; messages: Msg[]; tools: unknown[] }) => Promise<{ stop_reason: string; content: Block[] }>;
  today?: () => string;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
}
const log = (ev: Record<string, unknown>) => console.log(JSON.stringify({ fn: "ask", at: new Date().toISOString(), ...ev }));

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "الطريقة غير مدعومة" }, 405);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "سجّل دخولك أولاً" }, 401);
  let body: { workspace_id?: string; question?: string; history?: Array<{ q: string; a: string }> };
  try { body = await req.json(); } catch { return json({ error: "طلب غير صحيح" }, 400); }
  const ws = String(body.workspace_id || "");
  const question = String(body.question || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(ws)) return json({ error: "مساحة غير صحيحة" }, 400);
  if (question.length < 3 || question.length > 500) return json({ error: "اكتب سؤالك (من 3 إلى 500 حرف)" }, 400);

  const q = await deps.consumeAsk(auth, ws);
  if (q.error) return json({ error: q.error }, q.status);

  const t0 = Date.now();
  try {
    const data = await deps.loadData(auth, ws);
    const today = (deps.today || (() => new Date().toISOString().slice(0, 10)))();
    const messages: Msg[] = [];
    for (const h of (body.history || []).slice(-3)) {
      messages.push({ role: "user", content: String(h.q).slice(0, 500) }, { role: "assistant", content: String(h.a).slice(0, 1500) });
    }
    messages.push({ role: "user", content: question });
    let refs: string[] = [];
    for (let turn = 0; turn < 6; turn++) {
      const r = await deps.callClaude({ system: system(today, data.name, { docs: data.rows.length, units: data.units }), messages, tools: [TOOL] });
      if (r.stop_reason === "refusal") return json({ error: "ما أقدر أجاوب على هذا السؤال" }, 422);
      const uses = r.content.filter((b) => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || !uses.length) {
        const answer = r.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
        log({ ev: "ok", ws, turns: turn + 1, ms: Date.now() - t0 });
        return json({ answer: answer || "ما لقيت جواب واضح، جرّب تكتب السؤال بطريقة ثانية.", refs: refs.slice(0, 10) });
      }
      messages.push({ role: "assistant", content: r.content });
      messages.push({
        role: "user",
        content: uses.map((u) => {
          const out = runQuery(data.rows, (u.input || {}) as Query);
          refs = out.rows.map((x) => x.id);
          return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) };
        }),
      });
    }
    return json({ answer: "السؤال احتاج خطوات كثيرة، جرّب تقسمه لسؤالين.", refs: refs.slice(0, 10) });
  } catch (e) {
    const err = e as { status?: number; message?: string };
    log({ ev: "fail", ws, status: err.status || 0, msg: String(err.message || "").slice(0, 200) });
    if (err.status === 429 || err.status === 529) return json({ error: "الضغط عالي الحين، جرّب بعد دقيقة" }, 429);
    return json({ error: "صار خطأ، جرّب مرة ثانية" }, 502);
  }
}

// ===== supabase/functions/ask/index.ts =====
// دالة «اسأل دفترك» على Supabase Edge Functions
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";

const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const userClient = (auth: string) => createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });

Deno.serve((req) =>
  handle(req, {
    async consumeAsk(auth, ws) {
      const { error } = await userClient(auth).rpc("consume_ask", { p_ws: ws });
      if (!error) return { error: null, status: 200 };
      const status = error.code === "PT402" ? 402 : error.code === "PT429" ? 429 : error.code === "PT403" || error.code === "42501" ? 403 : error.code === "PGRST301" ? 401 : 400;
      return { error: error.message, status };
    },
    async loadData(auth, ws) {
      const sb = userClient(auth);
      const [w, p, u] = await Promise.all([
        sb.from("workspaces").select("name").eq("id", ws).single(),
        sb.from("properties").select("id,name").eq("workspace_id", ws),
        sb.from("units").select("id,name,property_id").eq("workspace_id", ws),
      ]);
      const props = new Map((p.data || []).map((x) => [x.id, x.name]));
      const units = new Map((u.data || []).map((x) => [x.id, x]));
      const docs: Record<string, unknown>[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await sb.from("documents")
          .select("id,kind,direction,doc_date,bill_month,start_date,party,description,amount,paid_amount,currency,unit_id,property_id,tenant,contract_no,account_no,warranty_until,vat_amount")
          .eq("workspace_id", ws).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        docs.push(...data);
        if (data.length < 1000) break;
      }
      const rows: Row[] = docs.map((d: any) => {
        const un = d.unit_id ? units.get(d.unit_id) : null;
        const amt = d.kind === "receipt" ? d.paid_amount : d.amount;
        return {
          id: d.id, kind: d.kind, direction: d.direction, date: d.bill_month || d.doc_date || d.start_date || null, party: d.party,
          description: d.description, amount: amt == null ? null : +amt, currency: d.currency, unit: un ? un.name : null,
          property: props.get(d.property_id || (un && un.property_id)) || null, tenant: d.tenant, contract_no: d.contract_no,
          account_no: d.account_no, warranty_until: d.warranty_until, vat_amount: d.vat_amount == null ? null : +d.vat_amount,
        };
      });
      const unitNames = [...units.values()].map((x) => (props.get(x.property_id) ? props.get(x.property_id) + " – " : "") + x.name);
      return { name: w.data?.name || "", rows, units: unitNames };
    },
    async callClaude({ system, messages, tools }) {
      const r = await anthropic.beta.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 2000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system,
        tools,
        messages,
      } as never);
      return r as never;
    },
  })
);

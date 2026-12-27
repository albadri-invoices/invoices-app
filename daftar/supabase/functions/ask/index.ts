// دالة «اسأل دفترك» على Supabase Edge Functions
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";
import { handle } from "./handler.ts";
import type { Row } from "./lib.ts";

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
      let truncated = false;
      for (let from = 0; ; from += 1000) {
        if (from >= 20000) { truncated = true; break; }
        const { data, error } = await sb.from("documents")
          .select("id,kind,direction,doc_date,bill_month,start_date,created_at,orig_created_at,party,description,amount,paid_amount,currency,unit_id,property_id,tenant,contract_no,account_no,warranty_until,vat_amount,doc_subtype,currency_confirmed")
          .eq("workspace_id", ws).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        docs.push(...data);
        if (data.length < 1000) break;
      }
      const rows: Row[] = docs.map((d: any) => {
        const un = d.unit_id ? units.get(d.unit_id) : null;
        // المرتجع بالسالب (ينقص المصاريف)، والعملة غير المؤكدة ما تدخل المجاميع
        const sg = d.doc_subtype === "credit_note" ? -1 : 1;
        const raw = d.kind === "receipt" ? d.paid_amount : d.amount;
        const amt = raw == null ? null : sg * Math.abs(+raw);
        return {
          // نفس التاريخ الموحد في التطبيق: تاريخ المستند، وإلا الشهر، وإلا بداية العقد، وإلا تاريخ الإضافة
          id: d.id, kind: d.kind, direction: d.direction, date: (d.doc_date || d.bill_month || d.start_date || d.orig_created_at || d.created_at || "").slice(0, 10) || null, party: d.party,
          unconfirmed: d.currency_confirmed === false,
          description: d.description, amount: amt == null ? null : +amt, currency: d.currency, unit: un ? un.name : null,
          property: props.get(d.property_id || (un && un.property_id)) || null, tenant: d.tenant, contract_no: d.contract_no,
          account_no: d.account_no, warranty_until: d.warranty_until, vat_amount: d.vat_amount == null || d.currency_confirmed === false ? null : sg * Math.abs(+d.vat_amount),
        };
      });
      const unitNames = [...units.values()].map((x) => (props.get(x.property_id) ? props.get(x.property_id) + " – " : "") + x.name);
      return { name: w.data?.name || "", rows, units: unitNames, info: { truncated, loaded: docs.length } };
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

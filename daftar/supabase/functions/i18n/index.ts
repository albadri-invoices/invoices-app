// دالة الترجمة على Supabase Edge Functions
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";
import { handle, prompt } from "./handler.ts";

const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

Deno.serve((req) =>
  handle(req, {
    async get(lang, v) {
      const { data } = await admin.from("i18n_packs").select("data, started").eq("lang", lang).eq("v", v).maybeSingle();
      return data as { data: Record<string, string> | null; started: string | null } | null;
    },
    async lock(lang, v) {
      const { error } = await admin.from("i18n_packs").upsert({ lang, v, data: null, started: new Date().toISOString() }, { onConflict: "lang,v" });
      return !error;
    },
    async mark(lang, v) {
      await admin.from("i18n_packs").update({ started: new Date().toISOString() }).eq("lang", lang).eq("v", v);
    },
    async save(lang, v, data) {
      await admin.from("i18n_packs").update({ data, started: null }).eq("lang", lang).eq("v", v);
    },
    async unlock(lang, v) {
      await admin.from("i18n_packs").delete().eq("lang", lang).eq("v", v).is("data", null);
    },
    async translate(language, items) {
      const r = await anthropic.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 16000,
        output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object", properties: { t: { type: "array", items: { type: "string" } } }, required: ["t"], additionalProperties: false } } },
        messages: [{ role: "user", content: prompt(language, items) }],
      } as never);
      const text = (r.content as Array<{ type: string; text?: string }>).filter((b) => b.type === "text").map((b) => b.text).join("");
      return JSON.parse(text).t;
    },
    background(p) {
      // deno-lint-ignore no-explicit-any
      const rt = (globalThis as any).EdgeRuntime;
      if (rt && rt.waitUntil) rt.waitUntil(p); else p.catch(() => {});
    },
  })
);

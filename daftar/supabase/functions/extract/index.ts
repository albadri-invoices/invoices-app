// دالة القراءة على Supabase Edge Functions
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";
import { handle } from "./handler.ts";

const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

function textOf(content: Array<{ type: string; text?: string }>) {
  return content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

Deno.serve((req) =>
  handle(req, {
    async consumeScan(auth, ws, key) {
      const sb = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { error } = await sb.rpc("consume_scan", { p_ws: ws, p_key: key });
      if (!error) return { error: null, status: 200 };
      const status = error.code === "PT402" ? 402 : error.code === "PT429" ? 429 : error.code === "PT403" || error.code === "42501" ? 403 : error.code === "PGRST301" ? 401 : 400;
      return { error: error.message, status };
    },
    async readDoc(model, media, prompt, schema) {
      const source = media.type === "application/pdf"
        ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: media.data } }
        : { type: "image" as const, source: { type: "base64" as const, media_type: media.type as "image/jpeg", data: media.data } };
      const messages = [{ role: "user" as const, content: [source, { type: "text" as const, text: prompt }] }];
      const format = { type: "json_schema", schema };
      if (model === "fast") {
        const r = await anthropic.messages.create({
          model: "claude-haiku-5-5",
          max_tokens: 4000,
          output_config: { effort: "low", format },
          messages,
        } as never);
        if (r.stop_reason === "refusal") throw new Error("refusal");
        return textOf(r.content as Array<{ type: string; text?: string }>);
      }
      // القراءة الثانية بنموذج أقوى، مع نموذج بديل تلقائي لو رفض
      const r = await anthropic.beta.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 6000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format },
        messages,
      } as never);
      if (r.stop_reason === "refusal") throw new Error("refusal");
      return textOf(r.content as Array<{ type: string; text?: string }>);
    },
  })
);

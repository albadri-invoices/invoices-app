// دالة واتساب على Supabase Edge Functions (Meta WhatsApp Cloud API)
// الأسرار المطلوبة: WA_TOKEN, WA_PHONE_ID, WA_VERIFY_TOKEN, WA_APP_SECRET, ANTHROPIC_API_KEY
// لازم إيقاف Verify JWT لهذي الدالة (Meta ما ترسل مفتاح Supabase)، والتحقق يكون بتوقيع Meta.
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";
import { handle } from "./handler.ts";

const env = (k: string) => Deno.env.get(k) || "";
const GRAPH = env("WA_GRAPH_URL") || "https://graph.facebook.com/v21.0";
const anthropic = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const enc = new TextEncoder();

function textOf(content: Array<{ type: string; text?: string }>) {
  return content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

Deno.serve((req) =>
  handle(req, {
    verifyToken: env("WA_VERIFY_TOKEN"),
    async checkSignature(raw, sig) {
      const secret = env("WA_APP_SECRET");
      if (!secret || !sig || !sig.startsWith("sha256=")) return false;
      const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(raw)));
      const hex = Array.from(mac, (x) => x.toString(16).padStart(2, "0")).join("");
      const got = sig.slice(7);
      if (got.length !== hex.length) return false;
      let diff = 0;
      for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
      return diff === 0;
    },
    async seen(id) {
      const { error } = await admin.from("wa_seen").insert({ msg_id: String(id).slice(0, 200) });
      return !!error; // تكرار المفتاح = انعالجت قبل
    },
    async claim(phone, code) {
      const { data } = await admin.rpc("wa_claim", { p_phone: phone, p_code: code });
      return data || null;
    },
    async link(phone) {
      const { data } = await admin.from("wa_links").select("user_id,workspace_id").eq("phone", phone).maybeSingle();
      return data || null;
    },
    async fetchMedia(id) {
      const h = { Authorization: "Bearer " + env("WA_TOKEN") };
      const meta = await (await fetch(`${GRAPH}/${encodeURIComponent(id)}`, { headers: h })).json();
      if (!meta.url) throw new Error("media not found");
      const r = await fetch(meta.url, { headers: h });
      if (!r.ok) throw new Error("media " + r.status);
      return { bytes: new Uint8Array(await r.arrayBuffer()), type: meta.mime_type || r.headers.get("content-type") || "" };
    },
    async dupByHash(ws, hash) {
      const { data } = await admin.from("doc_keys").select("document_id").eq("workspace_id", ws).eq("key", "img|" + hash).maybeSingle();
      return data ? data.document_id : null;
    },
    async consume(l, key) {
      const { error } = await admin.rpc("consume_scan_for", { p_user: l.user_id, p_ws: l.workspace_id, p_key: key });
      return { error: error ? error.message : null };
    },
    async readDoc(model, media, prompt, schema) {
      const source = media.type === "application/pdf"
        ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: media.data } }
        : { type: "image" as const, source: { type: "base64" as const, media_type: media.type as "image/jpeg", data: media.data } };
      const messages = [{ role: "user" as const, content: [source, { type: "text" as const, text: prompt }] }];
      const format = { type: "json_schema", schema };
      const r = model === "fast"
        ? await anthropic.messages.create({ model: "claude-haiku-5-5", max_tokens: 4000, output_config: { effort: "low", format }, messages } as never)
        : await anthropic.beta.messages.create({ model: "claude-sonnet-5-5", max_tokens: 6000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "medium", format }, messages } as never);
      if ((r as { stop_reason: string }).stop_reason === "refusal") throw new Error("refusal");
      return textOf((r as { content: Array<{ type: string; text?: string }> }).content);
    },
    async save(l, row, bytes, type) {
      const id = crypto.randomUUID();
      const ext = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
      const path = `${l.workspace_id}/${id}.${ext}`;
      const ins = await admin.from("documents").insert({ ...row, id, workspace_id: l.workspace_id, image_path: path, created_by: l.user_id, updated_by: l.user_id });
      if (ins.error) return { error: ins.error.message };
      const up = await admin.storage.from("docs").upload(path, bytes, { contentType: type, upsert: false });
      if (up.error) await admin.from("documents").update({ image_path: null }).eq("id", id);
      return { error: null };
    },
    async reply(phone, text) {
      const r = await fetch(`${GRAPH}/${env("WA_PHONE_ID")}/messages`, {
        method: "POST",
        headers: { Authorization: "Bearer " + env("WA_TOKEN"), "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "text", text: { body: text.slice(0, 4000) } }),
      });
      if (!r.ok) console.log(JSON.stringify({ fn: "whatsapp", ev: "reply_fail", status: r.status }));
    },
    background: (p) => { const er = (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime; if (er) er.waitUntil(p); else p.catch(() => {}); },
  })
);

// يشغّل دالة «اسأل» نفسها على منفذ يحدده PORT (لبيئة الصلاحيات المعزولة)
const orig = Deno.serve;
const port = Number(Deno.env.get("PORT") || "8011");
(Deno as unknown as { serve: unknown }).serve = (h: Deno.ServeHandler) => orig({ port }, h);
await import("../../supabase/functions/ask/index.ts");

// يشغّل دالة «اسأل» على منفذ 8001 للاختبار
const orig = Deno.serve;
(Deno as unknown as { serve: unknown }).serve = (h: Deno.ServeHandler) => orig({ port: 8001 }, h);
await import("../supabase/functions/ask/index.ts");

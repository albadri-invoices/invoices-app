// P0.5: مستند واتساب ما ينحفظ بدون أصله، وما يبقى ملف يتيم لو فشل التسجيل
import { assert, assertEquals } from "jsr:@std/assert@1.0.8";
import { saveDoc } from "../supabase/functions/whatsapp/save.ts";

function fake(o: { upErr?: boolean; insErr?: string }) {
  const log: string[] = []; const files = new Set<string>(); const docs: Record<string, unknown>[] = [];
  const admin = {
    from: (_t: string) => ({ insert: async (row: Record<string, unknown>) => { log.push("insert"); if (o.insErr) return { error: { message: o.insErr } }; docs.push(row); return { error: null }; } }),
    storage: { from: (_b: string) => ({
      upload: async (p: string) => { log.push("upload"); if (o.upErr) return { error: { message: "storage down" } }; files.add(p); return { error: null }; },
      remove: async (ps: string[]) => { log.push("remove"); ps.forEach((p) => files.delete(p)); return { error: null }; },
    }) },
  };
  return { admin, log, files, docs };
}
const L = { user_id: "u1", workspace_id: "w1" };
const bytes = new Uint8Array([1, 2, 3]);

Deno.test("واتساب: فشل رفع الأصل = ولا مستند، والرد خطأ (مو «انحفظ»)", async () => {
  const f = fake({ upErr: true });
  const r = await saveDoc(f.admin, L, { kind: "invoice", amount: 5 }, bytes, "image/jpeg", "id1");
  assert(r.error, "لازم يرجع خطأ");
  assertEquals(f.docs.length, 0);
  assertEquals(f.log.includes("insert"), false);
});
Deno.test("واتساب: فشل تسجيل المستند (مثلاً مكرر) = الملف المرفوع ينحذف", async () => {
  const f = fake({ insErr: "duplicate" });
  const r = await saveDoc(f.admin, L, { kind: "invoice" }, bytes, "application/pdf", "id2");
  assertEquals(r.error, "duplicate");
  assertEquals(f.files.size, 0);
  assertEquals(f.log, ["upload", "insert", "remove"]);
});
Deno.test("واتساب: النجاح = الأصل مرفوع قبل المستند، ومسار المستند هو نفس الملف", async () => {
  const f = fake({});
  const r = await saveDoc(f.admin, L, { kind: "invoice" }, bytes, "image/png", "id3");
  assertEquals(r.error, null);
  assertEquals(f.log, ["upload", "insert"]);
  assertEquals(f.docs[0].image_path, "w1/id3.png");
  assert(f.files.has("w1/id3.png"));
});

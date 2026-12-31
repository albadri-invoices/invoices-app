// 5.3.5: حفظ مستند واتساب. الأصل أول: نرفع الملف، وبعدها نسجل المستند.
// قبل: نسجل المستند ثم نرفع، ولو فشل الرفع يبقى المستند بدون أصل والرد «انحفظ ✓» (والصورة الأصلية تضيع).
// الحين: فشل الرفع = ولا مستند ورد خطأ؛ فشل التسجيل = نحذف الملف اللي رفعناه (ما يبقى ملف يتيم).
type Store = { upload: (p: string, b: Uint8Array, o: Record<string, unknown>) => Promise<{ error: unknown }>; remove: (p: string[]) => Promise<{ error: unknown }> };
export type SaveAdmin = {
  from: (t: string) => { insert: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> };
  storage: { from: (b: string) => Store };
};
export async function saveDoc(admin: SaveAdmin, l: { user_id: string; workspace_id: string }, row: Record<string, unknown>, bytes: Uint8Array, type: string, id: string = crypto.randomUUID()) {
  const ext = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const path = `${l.workspace_id}/${id}.${ext}`;
  const st = admin.storage.from("docs");
  const up = await st.upload(path, bytes, { contentType: type, upsert: false });
  if (up.error) return { error: "ما قدرنا نحفظ الملف الأصلي، أرسله مرة ثانية" };
  const ins = await admin.from("documents").insert({ ...row, id, workspace_id: l.workspace_id, image_path: path, created_by: l.user_id, updated_by: l.user_id });
  if (ins.error) { try { await st.remove([path]); } catch (_) { /* يبقى في تقرير الملفات اليتيمة */ } return { error: ins.error.message }; }
  return { error: null };
}

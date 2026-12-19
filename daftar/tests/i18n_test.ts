// اختبارات دالة الترجمة (بدون إنترنت: الترجمة وهمية)
import { assertEquals } from "jsr:@std/assert@1";
import { BATCH, buildPack, type Deps, handle } from "../supabase/functions/i18n/handler.ts";
import { CATALOG, CATALOG_V } from "../supabase/functions/i18n/catalog.ts";

function mem(opts: { bad?: boolean; dropPh?: boolean } = {}) {
  const db = new Map<string, { data: Record<string, string> | null; started: string | null }>();
  const jobs: Promise<unknown>[] = [];
  let calls = 0;
  const deps: Deps = {
    async get(l, v) { return db.get(l + v) ?? null; },
    async lock(l, v) { db.set(l + v, { data: null, started: new Date().toISOString() }); return true; },
    async mark(l, v) { const r = db.get(l + v); if (r) r.started = new Date().toISOString(); },
    async save(l, v, data) { db.set(l + v, { data, started: null }); },
    async unlock(l, v) { const r = db.get(l + v); if (r && !r.data) db.delete(l + v); },
    async translate(_lang, items) {
      calls++;
      if (opts.bad) throw new Error("down");
      return items.map((s) => opts.dropPh ? "X" : "«" + s + "»");
    },
    background(p) { jobs.push(p); },
  };
  return { db, deps, jobs, calls: () => calls };
}
const req = (q: string) => new Request("http://x/?" + q);

Deno.test("لغة غير مدعومة ترجع 400", async () => {
  const m = mem();
  assertEquals((await handle(req("lang=xx"), m.deps)).status, 400);
  assertEquals((await handle(req("lang=../../etc"), m.deps)).status, 400);
});

Deno.test("أول طلب يبدأ الترجمة ويرجع 202، والطلب الثاني يرجع الملف", async () => {
  const m = mem();
  const r1 = await handle(req("lang=fr"), m.deps);
  assertEquals(r1.status, 202);
  // طلب ثاني والترجمة شغالة: ما تبدأ ترجمة ثانية
  const r1b = await handle(req("lang=fr"), m.deps);
  assertEquals(r1b.status, 202);
  await Promise.all(m.jobs);
  assertEquals(m.calls(), Math.ceil(CATALOG.length / BATCH));
  const r2 = await handle(req("lang=fr"), m.deps);
  assertEquals(r2.status, 200);
  const j = await r2.json();
  assertEquals(j.v, CATALOG_V);
  assertEquals(Object.keys(j.s).length, CATALOG.length);
  assertEquals(j.s[CATALOG[0]], "«" + CATALOG[0] + "»");
});

Deno.test("إذا فشلت الترجمة ما ينحفظ شي، والقفل ينفك", async () => {
  const m = mem({ bad: true });
  await handle(req("lang=de"), m.deps);
  await Promise.all(m.jobs);
  assertEquals(m.db.size, 0);
});

Deno.test("الترجمة اللي تضيّع {n} تنرفض ويبقى الأصل", async () => {
  const m = mem({ dropPh: true });
  const pack = await buildPack("Spanish", m.deps);
  const withPh = CATALOG.filter((s) => /\{\w+\}/.test(s));
  for (const s of withPh) assertEquals(pack[s], undefined);
  assertEquals(Object.keys(pack).length, CATALOG.length - withPh.length);
});

Deno.test("كل النصوص اللي فيها {n} لها مكان في القائمة", () => {
  assertEquals(CATALOG.includes("قبل {n} د"), true);
  assertEquals(new Set(CATALOG).size, CATALOG.length);
});

Deno.test("ترجمة ناقصة تكمل نفسها بالخلفية", async () => {
  const m = mem();
  const partial: Record<string, string> = {};
  CATALOG.slice(5).forEach((s) => partial[s] = "x");
  await m.deps.save("hi", CATALOG_V, partial);
  const r = await handle(req("lang=hi"), m.deps);
  assertEquals(r.status, 200);
  assertEquals(Object.keys((await r.json()).s).length, CATALOG.length - 5);
  await Promise.all(m.jobs);
  assertEquals(m.calls(), 1);
  const r2 = await handle(req("lang=hi"), m.deps);
  assertEquals(Object.keys((await r2.json()).s).length, CATALOG.length);
});

// ترجمة واجهة Bills Center لأي لغة: أول مرة تنترجم وتنحفظ، وبعدها تنرجع من القاعدة مباشرة
import { CATALOG, CATALOG_EN, CATALOG_V } from "./catalog.ts";

const EN = new Map(CATALOG.map((s, i) => [s, CATALOG_EN[i] || ""]));

// أسماء اللغات اللي نقبلها (ISO 639-1)، عشان ما أحد يطلب ترجمات عشوائية تكلفنا
export const LANGS: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", pt: "Portuguese (Brazil)", it: "Italian", nl: "Dutch", tr: "Turkish",
  ru: "Russian", uk: "Ukrainian", pl: "Polish", ro: "Romanian", el: "Greek", sv: "Swedish", no: "Norwegian", da: "Danish", fi: "Finnish",
  cs: "Czech", sk: "Slovak", hu: "Hungarian", bg: "Bulgarian", hr: "Croatian", sr: "Serbian", sl: "Slovenian", lt: "Lithuanian",
  lv: "Latvian", et: "Estonian", fa: "Persian", ur: "Urdu", hi: "Hindi", bn: "Bengali", pa: "Punjabi", ta: "Tamil", te: "Telugu",
  mr: "Marathi", gu: "Gujarati", kn: "Kannada", ml: "Malayalam", ne: "Nepali", si: "Sinhala", zh: "Simplified Chinese",
  ja: "Japanese", ko: "Korean", id: "Indonesian", ms: "Malay", th: "Thai", vi: "Vietnamese", tl: "Filipino", my: "Burmese",
  km: "Khmer", sw: "Swahili", am: "Amharic", ha: "Hausa", yo: "Yoruba", ig: "Igbo", zu: "Zulu", xh: "Xhosa", af: "Afrikaans",
  so: "Somali", he: "Hebrew", az: "Azerbaijani", kk: "Kazakh", uz: "Uzbek", ka: "Georgian", hy: "Armenian", sq: "Albanian",
  mk: "Macedonian", bs: "Bosnian", is: "Icelandic", ga: "Irish", ps: "Pashto", ku: "Kurdish (Kurmanji)", ckb: "Central Kurdish (Sorani)",
  mn: "Mongolian", lo: "Lao", rw: "Kinyarwanda", mg: "Malagasy", ca: "Catalan", eu: "Basque", gl: "Galician",
};

export type Deps = {
  get(lang: string, v: string): Promise<{ data: Record<string, string> | null; started: string | null } | null>;
  lock(lang: string, v: string): Promise<boolean>;
  mark(lang: string, v: string): Promise<void>;
  save(lang: string, v: string, data: Record<string, string>): Promise<void>;
  unlock(lang: string, v: string): Promise<void>;
  translate(language: string, items: string[]): Promise<string[]>;
  background(p: Promise<unknown>): void;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache } });

export const BATCH = 60;

// يترجم القائمة كلها على دفعات متوازية؛ أي نص يرجع غلط يبقى بالأصل بدل ما يخرب الشاشة
export async function buildPack(language: string, deps: Deps, items: string[] = CATALOG): Promise<Record<string, string>> {
  const chunks: string[][] = [];
  for (let i = 0; i < items.length; i += BATCH) chunks.push(items.slice(i, i + BATCH));
  const out: Record<string, string> = {};
  const results = await Promise.all(chunks.map(async (c) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await deps.translate(language, c);
        if (Array.isArray(r) && r.length === c.length) return r;
      } catch (_e) { /* نعيد مرة */ }
    }
    return c.map(() => "");
  }));
  chunks.forEach((c, i) => c.forEach((s, j) => {
    const t = (results[i][j] || "").trim();
    // نتأكد إن المتغيرات مثل {n} ما ضاعت
    const ph = (s.match(/\{\w+\}/g) || []).every((p) => t.includes(p));
    if (t && ph) out[s] = t;
  }));
  return out;
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "GET") return json({ error: "GET only" }, 405);
  const u = new URL(req.url);
  const lang = (u.searchParams.get("lang") || "").toLowerCase();
  if (u.searchParams.has("list")) return json({ v: CATALOG_V, langs: LANGS }, 200, "public, max-age=3600");
  if (!LANGS[lang]) return json({ error: "unsupported language" }, 400);
  const row = await deps.get(lang, CATALOG_V);
  if (row && row.data) {
    // ترجمة ناقصة (دفعة فشلت): نكمل الناقص بالخلفية، والمستخدم ياخذ الموجود الحين
    const missing = CATALOG.filter((s) => !row.data![s]);
    const busy = row.started && Date.now() - new Date(row.started).getTime() < 5 * 60e3;
    if (missing.length && !busy) {
      await deps.mark(lang, CATALOG_V);
      const fill = buildPack(LANGS[lang], deps, missing).then((add) => deps.save(lang, CATALOG_V, { ...row.data, ...add }));
      if (u.searchParams.has("wait")) { await fill.catch(() => {}); const r2 = await deps.get(lang, CATALOG_V); return json({ v: CATALOG_V, lang, s: (r2 && r2.data) || row.data }); }
      deps.background(fill.catch(() => {}));
    }
    return json({ v: CATALOG_V, lang, s: row.data }, 200, missing.length ? "no-store" : "public, max-age=86400");
  }
  // أحد ثاني قاعد يترجمها الحين
  if (row && row.started && Date.now() - new Date(row.started).getTime() < 5 * 60e3) return json({ v: CATALOG_V, lang, preparing: true }, 202);
  if (!(await deps.lock(lang, CATALOG_V))) return json({ v: CATALOG_V, lang, preparing: true }, 202);
  const job = buildPack(LANGS[lang], deps)
    .then((data) => Object.keys(data).length > CATALOG.length * 0.8 ? deps.save(lang, CATALOG_V, data) : deps.unlock(lang, CATALOG_V))
    .catch(() => deps.unlock(lang, CATALOG_V));
  if (u.searchParams.has("wait")) { await job; const r2 = await deps.get(lang, CATALOG_V); if (r2 && r2.data) return json({ v: CATALOG_V, lang, s: r2.data }); return json({ error: "failed" }, 500); }
  deps.background(job);
  return json({ v: CATALOG_V, lang, preparing: true }, 202);
}

export function prompt(language: string, items: string[]) {
  return `You are localizing the user interface of Bills Center, a mobile app where people photograph invoices, utility bills (electricity, water), rental contracts, receipts and warranties; the app reads them with AI and organizes them by service, property and unit, with staff permissions, alerts and exports for accountants.

Each item is a pair [Gulf Arabic source, reviewed English reference]. The Arabic is the original (casual, friendly); use the English to resolve ambiguity (short words and fragments). Translate each item into natural, friendly, concise ${language} as a native app would say it. Rules:
- Keep placeholders like {n} exactly as they are.
- Keep the brand "Bills Center" and product names (Excel, CSV, ZIP, QR, PDF, WhatsApp, QuickBooks, Zoho, Xero, Safari, Chrome, Edge, Google Play, Supabase, Amazon, Claude, Anthropic) unchanged.
- Keep emojis, symbols, arrows and punctuation like «» → ✓ in sensible places for ${language}.
- Short labels stay short (buttons, tabs). Fragments that start or end mid-sentence stay fragments.
- Arabic currency abbreviations like ر.ع (Omani rial) become the ISO code (OMR, SAR, AED, BHD, KWD, QAR).
- Return a JSON object {"t": [...]} where t holds exactly ${items.length} translated strings, in the same order.

${JSON.stringify(items.map((s) => [s, EN.get(s) || ""]))}`;
}

// ملف مجمّع تلقائياً من supabase/functions — لا تعدّله يدوياً

// ===== supabase/functions/extract/lib.ts =====
// منطق قراءة المستندات: التعليمات، شكل النتيجة، وتحويلها لحقول قاعدة البيانات.
// بدون أي اعتماد على Deno أو الشبكة، عشان يسهل اختباره.

export const KINDS = ["invoice", "electricity", "water", "receipt", "lease", "lease_cancel"] as const;

export const PROMPT = [
  "You are reading a phone photo (or PDF) of ONE financial document, usually from Oman, Saudi Arabia or the UAE. First decide doc_type:",
  '- "electricity": an electricity bill (فاتورة كهرباء; e.g. Nama / MEDC, Mazoon, Majan, Tanweer, Dhofar Power in Oman; SEC in Saudi; DEWA, ADDC, SEWA in the UAE).',
  '- "water": a water bill (فاتورة مياه; e.g. Nama Water / Diam, Haya, PAEW; NWC in Saudi).',
  '- "receipt": a payment receipt. Either for a utility bill (Account No, Bill Number, Paid Amount) or a rent receipt (سند قبض إيجار: tenant name, amount, period).',
  '- "lease": a tenancy / rent agreement (عقد إيجار, Tenancy Agreement, Ejar contract).',
  '- "lease_cancel": a lease cancellation certificate (شهادة إلغاء عقد إيجار).',
  '- "invoice": any other purchase invoice, tax invoice, receipt or bill.',
  'Every field is a string: use "" for anything not present or not readable. Convert Arabic-Indic digits to Western digits.',
  "Dates are YYYY-MM-DD (Gregorian; convert Hijri if only Hijri is printed). Printed dates in the Gulf are usually day-first. Months are YYYY-MM.",
  'Amounts are plain digit strings with a dot for decimals, e.g. "12.500". No currency text, no thousands separators.',
  "currency: OMR, SAR, AED, BHD, KWD, QAR or USD as printed (Omani documents with 3 decimals and بيسة/ر.ع are OMR).",
  "",
  'For "invoice": invoice_no; date; vendor = seller name; description (max 80 chars, Arabic if the invoice is Arabic, start with vendor name);',
  "  amount = FINAL total payable including VAT; vat_amount = VAT/ضريبة القيمة المضافة amount; vat_no = seller VAT/tax number (الرقم الضريبي);",
  "  warranty_months = warranty period in months if a warranty/ضمان is printed (e.g. 'ضمان سنتين' -> 24).",
  'For "electricity" / "water": invoice_no = Bill No. (رقم الفاتورة); account_no = Account No. (رقم الحساب); consumer_no = Consumer/Premise No. (رقم المشترك);',
  '  bill_month = the "Bill Month / فاتورة شهر" as YYYY-MM; date = Bill Date;',
  '  current_month_dues = "Total Current Month Dues / إجمالي مستحقات الشهر الحالي" ONLY (never the total payable, never previous outstanding);',
  "  total_payable = total payable amount; property = the address / flat / shop line; vendor = company name.",
  'For a utility "receipt": service = "electricity" or "water"; invoice_no = receipt number; bill_no = the Bill Number being paid; account_no = the Account No; paid_amount; date = payment date.',
  'For a rent "receipt" (سند قبض): service = "rent"; invoice_no = receipt number; tenant = received from (استلمنا من); paid_amount; date;',
  "  period = the rent month(s) as YYYY-MM if written; contract_no if written; property if written.",
  'For "lease": contract_no = the contract number (e.g. the red "No." on Omani municipality forms, or the Ejar contract number); landlord; tenant;',
  "  property = flat/shop no, building no, area; start_date; end_date; monthly_rent (if only a yearly rent is shown, divide by 12);",
  "  account_no = the electricity account number written on the contract, if any.",
  'For "lease_cancel": contract_no = "رقم نموذج العقد" (NOT رقم الحفظ and NOT رقم الطلب); landlord; tenant; property; start_date and end_date of the cancelled contract;',
  '  cancel_date = تاريخ إلغاء العقد; monthly_rent if visible, else "".',
  "",
  "confidence: 0 to 1 for the key fields of this doc_type. issues: short Arabic notes about anything unclear (empty if all clear).",
  "not_invoice: true only if the image is none of the above.",
].join("\n");

const S = { type: "string" } as const;
const FIELDS = [
  "invoice_no", "date", "vendor", "description", "amount", "vat_amount", "vat_no", "warranty_months", "currency",
  "account_no", "consumer_no", "bill_month", "current_month_dues", "total_payable",
  "bill_no", "service", "paid_amount", "period",
  "contract_no", "landlord", "tenant", "property", "start_date", "end_date", "monthly_rent", "cancel_date",
] as const;

export const SCHEMA = {
  type: "object",
  properties: {
    doc_type: { type: "string", enum: [...KINDS] },
    ...Object.fromEntries(FIELDS.map((f) => [f, S])),
    confidence: { type: "number" },
    issues: { type: "array", items: { type: "string" } },
    not_invoice: { type: "boolean" },
  },
  required: ["doc_type", ...FIELDS, "confidence", "issues", "not_invoice"],
  additionalProperties: false,
};

export type Raw = { doc_type: string; confidence: number; issues: string[]; not_invoice: boolean } & Record<string, unknown>;

export type Doc = {
  kind: string;
  doc_no: string | null; doc_date: string | null; bill_month: string | null;
  description: string | null; party: string | null;
  amount: number | null; currency: string; vat_amount: number | null; vat_no: string | null;
  account_no: string | null; consumer_no: string | null; total_payable: number | null;
  ref_no: string | null; service: string | null; paid_amount: number | null;
  contract_no: string | null; landlord: string | null; tenant: string | null; property_text: string | null;
  start_date: string | null; end_date: string | null; monthly_rent: number | null; cancel_date: string | null;
  warranty_until: string | null;
  note: string | null;
  review_reasons: string[];
};

const CUR = ["OMR", "SAR", "AED", "BHD", "KWD", "QAR", "USD"];
const DEC: Record<string, number> = { OMR: 3, BHD: 3, KWD: 3 };

export function latin(s: unknown): string {
  return String(s ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

export function str(v: unknown, n = 120): string | null {
  const t = latin(v).trim();
  return t ? t.slice(0, n) : null;
}

export function num(v: unknown, dec = 3): number | null {
  if (typeof v === "number") return isFinite(v) ? round(v, dec) : null;
  const t = latin(v).replace(/٫/g, ".").replace(/[,٬\s]/g, "").replace(/[^0-9.\-]/g, "");
  if (!t) return null;
  const n = parseFloat(t);
  return isFinite(n) ? round(n, dec) : null;
}

function round(n: number, dec: number) {
  const f = 10 ** dec;
  return Math.round(n * f) / f;
}

export function cleanDate(v: unknown): string | null {
  const m = latin(v).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// يرجع أول يوم في الشهر: YYYY-MM-01
export function cleanMonth(v: unknown): string | null {
  let t = latin(v).trim();
  let k = t.match(/^(\d{2})[\/-]?(\d{4})$/);
  if (k) t = `${k[2]}-${k[1]}`;
  k = t.match(/^(\d{4})(\d{2})$/);
  if (k) t = `${k[1]}-${k[2]}`;
  const m = t.match(/^(\d{4})-(\d{1,2})/);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1990 || +m[1] > 2100) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-01`;
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

const KIND_AR: Record<string, string> = { electricity: "كهرباء", water: "ماء" };

export function blank(): Doc {
  return {
    kind: "invoice", doc_no: null, doc_date: null, bill_month: null, description: null, party: null,
    amount: null, currency: "OMR", vat_amount: null, vat_no: null, account_no: null, consumer_no: null, total_payable: null,
    ref_no: null, service: null, paid_amount: null, contract_no: null, landlord: null, tenant: null, property_text: null,
    start_date: null, end_date: null, monthly_rent: null, cancel_date: null, warranty_until: null, note: null, review_reasons: [],
  };
}

// يحوّل نتيجة القراءة إلى حقول جاهزة للحفظ، مع أسباب المراجعة
export function toDoc(x: Raw): Doc {
  const d = blank();
  const why: string[] = [];
  d.kind = (KINDS as readonly string[]).includes(x.doc_type) ? x.doc_type : "invoice";
  const cur = String(x.currency || "").toUpperCase().trim();
  d.currency = CUR.includes(cur) ? cur : "OMR";
  const dec = DEC[d.currency] ?? 2;
  const n = (v: unknown) => num(v, dec);
  if (x.not_invoice) why.push("قد لا يكون مستند مالي");

  if (d.kind === "invoice") {
    d.doc_no = str(x.invoice_no, 60);
    d.doc_date = cleanDate(x.date);
    d.party = str(x.vendor, 120);
    d.description = str(x.description, 160) ?? d.party;
    d.amount = n(x.amount);
    d.vat_amount = n(x.vat_amount);
    d.vat_no = str(x.vat_no, 30);
    const wm = num(x.warranty_months, 0);
    if (wm && wm > 0 && wm <= 120 && d.doc_date) d.warranty_until = addMonths(d.doc_date, wm);
    if (!d.doc_no) why.push("رقم الفاتورة غير موجود");
    if (!d.doc_date) why.push("التاريخ غير مقروء");
    if (d.amount == null) why.push("المبلغ غير مقروء");
  } else if (d.kind === "electricity" || d.kind === "water") {
    d.doc_no = str(x.invoice_no, 60) ?? str(x.bill_no, 60);
    d.account_no = str(x.account_no, 40);
    d.consumer_no = str(x.consumer_no, 40);
    d.bill_month = cleanMonth(x.bill_month);
    d.amount = n(x.current_month_dues);
    d.total_payable = n(x.total_payable);
    d.property_text = str(x.property, 160);
    d.party = str(x.vendor, 120);
    d.doc_date = d.bill_month ?? cleanDate(x.date);
    d.description = ["فاتورة " + KIND_AR[d.kind], d.account_no && "حساب " + d.account_no, d.party].filter(Boolean).join(" – ");
    if (d.total_payable != null && d.amount != null && Math.abs(d.total_payable - d.amount) > 0.0005) {
      d.note = `إجمالي المستحقات في الفاتورة ${d.total_payable.toFixed(dec)} (يشمل متأخرات ${(d.total_payable - d.amount).toFixed(dec)}). المحسوب مستحقات الشهر الحالي فقط.`;
    }
    if (!d.doc_no) why.push("رقم الفاتورة غير موجود");
    if (!d.account_no && !d.consumer_no) why.push("رقم الحساب غير مقروء");
    if (!d.bill_month) why.push("شهر الفاتورة غير مقروء");
    if (d.amount == null) why.push("مستحقات الشهر الحالي غير مقروءة");
  } else if (d.kind === "receipt") {
    const svc = String(x.service || "").toLowerCase();
    d.service = svc.includes("rent") ? "rent" : svc.includes("water") ? "water" : svc.includes("elec") ? "electricity" : null;
    d.doc_no = str(x.invoice_no, 60);
    d.doc_date = cleanDate(x.date);
    d.paid_amount = n(x.paid_amount);
    if (d.service === "rent") {
      d.tenant = str(x.tenant, 120);
      d.contract_no = str(x.contract_no, 40);
      d.property_text = str(x.property, 160);
      d.bill_month = cleanMonth(x.period);
      d.description = ["سند قبض إيجار", d.tenant && "من " + d.tenant].filter(Boolean).join(" ");
      if (!d.tenant && !d.contract_no) why.push("اسم المستأجر غير مقروء");
    } else {
      d.ref_no = str(x.bill_no, 60);
      d.account_no = str(x.account_no, 40);
      d.description = ["سند دفع", d.service && KIND_AR[d.service], d.account_no && "حساب " + d.account_no, d.ref_no && "فاتورة " + d.ref_no]
        .filter(Boolean).join(" – ");
      if (!d.ref_no && !d.account_no) why.push("رقم الفاتورة ورقم الحساب غير مقروءين");
    }
    if (d.paid_amount == null) why.push("المبلغ المدفوع غير مقروء");
  } else if (d.kind === "lease" || d.kind === "lease_cancel") {
    d.contract_no = str(x.contract_no, 40);
    d.landlord = str(x.landlord, 120);
    d.tenant = str(x.tenant, 120);
    d.property_text = str(x.property, 160);
    d.start_date = cleanDate(x.start_date);
    d.end_date = cleanDate(x.end_date);
    d.monthly_rent = n(x.monthly_rent);
    if (d.kind === "lease") {
      d.account_no = str(x.account_no, 40);
      d.description = ["عقد إيجار", d.contract_no && "رقم " + d.contract_no, d.property_text, d.tenant && "المستأجر: " + d.tenant]
        .filter(Boolean).join(" – ");
      if (!d.contract_no) why.push("رقم العقد غير مقروء");
      if (!d.start_date || !d.end_date) why.push("مدة العقد غير مقروءة");
      if (d.monthly_rent == null) why.push("الإيجار الشهري غير مقروء");
    } else {
      d.cancel_date = cleanDate(x.cancel_date);
      d.description = ["إلغاء عقد إيجار", d.contract_no && "رقم " + d.contract_no, d.tenant && "المستأجر: " + d.tenant]
        .filter(Boolean).join(" – ");
      if (!d.contract_no) why.push("رقم العقد غير مقروء");
      if (!d.cancel_date) why.push("تاريخ الإلغاء غير مقروء");
    }
  }
  if (typeof x.confidence !== "number" || x.confidence < 0.8) why.push("ثقة القراءة منخفضة");
  for (const t of (x.issues || []).slice(0, 3)) if (t) why.push(String(t).slice(0, 60));
  d.review_reasons = [...new Set(why)];
  return d;
}

// قراءة رمز QR في الفواتير الإلكترونية (صيغة TLV بترميز Base64)
export function parseZatcaQr(text: string): Doc | null {
  let bytes: Uint8Array;
  try {
    const bin = atob(text.trim());
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const tags: Record<number, string> = {};
  const dec = new TextDecoder();
  let i = 0;
  while (i + 2 <= bytes.length) {
    const tag = bytes[i], len = bytes[i + 1];
    if (tag < 1 || tag > 9 || i + 2 + len > bytes.length) return null;
    if (tag <= 5) tags[tag] = dec.decode(bytes.slice(i + 2, i + 2 + len));
    i += 2 + len;
  }
  if (!tags[1] || !tags[2] || !tags[4] || !/^3\d{14}$/.test(tags[2])) return null;
  const d = blank();
  d.kind = "invoice";
  d.currency = "SAR";
  d.party = str(tags[1], 120);
  d.description = d.party;
  d.vat_no = tags[2];
  d.doc_date = cleanDate((tags[3] || "").slice(0, 10));
  d.amount = num(tags[4], 2);
  d.vat_amount = num(tags[5], 2);
  if (!d.doc_date) d.review_reasons.push("التاريخ غير مقروء");
  d.review_reasons.push("رقم الفاتورة غير موجود في رمز QR");
  return d;
}

// تحتاج قراءة ثانية بالنموذج الأقوى؟
export function needsSecondPass(d: Doc): boolean {
  return d.review_reasons.length > 0;
}

// ===== supabase/functions/whatsapp/handler.ts =====
// واتساب: المستخدم يرسل صورة الفاتورة لرقم Bills Center، وتنحفظ في مساحته.
// الربط: من التطبيق ياخذ رمز من 6 أرقام ويرسله للرقم.

export type Link = { user_id: string; workspace_id: string };
export type Deps = {
  verifyToken: string;
  checkSignature: (raw: string, sig: string | null) => Promise<boolean>;
  seen: (msgId: string) => Promise<boolean>;                    // true لو انعالجت قبل
  claim: (phone: string, code: string) => Promise<string | null>;
  link: (phone: string) => Promise<Link | null>;
  fetchMedia: (mediaId: string) => Promise<{ bytes: Uint8Array; type: string }>;
  dupByHash: (ws: string, hash: string) => Promise<string | null>;
  consume: (l: Link, key: string) => Promise<{ error: string | null }>;
  readDoc: (model: "fast" | "strong", media: { type: string; data: string }, prompt: string, schema: unknown) => Promise<string>;
  save: (l: Link, row: Record<string, unknown>, bytes: Uint8Array, type: string) => Promise<{ error: string | null }>;
  reply: (phone: string, text: string) => Promise<void>;
  background?: (p: Promise<unknown>) => void;
};

const log = (ev: Record<string, unknown>) => console.log(JSON.stringify({ fn: "whatsapp", at: new Date().toISOString(), ...ev }));
const WA_KIND: Record<string, string> = { invoice: "فاتورة", electricity: "فاتورة كهرباء", water: "فاتورة ماء", receipt: "سند", lease: "عقد إيجار", lease_cancel: "إلغاء عقد" };
const MEDIA = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

export async function sha256hex(b: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", b);
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
}
function b64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

type WaMsg = { id: string; from: string; type: string; text?: { body: string }; image?: { id: string; mime_type?: string; caption?: string }; document?: { id: string; mime_type?: string; caption?: string } };

export async function processMessage(m: WaMsg, d: Deps) {
  const phone = String(m.from || "").replace(/\D/g, "");
  if (!phone || await d.seen(m.id)) return;
  if (m.type === "text") {
    const code = (String(m.text?.body || "").replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).match(/\b(\d{6})\b/) || [])[1];
    if (code) {
      const ws = await d.claim(phone, code);
      return d.reply(phone, ws ? "تم ربط رقمك بـ Bills Center ✓\nالحين أرسل صورة أي فاتورة أو عقد أو سند، وبنحفظها لك." : "الرمز غير صحيح أو انتهى. خذ رمز جديد من التطبيق: المزيد ← واتساب.");
    }
    const l = await d.link(phone);
    return d.reply(phone, l ? "أرسل صورة الفاتورة أو ملف PDF، وبنقرأها ونحفظها في Bills Center.\nتقدر تكتب اسم الخدمة مع الصورة (مثل: صيانة) وتنحفظ تحتها." : "أهلاً 👋 عشان تستخدم Bills Center من واتساب، افتح التطبيق ← المزيد ← واتساب، وأرسل لي الرمز اللي يطلع لك.");
  }
  const media = m.image || m.document;
  if (!media) return d.reply(phone, "أرسل صورة أو ملف PDF فقط.");
  const l = await d.link(phone);
  if (!l) return d.reply(phone, "رقمك مو مربوط بعد. افتح التطبيق ← المزيد ← واتساب، وأرسل لي الرمز.");
  try {
    const f = await d.fetchMedia(media.id);
    const type = (f.type || media.mime_type || "").split(";")[0];
    if (!MEDIA.includes(type)) return d.reply(phone, "نوع الملف غير مدعوم. أرسل صورة JPG أو PNG أو ملف PDF.");
    if (f.bytes.length > 5_500_000) return d.reply(phone, "الملف كبير (الحد 5 ميجا).");
    const hash = await sha256hex(f.bytes);
    if (await d.dupByHash(l.workspace_id, hash)) return d.reply(phone, "⚠️ هذي نفس الصورة انرفعت قبل، ما حفظتها مرة ثانية.");
    const q = await d.consume(l, "img|" + hash);
    if (q.error) return d.reply(phone, "⚠️ " + q.error);
    const mm = { type, data: b64(f.bytes) };
    let doc = toDoc(JSON.parse(await d.readDoc("fast", mm, PROMPT, SCHEMA)) as Raw);
    if (needsSecondPass(doc)) {
      try {
        const doc2 = toDoc(JSON.parse(await d.readDoc("strong", mm, PROMPT, SCHEMA)) as Raw);
        if (doc2.review_reasons.length <= doc.review_reasons.length) doc = doc2;
      } catch (_) { /* نكتفي بالأولى */ }
    }
    const row: Record<string, unknown> = { ...doc, img_hash: hash, source: "ai", extracted: { via: "whatsapp" } };
    // النص المكتوب مع الصورة (مثل اسم الخدمة: «صيانة») ينحفظ كملاحظة، وقاعدة البيانات تصنّف المستند حسبه
    const caption = String(media.caption || "").trim().slice(0, 500);
    if (caption) row.note = caption;
    delete row.needs_review;
    const s = await d.save(l, row, f.bytes, type);
    if (s.error) return d.reply(phone, "⚠️ ما انحفظ: " + s.error);
    const amt = doc.kind === "receipt" ? doc.paid_amount : doc.amount;
    log({ ev: "saved", ws: l.workspace_id, kind: doc.kind });
    return d.reply(phone, `انحفظ ✓ ${WA_KIND[doc.kind] || "مستند"}${doc.description ? "\n" + doc.description : ""}${amt != null ? `\nالمبلغ: ${amt} ${doc.currency}` : ""}` +
      (doc.review_reasons.length ? `\nيحتاج مراجعة: ${doc.review_reasons.join("، ")}` : ""));
  } catch (e) {
    log({ ev: "fail", msg: String((e as Error).message || e).slice(0, 200) });
    return d.reply(phone, "صار خطأ في القراءة، جرّب ترسلها مرة ثانية بعد شوي.");
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && d.verifyToken && url.searchParams.get("hub.verify_token") === d.verifyToken) {
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const raw = await req.text();
  if (!(await d.checkSignature(raw, req.headers.get("x-hub-signature-256")))) return new Response("bad signature", { status: 401 });
  let body: { entry?: Array<{ changes?: Array<{ value?: { messages?: WaMsg[] } }> }> };
  try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const msgs = (body.entry || []).flatMap((e) => (e.changes || []).flatMap((c) => c.value?.messages || [])).slice(0, 20);
  const work = (async () => { for (const m of msgs) await processMessage(m, d).catch((e) => log({ ev: "fail", msg: String(e).slice(0, 200) })); })();
  // نرد على Meta بسرعة ونكمل الشغل بالخلفية
  if (d.background) d.background(work); else await work;
  return new Response("ok", { status: 200 });
}

// ===== supabase/functions/whatsapp/index.ts =====
// دالة واتساب على Supabase Edge Functions (Meta WhatsApp Cloud API)
// الأسرار المطلوبة: WA_TOKEN, WA_PHONE_ID, WA_VERIFY_TOKEN, WA_APP_SECRET, ANTHROPIC_API_KEY
// لازم إيقاف Verify JWT لهذي الدالة (Meta ما ترسل مفتاح Supabase)، والتحقق يكون بتوقيع Meta.
import Anthropic from "npm:@anthropic-ai/sdk@1.19.0";
import { createClient } from "npm:@supabase/supabase-js@2.99.3";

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

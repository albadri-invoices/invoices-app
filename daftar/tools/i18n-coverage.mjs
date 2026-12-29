// P0.5: تغطية الترجمة: كل نص في catalog.json لازم يكون مترجم في en.json (اللغة الثانية الأساسية)، وعد التغطية لباقي اللغات
import fs from 'node:fs';
const dir = new URL('../web/i18n/', import.meta.url);
const cat = JSON.parse(fs.readFileSync(new URL('catalog.json', dir)));
const keys = cat.s; // catalog.json = { v: نسخة الكتالوج, s: [النصوص العربية] }
const out = { catalog: keys.length, langs: {} };
let bad = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'catalog.json')) {
  const j = JSON.parse(fs.readFileSync(new URL(f, dir)));
  const t = j.s || {};
  if (j.v !== cat.v) { console.log(`STALE ${f}: v=${j.v} catalog=${cat.v}`); if (f === 'en.json') bad++; }
  const miss = keys.filter((k) => !(k in t) || t[k] == null || t[k] === '');
  out.langs[f.replace('.json', '')] = { translated: keys.length - miss.length, missing: miss.length, sample_missing: miss.slice(0, 5) };
  if (f === 'en.json' && miss.length) bad = miss.length;
}
console.log(JSON.stringify(out, null, 1));
console.log(bad ? `I18N_EN_MISSING ${bad}` : 'I18N_EN_COMPLETE');
process.exit(bad ? 1 : 0);

// يجمع كل نصوص الواجهة (المكتوبة بالعربي) في قائمة وحدة، ويحدّث رقم نسختها.
// شغّله بعد أي تعديل على النصوص:  cd daftar/tools && npm i && node i18n-catalog.mjs
import fs from 'fs';
import vm from 'vm';
import crypto from 'crypto';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const ROOT = new URL('..', import.meta.url).pathname;
const W = ROOT + 'web/';
const AR = /[\u0621-\u064A]/;
const set = new Set();
const add = s => { s = String(s).trim(); if (s && AR.test(s)) set.add(s); };

// 1) كل T("...") في الكود
function fromJs(code) {
  const ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script' });
  walk.full(ast, n => {
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'T' && n.arguments[0]) {
      const a = n.arguments[0];
      if (a.type === 'Literal' && typeof a.value === 'string') add(a.value);
      if (a.type === 'ConditionalExpression') for (const b of [a.consequent, a.alternate]) if (b.type === 'Literal') add(b.value);
    }
  });
}
fromJs(fs.readFileSync(W + 'app.js', 'utf8'));

// 2) الأسعار والأسئلة الشائعة
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(W + 'faq.js', 'utf8'), ctx);
for (const p of ctx.window.DAFTAR_PLANS || []) { add(p.name); add(p.note); }
for (const f of ctx.window.DAFTAR_FAQ || []) { add(f.g); add(f.q); add(f.a); }

// 3) الصفحات الثابتة
for (const f of ['about.html', 'privacy.html', 'index.html']) {
  let h = fs.readFileSync(W + f, 'utf8');
  for (const m of h.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)) { try { fromJs(m[1]); } catch (e) { /* مو كود عادي */ } }
  h = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<!--[\s\S]*?-->/g, ' ');
  for (const m of h.matchAll(/(?:placeholder|title|aria-label|content)="([^"]*)"/g)) add(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  for (const m of h.matchAll(/<title>([^<]*)<\/title>/g)) add(m[1]);
  for (const part of h.split(/<[^>]+>/)) add(part.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
}

const list = [...set].sort();
const V = crypto.createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 10);
fs.mkdirSync(W + 'i18n', { recursive: true });
fs.writeFileSync(W + 'i18n/catalog.json', JSON.stringify({ v: V, s: list }, null, 1));
const i18n = fs.readFileSync(W + 'i18n.js', 'utf8').replace(/var V = '[^']*';/, `var V = '${V}';`);
fs.writeFileSync(W + 'i18n.js', i18n);
// الترجمة الإنجليزية المراجعة: مرجع للغات الثانية، وتنحفظ كملف جاهز
let en = {}; try { en = JSON.parse(fs.readFileSync(W + 'i18n/en.json', 'utf8')).s || {}; } catch (e) {}
const missing = list.filter(s => !en[s]);
fs.writeFileSync(W + 'i18n/en.json', JSON.stringify({ v: V, s: Object.fromEntries(list.filter(s => en[s]).map(s => [s, en[s]])) }));
fs.writeFileSync(ROOT + 'supabase/functions/i18n/catalog.ts',
  '// مولّد تلقائياً من tools/i18n-catalog.mjs — لا تعدّله يدوياً\n' +
  `export const CATALOG_V = ${JSON.stringify(V)};\nexport const CATALOG: string[] = ${JSON.stringify(list)};\n` +
  `export const CATALOG_EN: string[] = ${JSON.stringify(list.map(s => en[s] || ''))};\n`);
if (missing.length) console.log('missing English for', missing.length, JSON.stringify(missing.slice(0, 20)));
console.log('strings', list.length, 'chars', list.join('').length, 'v', V);

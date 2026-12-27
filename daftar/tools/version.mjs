#!/usr/bin/env node
// إصدار واحد لكل ملفات التطبيق: index.html و about.html و privacy.html (?v=) و sw.js (اسم الذاكرة وقائمة الملفات) و app.js (APP_VER)
// node tools/version.mjs check        يتأكد إن كل شي نفس الإصدار وإن كل ملف في قائمة الذاكرة موجود
// node tools/version.mjs set 5.3.2    يغيّر الإصدار في كل مكان
import fs from 'node:fs';
import path from 'node:path';
const WEB = process.env.WEB_DIR || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../web');
const [cmd, ver] = process.argv.slice(2);
const HTML = ['index.html', 'about.html', 'privacy.html'];
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
const write = (f, s) => fs.writeFileSync(path.join(WEB, f), s);
if (cmd === 'set') {
  if (!/^\d+\.\d+\.\d+$/.test(ver || '')) { console.error('usage: set X.Y.Z'); process.exit(2); }
  for (const f of HTML) write(f, read(f).replace(/\?v=\d+\.\d+\.\d+/g, '?v=' + ver));
  write('sw.js', read('sw.js').replace(/const V = '[^']+'/, `const V = '${ver}'`));
  write('app.js', read('app.js').replace(/const APP_VER = '[^']+'/, `const APP_VER = '${ver}'`));
}
const found = new Map(); const add = (where, v) => found.set(where, v);
for (const f of HTML) for (const m of read(f).matchAll(/\b([\w./-]+\.(?:js|css))\?v=(\d+\.\d+\.\d+)/g)) add(`${f}:${m[1]}`, m[2]);
const sw = read('sw.js'); const swV = (sw.match(/const V = '([^']+)'/) || [])[1]; add('sw.js:V', swV);
const appV = (read('app.js').match(/const APP_VER = '([^']+)'/) || [])[1]; add('app.js:APP_VER', appV);
const vs = new Set(found.values());
const errs = [];
if (vs.size !== 1 || vs.has(undefined)) errs.push('إصدارات مختلفة: ' + JSON.stringify(Object.fromEntries(found)));
// كل ملف يطلبه index.html لازم يكون في قائمة الذاكرة بنفس الرابط (عشان يفتح بدون إنترنت)
const shell = eval((sw.match(/const SHELL = (\[[\s\S]*?\]);/) || [])[1].replace(/\$\{V\}/g, swV).replace(/`/g, "'"));
for (const m of read('index.html').matchAll(/(?:href|src)=["']([\w./-]+\.(?:js|css)(?:\?v=[\d.]+)?)["']/g)) if (!shell.includes(m[1])) errs.push(`index.html يطلب ${m[1]} وهو مو في ذاكرة sw.js`);
for (const m of read('index.html').matchAll(/s\.src = '([^']+)'/g)) if (!shell.includes(m[1])) errs.push(`index.html يطلب ${m[1]} وهو مو في ذاكرة sw.js`);
for (const f of shell) if (f !== './' && !fs.existsSync(path.join(WEB, f.split('?')[0]))) errs.push(`ملف في ذاكرة sw.js مو موجود: ${f}`);
if (errs.length) { console.log('VERSION_CHECK_FAILED\n' + errs.join('\n')); process.exit(1); }
console.log(`VERSION_OK ${[...vs][0]} (${found.size} مواضع، ${shell.length} ملف في الذاكرة)`);

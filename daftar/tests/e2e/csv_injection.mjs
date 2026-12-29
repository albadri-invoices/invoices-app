// P0.5: ملف CSV ما يشغّل صيغ من نصوص المستخدم (اسم مورد مثل =HYPERLINK(...) من القراءة الذكية أو واتساب)
// نقرا دالة csvCell نفسها من app.js (APP=مسار ملف ثاني للمقارنة مع نسخة قديمة)
import fs from 'node:fs';
const src = fs.readFileSync(process.env.APP || new URL('../../web/app.js', import.meta.url), 'utf8');
const line = src.split('\n').filter((l) => /^const csvCell = /.test(l) || /^const csvSafe = /.test(l)).join('\n');
const csvCell = new Function(line + '\nreturn csvCell;')();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok   ' + m); } else { fail++; console.log('FAIL ' + m); } };
for (const s of ['=HYPERLINK("http://x","y")', '+SUM(1,2)', '-2+3', '@cmd', '\t=1', '=1+1']) {
  const out = csvCell(s);
  ok(!/^["]?[=+\-@\t\r]/.test(out), `نص يبدأ بـ ${JSON.stringify(s[0])} ما يصير صيغة: ${JSON.stringify(out)}`);
}
ok(csvCell(-10.5) === '-10.5' && csvCell('-10.500') === '-10.500', 'المبالغ السالبة تبقى أرقام بدون تغيير');
ok(csvCell('مورد, عادي') === '"مورد, عادي"' && csvCell('a"b') === '"a""b"', 'الفواصل وعلامات التنصيص كما هي');
ok(csvCell(null) === '' && csvCell(0) === '0', 'القيم الفارغة والصفر');
console.log(`CSV_INJECTION pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);

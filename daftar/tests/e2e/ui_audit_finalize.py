# P0.5 → 5.3.6: يجمع نتائج فحص الواجهة في ملفات الأدلة.
# قواعد 5.3.6 (تصحيح أداة P0.5):
# - الحالة (Status) تنكتب كما طلعت من الفحص بالضبط. ما نحوّل FAIL أو WARN إلى PASS أبداً.
#   التفسير (خطأ بيئة Realtime، زر الشاشة نفسها، ...) ينكتب في عمود منفصل «Classification» و«Note» بس.
# - نص النتيجة الفعلية (Actual Result) ما ينشال منه أي خطأ، وسجل الأخطاء الخام يننسخ كما هو.
# - شاشة الضريبة: سطور التشغيل الأول تنشال بس لو التشغيل الثاني (VIEWS=vat) فعلاً فيه سطور. لو مجلد التشغيل الثاني
#   فاضي أو ناقص، سطور التشغيل الأول تبقى (قبل: كانت تنحذف وتختفي الشاشة من التقرير).
# الاستخدام: python3 ui_audit_finalize.py <run1_dir> <vat_dir_or_-> <out_dir>
import csv, sys, re, json, os, shutil

run1, vat, out = sys.argv[1:4]
RT = re.compile(r"WebSocket connection to 'ws://127\.0\.0\.1:8090/realtime")


def load(p):
    if not p or not os.path.isfile(p):
        return []
    with open(p, encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def classify(row):
    """يرجع (تصنيف، ملاحظة). ما يغيّر الحالة ولا النص."""
    a, st = row.get('Actual Result', row.get('Actual', '')), row.get('Status', '')
    sel, el = row.get('Selector', row.get('Element ID', '')), row.get('Element', row.get('Element Name', ''))
    if st == 'FAIL' and 'أخطاء الصفحة:' in a:
        errs = a.split('أخطاء الصفحة:', 1)[1]
        parts = [e.strip() for e in errs.split('|') if e.strip()]
        # الخطأ يعتبر بيئة بس لو كل الأخطاء المسجلة رسائل اتصال Realtime (والنص المقصوص في آخر السطر بدايته منها)
        if parts and all(RT.search(p) or p.startswith("console: WebSocket connection to 'ws:") for p in parts):
            return 'ENV-REALTIME', 'كل أخطاء السطر رسائل اتصال Realtime (بيئة الاختبار المحلية ما فيها خادم Realtime). الحالة الأصلية FAIL باقية كما هي.'
        return 'APP', 'خطأ صفحة غير Realtime: يحتاج مراجعة'
    if st == 'WARN':
        if re.search(r'data-nav="(docs|props|more|upload)"', sel):
            return 'EXPECTED-NO-CHANGE', 'زر الشاشة نفسها (المستخدم فيها أصلاً)'
        if 'data-ws=' in sel:
            return 'EXPECTED-NO-CHANGE', 'زر المساحة الحالية نفسها'
        if 'ربط الرقم' in el or 'Link number' in el:
            return 'EXPECTED-NO-CHANGE', 'الرقم فاضي فيطلع toast، والفحص الآلي ما يلتقط toast'
        if 'adrefresh' in sel:
            return 'EXPECTED-NO-CHANGE', 'تحديث يرجع نفس البيانات'
        if 'data-cur=' in sel:
            return 'EXPECTED-NO-CHANGE', 'ملخص بعملة وحدة'
        if 'rename' in sel:
            return 'EXPECTED-NO-CHANGE', 'نافذة prompt والفحص يسكرها'
        if 'plan' in sel:
            return 'EXPECTED-NO-CHANGE', 'حقل بدون حفظ'
        return 'UNEXPLAINED', ''
    return '', ''


def tag(rows):
    for r in rows:
        r['Classification'], r['Note'] = classify(r)
    return rows


def is_vat_unopened(r):
    return r.get('Page', r.get('Screen')) == 'vat' and str(r.get('Actual Result', r.get('Actual', ''))).startswith('ما انفتحت')


vat_dir = None if vat in ('-', '') else vat
cv = tag(load(os.path.join(vat_dir, 'ui-controls-matrix.csv'))) if vat_dir else []
c1 = tag(load(os.path.join(run1, 'ui-controls-matrix.csv')))
if cv:  # التشغيل الثاني فيه سطور فعلاً: هي تحل محل «ما انفتحت»
    c1 = [r for r in c1 if not is_vat_unopened(r)]
controls = c1 + cv
e1 = tag(load(os.path.join(run1, 'ui-elements-coverage.csv')))
ev = tag(load(os.path.join(vat_dir, 'ui-elements-coverage.csv'))) if vat_dir else []
if ev:
    e1 = [r for r in e1 if not is_vat_unopened(r)]
elements = e1 + ev
r1 = load(os.path.join(run1, 'responsive-tests.csv'))
rv = load(os.path.join(vat_dir, 'responsive-tests.csv')) if vat_dir else []
if rv:
    r1 = [r for r in r1 if r['View'] != 'vat']
resp = r1 + rv


def write(p, rows):
    if not rows:
        return
    keys = list(rows[0].keys())
    for r in rows:
        for k in r:
            if k not in keys:
                keys.append(k)
    with open(p, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=keys, extrasaction='ignore')
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, '') for k in keys})


os.makedirs(out, exist_ok=True)
write(os.path.join(out, 'ui-controls-matrix.csv'), controls)
write(os.path.join(out, 'ui-elements-coverage.csv'), elements)
write(os.path.join(out, 'responsive-tests.csv'), resp)
# السجل الخام ينسخ كما هو بدون تعديل
for d, name in ((run1, 'run1'), (vat_dir, 'vat')):
    if d and os.path.isfile(os.path.join(d, 'page-errors-raw.log')):
        shutil.copyfile(os.path.join(d, 'page-errors-raw.log'), os.path.join(out, f'page-errors-raw-{name}.log'))
    if d and os.path.isfile(os.path.join(d, 'browsers.json')):
        shutil.copyfile(os.path.join(d, 'browsers.json'), os.path.join(out, f'browsers-{name}.json'))
cnt = lambda rows, k='Status': {s: sum(1 for r in rows if r.get(k) == s) for s in sorted({r.get(k, '') for r in rows})}
summary = {
    'note': 'Status = الحالة الخام بدون أي تحويل. Classification = تفسير منفصل.',
    'vat_second_run_rows': len(cv),
    'controls_total': len(controls), 'controls_by_status': cnt(controls), 'controls_by_classification': cnt(controls, 'Classification'),
    'elements_total': len(elements), 'elements_by_status': cnt(elements), 'elements_by_classification': cnt(elements, 'Classification'),
    'responsive_total': len(resp), 'responsive_by_status': cnt(resp),
    'app_fail': [{k: r.get(k) for k in ('Page', 'Element', 'Device', 'Actual Result')} for r in controls if r['Status'] == 'FAIL' and r['Classification'] != 'ENV-REALTIME'][:50],
    'unexplained_warn': [{k: r.get(k) for k in ('Page', 'Element', 'Device', 'Actual Result')} for r in controls if r['Classification'] == 'UNEXPLAINED'][:50],
    'responsive_fail': [r for r in resp if r['Status'] == 'FAIL'][:50],
}
json.dump(summary, open(os.path.join(out, 'ui-summary.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps({k: v for k, v in summary.items() if k not in ('app_fail', 'unexplained_warn', 'responsive_fail')}, ensure_ascii=False))
print('app FAIL', len(summary['app_fail']), 'unexplained WARN', len(summary['unexplained_warn']), 'responsive FAIL', len(summary['responsive_fail']))

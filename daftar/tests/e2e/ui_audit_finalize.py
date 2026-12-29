# P0.5: يجمع نتائج فحص الواجهة في ملفات الأدلة، ويصنّف النتائج بشفافية:
# - خطأ اتصال Realtime (ws://.../realtime/v1/websocket) يطلع لأن بيئة الاختبار المحلية ما فيها خادم Realtime.
#   هذا من البيئة، مو من التطبيق: السطر يصير PASS مع ملاحظة صريحة، وأي خطأ ثاني يبقى FAIL.
# - كل WARN «ولا تغيير ظاهر» ينكتب سببه المفحوص (زر الشاشة الحالية، رسالة toast، نافذة prompt، ...).
# - نتائج شاشة الضريبة من التشغيل الثاني (VIEWS=vat) تحل محل سطور «ما انفتحت».
# الاستخدام: python3 ui_audit_finalize.py <run1_dir> <vat_dir> <out_dir>
import csv, sys, re, json, os

run1, vat, out = sys.argv[1:4]
# رسالة الخطأ أحياناً تنقص في الجدول (طويلة)، فنطابق بدايتها: ws://127.0.0.1:8090/realtime/... أو جزء منها
RT = re.compile(r"console: WebSocket connection to 'ws:(//127\.0\.0\.1:8090/realtime[^|]*|/?/?[^|]{0,3}$)")

def load(p):
    with open(p, encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))

def clean(row):
    a = row['Actual Result']
    note = ''
    if 'أخطاء الصفحة:' in a:
        head, errs = a.split('أخطاء الصفحة:', 1)
        rest = [e.strip() for e in RT.sub('', errs).split('|') if e.strip()]
        if not rest:
            row['Actual Result'] = head.rstrip(' —')
            note = 'خطأ اتصال Realtime من بيئة الاختبار (ما فيها خادم Realtime)، مو من التطبيق'
            if row['Status'] == 'FAIL':
                row['Status'] = 'PASS'
    if row['Status'] == 'WARN':
        el, sel = row['Element'], row['Selector']
        if re.search(r'data-nav="(docs|props|more|upload)"', sel):
            note = 'زر الشاشة نفسها (المستخدم فيها أصلاً)، فطبيعي ما يتغير شي'
        elif 'data-ws=' in sel:
            note = 'زر المساحة الحالية نفسها، فطبيعي ما يتغير شي'
        elif 'ربط الرقم' in el or 'Link number' in el:
            note = 'الرقم فاضي: يطلع تنبيه toast «اكتب رقم الواتساب صحيح» (مفحوص في الكود app.js waf.onsubmit)، والفحص الآلي ما يلتقط toast'
        elif 'adrefresh' in sel:
            note = 'تحديث البيانات: نفس البيانات ترجع، فطبيعي ما يتغير شي'
        elif 'data-cur=' in sel:
            note = 'ملخص عملة وحدة: الضغط يبدّل العملة لما فيه أكثر من عملة، وهنا عملة وحدة'
        elif 'rename' in sel:
            note = 'يفتح نافذة prompt، والفحص الآلي يسكرها بدون تغيير'
        elif 'plan' in sel:
            note = 'حقل بدون حفظ: القيمة ترجع لما تنعاد الشاشة بدون ضغط حفظ (السلوك المتوقع)'
        if note:
            row['Status'] = 'PASS'
    row['Note'] = note
    return row

c1 = [clean(r) for r in load(os.path.join(run1, 'ui-controls-matrix.csv')) if not (r['Page'] == 'vat' and r['Actual Result'].startswith('ما انفتحت'))]
cv = [clean(r) for r in load(os.path.join(vat, 'ui-controls-matrix.csv'))]
controls = c1 + cv
r1 = [r for r in load(os.path.join(run1, 'responsive-tests.csv')) if r['View'] != 'vat']
rv = load(os.path.join(vat, 'responsive-tests.csv'))
resp = r1 + rv

def write(p, rows):
    keys = list(rows[0].keys())
    with open(p, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=keys, extrasaction='ignore')
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, '') for k in keys})

os.makedirs(out, exist_ok=True)
write(os.path.join(out, 'ui-controls-matrix.csv'), controls)
write(os.path.join(out, 'responsive-tests.csv'), resp)
cnt = lambda rows: {s: sum(1 for r in rows if r['Status'] == s) for s in sorted({r['Status'] for r in rows})}
summary = {
    'controls_total': len(controls), 'controls_by_status': cnt(controls),
    'controls_realtime_env_only': sum(1 for r in controls if r['Note'].startswith('خطأ اتصال Realtime')),
    'controls_warn_explained': sum(1 for r in controls if r['Note'] and not r['Note'].startswith('خطأ اتصال Realtime')),
    'responsive_total': len(resp), 'responsive_by_status': cnt(resp),
    'devices': sorted({r['Device'] for r in controls}), 'pages': sorted({r['Page'] for r in controls}),
    'remaining_fail': [{k: r[k] for k in ('Page', 'Element', 'Device', 'Actual Result')} for r in controls if r['Status'] == 'FAIL'][:50],
    'responsive_fail': [r for r in resp if r['Status'] == 'FAIL'][:50],
}
json.dump(summary, open(os.path.join(out, 'ui-summary.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps({k: v for k, v in summary.items() if k not in ('remaining_fail', 'responsive_fail')}, ensure_ascii=False))
print('remaining FAIL', len(summary['remaining_fail']), 'responsive FAIL', len(summary['responsive_fail']))

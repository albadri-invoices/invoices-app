# 5.3.6: يثبت إن أداة التجميع ما تحوّل FAIL/WARN إلى PASS، ما تشيل أخطاء من النص، وما تحذف سطور الضريبة لو التشغيل الثاني فاضي
import csv, os, subprocess, sys, tempfile, json
H = ['Page', 'Element', 'Selector', 'Action', 'Expected Result', 'Actual Result', 'Role', 'Device', 'Status', 'Evidence', 'Fix Reference']
RT = "ينفذ — أخطاء الصفحة: console: WebSocket connection to 'ws://127.0.0.1:8090/realtime/v1/websocket?x' failed"
rows = [
    ['home', 'زر', '#a', 'click', 'x', RT, 'owner', 'mobile/ar', 'FAIL', '', ''],
    ['home', 'زر2', '#b', 'click', 'x', 'ينفذ — أخطاء الصفحة: TypeError: boom', 'owner', 'mobile/ar', 'FAIL', '', ''],
    ['docs', 'المستندات', 'button[data-nav="docs"]', 'click', 'x', 'ولا تغيير ظاهر', 'owner', 'mobile/ar', 'WARN', '', ''],
    ['vat', '(الشاشة)', '', 'فتح الشاشة', 'تنفتح', 'ما انفتحت', 'owner', 'mobile/ar', 'FAIL', '', ''],
]
d = tempfile.mkdtemp(); r1 = os.path.join(d, 'r1'); vat = os.path.join(d, 'vat'); out = os.path.join(d, 'out'); os.makedirs(r1); os.makedirs(vat)
with open(os.path.join(r1, 'ui-controls-matrix.csv'), 'w', encoding='utf-8-sig', newline='') as f: csv.writer(f).writerows([H] + rows)
with open(os.path.join(r1, 'responsive-tests.csv'), 'w', encoding='utf-8-sig', newline='') as f: csv.writer(f).writerows([['Lang', 'Size', 'View', 'Status'], ['ar', '320x568', 'vat', 'PASS']])
subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), 'ui_audit_finalize.py'), r1, vat, out], check=True, capture_output=True)
got = list(csv.DictReader(open(os.path.join(out, 'ui-controls-matrix.csv'), encoding='utf-8-sig')))
fails = 0
def ok(c, m):
    global fails
    print(('ok   ' if c else 'FAIL ') + m); fails += 0 if c else 1
ok([r['Status'] for r in got] == ['FAIL', 'FAIL', 'WARN', 'FAIL'], 'statuses kept exactly (no FAIL/WARN turned into PASS)')
ok(got[0]['Actual Result'] == RT, 'realtime error text kept in Actual Result')
ok(got[0]['Classification'] == 'ENV-REALTIME' and got[1]['Classification'] == 'APP', 'classification is a separate column')
ok(any(r['Page'] == 'vat' for r in got), 'vat rows kept when the vat run directory is empty')
resp = list(csv.DictReader(open(os.path.join(out, 'responsive-tests.csv'), encoding='utf-8-sig')))
ok(any(r['View'] == 'vat' for r in resp), 'vat responsive rows kept when the vat run directory is empty')
s = json.load(open(os.path.join(out, 'ui-summary.json')))
ok(s['controls_by_status'].get('PASS', 0) == 0, 'summary counts raw statuses')
print(f'UI_FINALIZE_TEST {"PASSED" if not fails else "FAILED"} ({5 + 1 - fails}/6)')
sys.exit(1 if fails else 0)

# P0.5: رحلات المستخدم العشر: كل رحلة = خطوات فعلية في المتصفح أو القاعدة من اختبارات انشغلت.
# يقرأ مخرجات التشغيل (مجلد فيه e2e.txt وغيرها) ويطلع user-journeys.csv. لكل خطوة: نص الفحص كما طلع في المخرجات وحالته.
# رحلة نجاحها = كل خطواتها لقيناها ونجحت. خطوة ما لقيناها = NOT FOUND (تُحسب فشل للرحلة).
# الاستخدام: python3 journeys.py <outputs_dir> <out_csv>
import csv, sys, os, re

d, out = sys.argv[1], sys.argv[2]
def lines(f):
    p = os.path.join(d, f)
    return open(p, encoding='utf-8', errors='replace').read().splitlines() if os.path.exists(p) else []
SRC = {f: lines(f) for f in os.listdir(d) if f.endswith('.txt')}

J = [
 ('1', 'التسجيل وإنشاء مساحة', 'مالك جديد', [('e2e.txt', 'login by email code reached onboarding'), ('e2e.txt', 'custom services added at signup'), ('e2e.txt', 'new trials are 14 days'), ('forms-validation.txt', 'الرمز / 000000')]),
 ('2', 'رفع فاتورة وقراءتها ومراجعتها', 'مالك', [('e2e.txt', 'UBL XML e-invoice read correctly'), ('e2e.txt', 'document photo stored and shown via signed URL'), ('e2e.txt', 'unreadable file: failed clearly'), ('e2e.txt', 'duplicate image cost no AI read')]),
 ('3', 'منع التكرار وانقطاع الاتصال', 'مالك', [('e2e.txt', 'both duplicates rejected'), ('e2e.txt', 'same file twice at once'), ('e2e.txt', 'connection cut after commit')]),
 ('4', 'فاتورة كهرباء تنربط بالوحدة', 'مالك', [('e2e.txt', 'electricity bill auto-linked to unit by account number')]),
 ('5', 'عقار ووحدة وعقد وسندات وتأخير', 'مالك', [('e2e.txt', 'five installments late'), ('e2e.txt', 'property card shows net income'), ('rent-reference.txt', 'الموزع = المدفوع = 100')]),
 ('6', 'الضريبة والدفعات', 'مالك', [('e2e.txt', 'VAT center lists each invoice'), ('e2e.txt', 'VAT on payments counts only invoices with a known payment'), ('e2e.txt', 'VAT center: net VAT 4')]),
 ('7', 'تصدير للمحاسب (Excel وCSV)', 'مالك', [('e2e.txt', 'Excel monthly summary keeps OMR and USD in separate rows'), ('e2e.txt', 'Excel 2025 uses the same cut-off'), ('csv-injection.txt', 'CSV_INJECTION pass=9 fail=0')]),
 ('8', 'دعوة موظف بصلاحيات محدودة', 'مالك + موظف', [('e2e.txt', 'invited user joined the workspace'), ('e2e.txt', 'employee sees only allowed services'), ('e2e.txt', 'stranger gets own empty onboarding')]),
 ('9', 'نسخة احتياطية واسترجاع', 'مالك', [('e2e.txt', 'backup contains every photo'), ('e2e.txt', 'every field of every document compared after restore'), ('e2e.txt', 'restore survives lost responses and outages')]),
 ('10', 'تغيير اللغة والخروج وتبديل المستخدم', 'مستخدمين اثنين على نفس الجهاز', [('e2e.txt', 'login screen fully English'), ('e2e.txt', 'Chinese loads from link'), ('i18n-fallback.txt', 'I18N_FALLBACK pass=4 fail=0'), ('e2e-session.txt', 'passed, 0 failed')]),
]
rows = []
for jid, name, role, steps in J:
    st = []
    for f, key in steps:
        hit = next((l for l in SRC.get(f, []) if key in l), None)
        if hit is None: st.append((f, key, 'NOT FOUND'))
        else:
            bad = hit.startswith('FAIL') or re.search(r'fail=[1-9]|[1-9]\d* failed', hit)
            st.append((f, hit.strip()[:180], 'FAIL' if bad else 'PASS'))
    status = 'PASS' if all(s[2] == 'PASS' for s in st) else 'FAIL'
    for i, (f, txt, s) in enumerate(st, 1):
        rows.append([jid, name, role, i, txt, s, f, status])
with open(out, 'w', encoding='utf-8-sig', newline='') as fh:
    w = csv.writer(fh)
    w.writerow(['Journey', 'Name', 'Role', 'Step', 'Check (as printed by the test)', 'Step Status', 'Evidence file', 'Journey Status'])
    w.writerows(rows)
ok = sum(1 for j in {r[0]: r[7] for r in rows}.values() if j == 'PASS')
print(f'JOURNEYS {ok}/{len(J)} PASS')

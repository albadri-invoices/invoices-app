# التشغيل النهائي على نسخة نظيفة

- النسخة: `git worktree` مستقلة على `8d5ac60a2f75cd1842e7e4741f97ab91577b5034` (`checkout-sha.txt` و`checkout-sha-after.txt`).
- قبل وبعد التشغيل: `git status --porcelain` فاضي (`clean-status-before.txt` و`clean-status-after.txt`).
- السكربت: `rerun-p06.sh`، كل فحص بالتسلسل، وكل exit code في `final-8d5ac60/exit-codes.txt` (ينتهي بـ `RERUN_ALL_DONE`).
- الوقت: 07:41 لين 09:13 UTC.
- ملخص الأرقام مقابل P0.5: `../test-results.csv`.
- مفاتيح الاختبار المحلية مستبدلة بـ `[LOCAL-TEST-KEY-REDACTED]`. الصور ومجلدات الملفات الكبيرة ما انرفعت.

تشغيل تجريبي قبله على `830c369` كشف N16 (4 شاشات على 195) وخطأ في السكربت (سجل الإيجار ما انتسخ)، فصلحناهم وانعاد كل شي من الصفر.

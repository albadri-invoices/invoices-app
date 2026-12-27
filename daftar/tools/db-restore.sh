#!/bin/bash
# الطريقة الوحيدة المعتمدة لاسترجاع نسخة قاعدة بيانات (pg_dump --data-only):
# الحارس والاسترجاع في معاملة وحدة؛ لو الحارس رفض ما ينكتب ولا سطر.
# الاستخدام: tools/db-restore.sh backup.sql '2026-12-27T10:00:00Z' -h HOST -p PORT -U USER -d DB
# (يحتاج node، ودور superuser لأن النسخة توقف المشغلات وقت الكتابة. على Supabase المستضاف ينرفض بسبب واضح وبدون أي كتابة)
set -e
DUMP="$1"; AT="$2"; shift 2 || true
if [ ! -f "$DUMP" ] || [ -z "$AT" ]; then echo "usage: tools/db-restore.sh dump.sql DUMP_AT psql-args..." >&2; exit 2; fi
# 5.3.4: نفحص محتوى النسخة كله (مو بس الترويسة): بيانات جداول التطبيق بس، بدون أي أمر ثاني. وإذا فيه ملف بصمة جنبها لازم يطابق
SHA=""; [ -f "$DUMP.sha256" ] && SHA=$(cut -d' ' -f1 "$DUMP.sha256")
CHK=$(node "$(dirname "$0")/dump-check.mjs" "$DUMP" $SHA) || { echo "REFUSED: $CHK" >&2; exit 1; }
psql "$@" -v ON_ERROR_STOP=1 -qAt -1 -v dump_at="$AT" -f "$(dirname "$0")/db-restore-guard.sql" -f "$DUMP"
echo "RESTORED"

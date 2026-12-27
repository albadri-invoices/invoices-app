#!/bin/bash
# الطريقة الوحيدة المعتمدة لاسترجاع نسخة قاعدة بيانات (pg_dump --data-only):
# الحارس والاسترجاع في معاملة وحدة؛ لو الحارس رفض ما ينكتب ولا سطر.
# الاستخدام: tools/db-restore.sh backup.sql '2026-12-27T10:00:00Z' -h HOST -p PORT -U USER -d DB
set -e
DUMP="$1"; AT="$2"; shift 2 || true
if [ ! -f "$DUMP" ] || [ -z "$AT" ]; then echo "usage: tools/db-restore.sh dump.sql DUMP_AT psql-args..." >&2; exit 2; fi
if ! grep -q "PostgreSQL database dump" "$DUMP"; then echo "REFUSED: الملف مو نسخة pg_dump" >&2; exit 1; fi
psql "$@" -v ON_ERROR_STOP=1 -qAt -1 -v dump_at="$AT" -f "$(dirname "$0")/db-restore-guard.sql" -f "$DUMP"
echo "RESTORED"

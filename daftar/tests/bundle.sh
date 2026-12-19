#!/bin/bash
# يجمع كل دالة في ملف واحد عشان تنلصق في محرر Supabase مباشرة (dist/*.ts)
cd "$(dirname "$0")/.."
mkdir -p dist
b() { out=dist/$1.ts; shift; { echo "// ملف مجمّع تلقائياً من supabase/functions — لا تعدّله يدوياً"; for f in "$@"; do echo; echo "// ===== $f ====="; grep -vE '^import .* from "\.{1,2}/' "$f"; done; } > "$out"; }
b extract supabase/functions/extract/lib.ts supabase/functions/extract/handler.ts supabase/functions/extract/index.ts
b ask supabase/functions/ask/lib.ts supabase/functions/ask/handler.ts supabase/functions/ask/index.ts
b whatsapp supabase/functions/extract/lib.ts supabase/functions/whatsapp/handler.ts supabase/functions/whatsapp/index.ts
b i18n supabase/functions/i18n/catalog.ts supabase/functions/i18n/handler.ts supabase/functions/i18n/index.ts
for f in dist/*.ts; do deno check "$f" >/dev/null 2>&1 && echo "OK $f" || { echo "FAIL $f"; deno check "$f" 2>&1 | tail -5; }; done

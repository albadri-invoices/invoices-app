#!/usr/bin/env bash
# Runs a command and stores its output with the commit it ran on.
#   record.sh <name> <command...>      EVIDENCE_DIR overrides the output folder
# Exit code = the command's exit code. Do not record output that holds secrets or personal data.
set -u
[ $# -ge 2 ] || { echo "usage: record.sh <name> <command...>" >&2; exit 64; }
name=$1; shift
case "$name" in *[!A-Za-z0-9._-]*|.*) echo "bad name: use letters, digits, . _ -" >&2; exit 64;; esac
top=$(git -C "$(dirname "$0")" rev-parse --show-toplevel) || exit 2
sha=$(git -C "$top" rev-parse HEAD)
dir="${EVIDENCE_DIR:-$top/reports/evidence/$sha}"; mkdir -p "$dir" || exit 2
# evidence files and test outputs do not make the tree dirty; source changes do
dirty=$(cd "$top" && git status --porcelain -- . ':(exclude)reports/evidence')
out="$dir/$name.txt"
{
  echo "COMMIT: $sha"
  if [ -z "$dirty" ]; then echo "TREE: CLEAN"; else echo "TREE: DIRTY"; echo "$dirty" | head -20; fi
  echo "STARTED: $(date -u +%FT%TZ)"
  printf 'COMMAND:'; printf ' %q' "$@"; echo
  echo "----"
} > "$out"
"$@" 2>&1 | tee -a "$out"; rc=${PIPESTATUS[0]}
{ echo "----"; echo "EXIT: $rc"; echo "FINISHED: $(date -u +%FT%TZ)"; } >> "$out"
echo "recorded: $out (exit $rc)" >&2
exit "$rc"

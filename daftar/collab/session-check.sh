#!/usr/bin/env bash
# Session start: which repository, branch, commit, and local changes. Read-only.
set -u
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" || exit 2
EXPECT="albadri-invoices/invoices-app"; SCOPE="daftar"
url=$(git remote get-url origin 2>/dev/null | sed -E 's#://[^/@]*@#://#')
echo "REPO:    ${url:-none}"
echo "BRANCH:  $(git branch --show-current || true)"
echo "COMMIT:  $(git rev-parse HEAD)"
echo "SUBJECT: $(git log -1 --format='%cI %s')"
if up=$(git rev-parse --abbrev-ref '@{u}' 2>/dev/null); then
  echo "UPSTREAM: $up (behind/ahead: $(git rev-list --left-right --count "$up...HEAD" | tr '\t' '/'), as of last fetch)"
else echo "UPSTREAM: none"; fi
n=$(git status --porcelain | wc -l)
if [ "$n" -eq 0 ]; then echo "TREE:    CLEAN"; else echo "TREE:    DIRTY ($n)"; git status --short | head -20; fi
rc=0
case "$(echo "$url" | tr 'A-Z' 'a-z')" in *"$(echo "$EXPECT" | tr 'A-Z' 'a-z')"|*"$(echo "$EXPECT" | tr 'A-Z' 'a-z')".git) ;; *) echo "MISMATCH: expected $EXPECT"; rc=1;; esac
[ -d "$SCOPE" ] || { echo "MISMATCH: $SCOPE is not on this branch"; rc=1; }
exit $rc

#!/bin/sh
# Optional pre-commit hook: refuse a commit whose staged additions contain a
# private value (a real hotel, booking code, trip name, home city...).
#
# The values live OUTSIDE the repository, in a plain-text denylist: one fixed
# string per line, matched case-insensitively; blank lines and lines starting
# with "#" are ignored. Default path ~/.config/shevato/private-denylist.txt,
# override with SHEVATO_PRIVATE_DENYLIST. No denylist, no check.
#
# Install (see the root README, "Private data") as both pre-commit and
# commit-msg:
#   ln -s ../../scripts/hooks/private-data-guard.sh .git/hooks/pre-commit
#   ln -s ../../scripts/hooks/private-data-guard.sh .git/hooks/commit-msg
# or call it from an existing pre-commit hook. It prints file names and
# counts, never the matched values. Bypass once with `git commit --no-verify`
# (for example when a public dataset such as data/airports.json is rebuilt).

list="${SHEVATO_PRIVATE_DENYLIST:-$HOME/.config/shevato/private-denylist.txt}"
[ -r "$list" ] || exit 0

patterns=$(mktemp) || exit 1
trap 'rm -f "$patterns"' EXIT
grep -v -e '^#' -e '^[[:space:]]*$' "$list" > "$patterns"
[ -s "$patterns" ] || exit 0

# As a commit-msg hook git passes the message file: check the message instead.
if [ -n "$1" ] && [ -f "$1" ]; then
  n=$(grep -v '^#' "$1" | grep -c -i -F -f "$patterns")
  [ "$n" -gt 0 ] || exit 0
  echo "private-data-guard: the commit message has $n line(s) matching the private denylist; commit refused." >&2
  exit 1
fi

report=$(git diff --cached --name-only --diff-filter=ACMR | while IFS= read -r f; do
  case "$f" in
    trip-planner-*.json|*/trip-planner-*.json|.private/*|*/.private/*)
      echo "private-data-guard: $f looks like a Trip Planner export or private file"
      continue ;;
  esac
  n=$(git diff --cached -U0 --no-color -- "$f" | grep '^+' | grep -v '^+++ ' | grep -c -i -F -f "$patterns")
  [ "$n" -gt 0 ] && echo "private-data-guard: $f adds $n line(s) matching the private denylist"
done)

status=0
[ -n "$report" ] && { echo "$report" >&2; status=1; }
if [ "$status" -ne 0 ]; then
  echo "private-data-guard: commit refused. Replace the private values with synthetic ones." >&2
fi
exit "$status"

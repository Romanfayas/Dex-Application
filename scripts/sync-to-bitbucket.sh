#!/usr/bin/env bash
# Sync this project into its folder of the shared Bitbucket repo (appoets/baf-demo-projects -> services/<SERVICE>/).
#
#   scripts/sync-to-bitbucket.sh                      dry run: shows what would change in Bitbucket, changes nothing
#   scripts/sync-to-bitbucket.sh -m "Your message"    commits with EXACTLY that message and pushes to main
#   scripts/sync-to-bitbucket.sh -m "msg" --no-push   commits in the local work copy only
#
# Rules: nothing is committed or pushed without -m; no co-author/attribution line is ever added; .env files, keys (*.pem),
# build output and test results are never copied; the copy stops if a secret-looking value is found.
# How: keeps a work copy of the Bitbucket repo in $BAF_CLONE (a cache, safe to delete), replaces services/<SERVICE>/ in it with
# this project's files (git-tracked + untracked-not-ignored, nested repos such as apps/web included), then shows the diff.
set -euo pipefail
SERVICE="${SERVICE:-dex-application}"
REMOTE_URL="${BAF_REMOTE:-git@ssh.bitbucket.org:appoets/baf-demo-projects.git}"   # ssh.bitbucket.org: the old bitbucket.org SSH host no longer works
CLONE="${BAF_CLONE:-$HOME/.baf-demo-projects}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"

MSG=""; PUSH=1
while [ $# -gt 0 ]; do case "$1" in
  -m|--message) MSG="${2:-}"; [ -n "$MSG" ] || { echo "-m needs a message"; exit 1; }; shift 2 ;;
  --no-push) PUSH=0; shift ;;
  -h|--help) sed -n 2,12p "$0"; exit 0 ;;
  *) echo "unknown option: $1"; exit 1 ;; esac; done

# --- work copy of the Bitbucket repo
if [ ! -d "$CLONE/.git" ]; then git clone -q "$REMOTE_URL" "$CLONE"; fi
cd "$CLONE"
git remote set-url origin "$REMOTE_URL"
git fetch -q origin main
git checkout -q main && git reset -q --hard origin/main      # the work copy only mirrors Bitbucket; it holds no work of yours

# --- file list: tracked + untracked-not-ignored; nested git repos (a folder with its own .git) are followed
list_files() {
  local dir="$1" prefix="$2" f
  git -C "$dir" ls-files -co --exclude-standard -z | while IFS= read -r -d '' f; do
    if [ -e "$dir/$f/.git" ]; then list_files "$dir/$f" "$prefix$f/"
    elif [ -f "$dir/$f" ]; then printf '%s\0' "$prefix$f"; fi
  done
}
EXCLUDE='(^|/)(\.env|\.env\.local|\.run|\.next[^/]*|node_modules|test-results[^/]*|playwright-report[^/]*|\.playwright-mcp|\.DS_Store|\.git|coverage)(/|$)|\.pem$|\.last-run\.json$|tsbuildinfo$|^services/indexer/indexer$'
FILES="$(mktemp)"; trap 'rm -f "$FILES"' EXIT
list_files "$SRC" "" | tr '\0' '\n' | grep -vE "$EXCLUDE" | tr '\n' '\0' > "$FILES"
echo "$(tr -cd '\0' < "$FILES" | wc -c | tr -d ' ') files from $SRC"

# --- secret check on what is about to be copied (only file names are printed): cloud/API tokens, PEM keys, and
#     *KEY/*SECRET/*MNEMONIC assignments that carry a real value (a 0x key or a long token); "0x..." placeholders pass
PATTERN='(sk_live|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{30,}|(KEY|SECRET|MNEMONIC)[A-Z_]*[[:space:]]*[:=][[:space:]]*["'"'"']?(0x[0-9a-fA-F]{64}|[A-Za-z0-9+/_-]{40,}))'
BAD="$(tr '\0' '\n' < "$FILES" | grep -vE 'scripts/sync-to-bitbucket.sh$|pnpm-lock|\.(png|jpe?g|gif|ico|svg|webp|woff2?|zip)$' | (cd "$SRC" && tr '\n' '\0' | xargs -0 grep -lIE "$PATTERN" 2>/dev/null) || true)"
[ -z "$BAD" ] || { echo "STOP: secret-looking value in: $BAD"; exit 1; }

# --- replace services/<SERVICE>/ with this project
DEST="$CLONE/services/$SERVICE"
case "$DEST" in "$CLONE"/services/?*) ;; *) echo "bad destination $DEST"; exit 1 ;; esac
rm -rf "$DEST"; mkdir -p "$DEST"
(cd "$SRC" && rsync -a --from0 --files-from="$FILES" . "$DEST/")
git add -A "services/$SERVICE"
if git diff --cached --quiet; then echo "Bitbucket is already up to date (services/$SERVICE)."; exit 0; fi
git diff --cached --stat | tail -25

if [ -z "$MSG" ]; then
  git reset -q; echo; echo "Dry run: nothing committed or pushed. To publish: $0 -m \"your commit message\""; exit 0
fi
git commit -q -m "$MSG"
echo "Committed: $(git log -1 --format='%h %s')"
if [ "$PUSH" = 1 ]; then git push origin main 2>&1 | tail -2; else echo "Not pushed (--no-push). Work copy: $CLONE"; fi

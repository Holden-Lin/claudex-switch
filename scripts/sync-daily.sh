#!/bin/bash
# Daily sync (LaunchAgent com.cc-chats.claudex-sync): run `claudex-switch sync-check --apply`, then turn every
# AUTO_BUMP (same-family newer model id for a named alias) into a tested patch release, merged, tagged and installed.
# Anything that does not go cleanly is added to the report's escalations; cc_chats' health check
# (`claudex-switch sync-check --health`) then wakes ROOT. Never edits a dirty checkout or a branch other than main.
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
STATE="${CLAUDEX_SYNC_STATE_DIR:-$HOME/.local/state/claudex-switch/sync}"
REPORT="$STATE/latest.json"
CC_CHATS="${CC_CHATS_REPO:-$HOME/code/cc_chats}"
mkdir -p "$STATE"
log() { echo "$(date -u +%FT%TZ) $*"; }

escalate() {  # append one line to the report's escalations
  python3 - "$REPORT" "$1" <<'PY'
import json, sys
path, line = sys.argv[1], sys.argv[2]
report = json.load(open(path))
report.setdefault("escalations", []).append(line)
json.dump(report, open(path, "w"), indent=2)
PY
  log "ESCALATE $1"
}

log "sync-check --apply"
claudex-switch sync-check --apply > "$STATE/last-run.txt" 2>&1
cat "$STATE/last-run.txt"
[ -f "$REPORT" ] || { log "no report written"; exit 1; }

BUMPS="$(python3 -c 'import json,sys; [print(m["target"], m["to"]) for m in json.load(open(sys.argv[1]))["models"] if m["status"] == "AUTO_BUMP"]' "$REPORT")"
[ -n "$BUMPS" ] || { log "no model bumps"; exit 0; }

cd "$REPO" || exit 1
if [ -n "$(git status --porcelain --untracked-files=no)" ] || [ "$(git branch --show-current)" != main ]; then
  escalate "auto bump skipped: $REPO is dirty or not on main ($(echo "$BUMPS" | tr '\n' ';'))"; exit 1
fi
git pull -q --ff-only || { escalate "auto bump skipped: git pull --ff-only failed in $REPO"; exit 1; }
BRANCH="sync/$(date -u +%Y%m%d-%H%M)"
git checkout -q -b "$BRANCH"
abort() { git checkout -q -f main; git branch -q -D "$BRANCH"; escalate "auto bump $(echo "$BUMPS" | tr '\n' ';') failed: $1 (branch dropped)"; exit 1; }

FILES="src/lib/model-shorthand.ts src/providers/cliproxyapi/upstreams.ts src/index.ts README.md README.en.md docs/local-cliproxyapi.md tests/model-shorthand.test.ts tests/cliproxyapi.test.ts"
NOTE=""
while read -r OLD NEW; do
  for f in $FILES; do [ -f "$f" ] && sed -i '' "s/\"${OLD//./\\.}\"/\"$NEW\"/g; s/→ ${OLD//./\\.}/→ $NEW/g; s/\`${OLD//./\\.}\`/\`$NEW\`/g" "$f"; done
  NOTE="$NOTE- \`$OLD\` → \`$NEW\`（同家族新版本，公开模型目录与 CLI 模型表都已列出；旧完整 ID 仍原样透传）。\n"
done <<< "$BUMPS"
VERSION="$(python3 - <<'PY'
import json, re
p = json.load(open("package.json")); major, minor, patch = map(int, p["version"].split("."))
new = f"{major}.{minor}.{patch + 1}"
text = open("package.json").read().replace(f'"version": "{p["version"]}"', f'"version": "{new}"', 1)
open("package.json", "w").write(text); print(new)
PY
)"
printf '# 模型别名自动同步\n\n%b' "$NOTE" > "docs/release-notes/v$VERSION.md"
bun run build >/dev/null 2>&1 || abort "build"
bun run verify > "$STATE/verify-$VERSION.log" 2>&1 || abort "bun run verify (log $STATE/verify-$VERSION.log)"
bun run release:guard >/dev/null 2>&1 || abort "release:guard"
git add -A src tests README.md README.en.md docs dist package.json
git commit -q -m "release: v$VERSION sync model aliases ($(echo "$BUMPS" | tr '\n' ';'))" || abort "commit"
git checkout -q main && git merge -q --ff-only "$BRANCH" && git branch -q -d "$BRANCH" || abort "merge"
git push -q origin main || { escalate "auto bump v$VERSION committed on main but push failed; push by hand"; exit 1; }
git tag -a "v$VERSION" -m "v$VERSION sync model aliases" && git push -q origin "v$VERSION" || escalate "v$VERSION pushed but tag push failed"
bun add -g "git+https://github.com/Holden-Lin/claudex-switch.git#v$VERSION" >/dev/null 2>&1 || escalate "v$VERSION released but bun add -g failed"
log "released and installed v$VERSION: $(claudex-switch --version 2>/dev/null)"
if [ -f "$CC_CHATS/scripts/routing.py" ]; then
  (cd "$CC_CHATS" && python3 scripts/routing.py lint) || escalate "cc_chats routing.py lint failed after v$VERSION"
fi
exit 0

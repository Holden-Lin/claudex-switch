#!/usr/bin/env bash
# pre-push hook body (.githooks/pre-push; enable once per clone: git config core.hooksPath .githooks).
# Before a push to main, run here the two checks that used to fail only in Actions afterwards:
#   1. the local Bun is the Bun CI runs (.bun-version), so a local `bun run verify` predicts CI;
#   2. release:guard on the exact commit being pushed: a change to main needs a package.json bump
#      (the CI guard stays; this only moves the first failure before the push).
# Pushes to other branches, tags and deletions are not checked.
set -euo pipefail
zero="0000000000000000000000000000000000000000"
root="$(git rev-parse --show-toplevel)"
status=0
while read -r _local_ref local_sha remote_ref _remote_sha; do
  [ "$remote_ref" = "refs/heads/main" ] && [ "$local_sha" != "$zero" ] || continue
  want="$(git show "${local_sha}:.bun-version" 2>/dev/null | tr -d '[:space:]' || true)"
  have="$(bun --version 2>/dev/null || echo none)"
  if [ -n "$want" ] && [ "$have" != "$want" ]; then
    echo "pre-push: FAIL: local Bun is ${have}, CI runs ${want} (.bun-version); local verify does not predict CI." >&2
    echo "Resume: install Bun ${want} (or change .bun-version in its own reviewed commit), then repeat the push." >&2
    status=1
    continue
  fi
  if ! bash "${root}/scripts/check-release-state.sh" "$local_sha"; then
    echo "pre-push: FAIL: ${local_sha} would turn main CI red (release:guard)." >&2
    echo "Resume: commit the version bump (release: vX.Y.Z) on top, repeat the push to main, then push the tag." >&2
    status=1
  fi
done
exit "$status"

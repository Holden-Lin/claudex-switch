#!/usr/bin/env bash
# pre-push hook body (.githooks/pre-push; enable once per clone: git config core.hooksPath .githooks).
# Before a push to main or a tag, run the same checks as GitHub Actions locally:
#   - local Bun matches .bun-version (the Bun CI runs);
#   - scripts/ci-local.sh checks the exact commit being pushed:
#     main -> bun run verify, release:guard, opencode-v2-runtime check
#     tag  -> bun run verify, build release assets, render Homebrew formula
# Pushes to other branches and deletions are not checked.
set -euo pipefail
zero="0000000000000000000000000000000000000000"
root="$(git rev-parse --show-toplevel)"
status=0
while read -r _local_ref local_sha remote_ref _remote_sha; do
  case "$remote_ref" in
    refs/heads/main|refs/tags/*) ;;
    *) continue ;;
  esac
  [ "$local_sha" != "$zero" ] || continue
  want="$(git show "${local_sha}:.bun-version" 2>/dev/null | tr -d '[:space:]' || true)"
  have="$(bun --version 2>/dev/null || echo none)"
  if [ -n "$want" ] && [ "$have" != "$want" ]; then
    echo "pre-push: FAIL: local Bun is ${have}, CI runs ${want} (.bun-version); local verify does not predict CI." >&2
    echo "Resume: install Bun ${want} (or change .bun-version in its own reviewed commit), then repeat the push." >&2
    status=1
    continue
  fi
  if [ "$remote_ref" = "refs/heads/main" ] && ! bash "${root}/scripts/check-release-state.sh" "$local_sha"; then
    echo "pre-push: FAIL: ${local_sha} would turn main CI red (release:guard)." >&2
    echo "Resume: commit the version bump (release: vX.Y.Z) on top, repeat the push to main, then push the tag." >&2
    status=1
    continue
  fi
  if ! bash "${root}/scripts/ci-local.sh" --ref "$remote_ref" --commit "$local_sha"; then
    echo "pre-push: FAIL: local CI did not pass for ${local_sha} (${remote_ref}); the push was not sent." >&2
    echo "Resume: fix the failure reported above, commit it, then repeat the push (or check out ${local_sha} if HEAD differs)." >&2
    status=1
  fi
done
exit "$status"

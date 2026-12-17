#!/usr/bin/env bash
# One local command running what GitHub Actions runs for this push:
#   main / PR-like (default): the `verify` job (bun run verify, release:guard)
#     and the `opencode-v2-runtime` job body.
#   tag (--ref refs/tags/vX.Y.Z): the `release` workflow checks up to (but not
#     including) publishing: bun run verify, build release assets, render the
#     Homebrew formula.
# The pre-push hook passes --ref and --commit so the exact commit being pushed
# is checked and a dirty working tree cannot pass for it.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
# A git hook exports GIT_DIR and friends; with them set, the test suite's
# throwaway repositories would read and write this repository instead.
unset $(git rev-parse --local-env-vars)

ref="local"
commit=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --ref) ref="${2:?--ref needs a ref}"; shift 2 ;;
    --commit) commit="${2:?--commit needs a sha}"; shift 2 ;;
    --help|-h)
      echo "usage: bun run ci [-- --ref <git ref>] [-- --commit <sha>]"
      echo "  default/local: bun run verify, release:guard, opencode-v2-runtime check"
      echo "  refs/tags/*:   bun run verify, build release assets, render Homebrew formula"
      exit 0 ;;
    *) echo "ci-local: unknown argument: $1" >&2; exit 2 ;;
  esac
done

started=$SECONDS
if [ -n "$commit" ]; then
  head="$(git rev-parse HEAD)"
  if [ "$head" != "$commit" ]; then
    echo "ci-local: FAIL: pushing $commit but HEAD is $head; check out the commit being pushed, then retry." >&2
    echo "Resume: git checkout $commit && git push ..." >&2
    exit 1
  fi
  if ! git diff --quiet HEAD --; then
    echo "ci-local: FAIL: the working tree has uncommitted tracked changes, so a local check would not test $commit." >&2
    echo "Resume: commit or stash the changes, then repeat the push." >&2
    git diff --stat HEAD -- >&2 || true
    exit 1
  fi
fi

revision="${commit:-HEAD}"
want="$(git show "${revision}:.bun-version" 2>/dev/null | tr -d '[:space:]' || true)"
have="$(bun --version 2>/dev/null || echo none)"
if [ -n "$want" ] && [ "$have" != "$want" ]; then
  echo "ci-local: FAIL: local Bun is ${have}, CI runs ${want} (.bun-version); install Bun ${want} and retry." >&2
  exit 1
fi

echo "==> ci-local: bun install --frozen-lockfile"
bun install --frozen-lockfile

echo "==> ci-local: bun run verify"
bun run verify

case "$ref" in
  refs/tags/*)
    tmp="$(mktemp -d "${TMPDIR:-/tmp}/claudex-ci-tag.XXXXXX")"
    trap 'rm -rf "$tmp"' EXIT
    echo "==> ci-local: build release assets"
    ./scripts/build-release-assets.sh "$tmp/release"
    echo "==> ci-local: render Homebrew formula"
    ./scripts/render-formula.sh "${ref#refs/tags/}" "$tmp/release" > "$tmp/claudex-switch.rb"
    test -s "$tmp/claudex-switch.rb"
    echo "==> ci-local: release checks passed (publishing and the formula push stay on GitHub)"
    ;;
  *)
    echo "==> ci-local: bun run release:guard"
    bun run release:guard
    echo "==> ci-local: opencode-v2-runtime check"
    bash "$root/scripts/run-opencode-v2-runtime-check.sh"
    ;;
esac

echo "==> ci-local: PASS (${ref}) in $((SECONDS - started))s"

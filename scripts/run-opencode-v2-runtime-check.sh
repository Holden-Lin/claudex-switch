#!/usr/bin/env bash
# The opencode-v2-runtime CI job body, shared with scripts/ci-local.sh so the
# local check cannot drift from what Actions runs.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
OPENCODE_V2_IMAGE="${OPENCODE_V2_IMAGE:-ghcr.io/anomalyco/opencode:2.0.6@sha256:216ad0031f35d39ac7cfe4eb056af5d33c3647f4946641735c579902ecead737}"
NODE_FIXTURE_IMAGE="${NODE_FIXTURE_IMAGE:-node:24.18.0-alpine3.24@sha256:a0b9bf06e4e6193cf7a0f58816cc935ff8c2a908f81e6f1a95432d679c54fbfd}"

if ! command -v docker >/dev/null 2>&1; then
  echo "opencode-v2-runtime: Docker is not installed, so the pinned Linux OpenCode v2.0.6 container check cannot run here." >&2
  echo "opencode-v2-runtime: running the shared launch-contract assertion locally instead: bun test tests/opencode-launch-contract.test.ts" >&2
  echo "Resume full container check: install Docker, then run bash scripts/run-opencode-v2-runtime-check.sh" >&2
  exec bun test tests/opencode-launch-contract.test.ts
fi

docker pull --platform linux/amd64 "$OPENCODE_V2_IMAGE"
docker pull --platform linux/amd64 "$NODE_FIXTURE_IMAGE"

docker build --pull=false --platform linux/amd64 \
  --file scripts/opencode-v2-runtime.Dockerfile \
  --build-arg OPENCODE_V2_IMAGE="$OPENCODE_V2_IMAGE" \
  --build-arg NODE_FIXTURE_IMAGE="$NODE_FIXTURE_IMAGE" \
  --tag claudex-opencode-v2-runtime:ci .

log_file="$(mktemp "${TMPDIR:-/tmp}/opencode-v2-runtime.XXXXXX.log")"
trap 'rm -f "$log_file"' EXIT

set +e
docker run --pull=never --rm --platform linux/amd64 \
  --network none \
  --read-only \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=256m,mode=1777 \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --pids-limit 128 \
  --memory 1g \
  --cpus 2 \
  --mount "type=bind,source=$root,target=/workspace,readonly" \
  --env CLAUDEX_OPENCODE_V2_NETWORK_ISOLATED=1 \
  claudex-opencode-v2-runtime:ci \
  node scripts/verify-opencode-v2-private-store.mjs >"$log_file" 2>&1
status=$?
set -e

if grep -q -F -e 'fake-only-opencode-v2-default-store-key' \
          -e 'fake-only-opencode-v2-alias-a-key' \
          -e 'fake-only-opencode-v2-alias-a-refreshed-key' \
          -e 'fake-only-opencode-v2-alias-b-key' \
          -e 'fake-only-opencode-v2-product-alias-a-key' \
          -e 'fake-only-opencode-v2-product-alias-a-refreshed-key' \
          -e 'fake-only-opencode-v2-product-alias-b-key' \
          -e 'fake-only-opencode-v2-product-manual-connect-key' \
          -e 'fake-only-global-opencode-auth-key' \
          -e 'fake-only-global-opencode-env-key' \
          -e 'fake-only-global-opencode-password' \
          -e 'fake-only-opencode-v2-product-bad-model-key' "$log_file"; then
  echo '::error::The OpenCode V2 fixture log contains a fake credential.' >&2
  cat "$log_file"
  exit 1
fi

cat "$log_file"
exit "$status"

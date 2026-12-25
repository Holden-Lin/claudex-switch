#!/usr/bin/env bash
set -euo pipefail

REPO="${REPO:-Holden-Lin/claudex-switch}"
DEFAULT_BRANCH="${DEFAULT_BRANCH:-main}"
INSTALL_REF="${INSTALL_REF:-}"
VERSION="${VERSION:-}"
BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
# Same as engines.bun in package.json (tests/install-script.test.ts checks it).
MIN_BUN_VERSION="1.3.5"

say() {
  printf '==> %s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

normalize_version() {
  case "$1" in
    v*) printf '%s\n' "$1" ;;
    *) printf 'v%s\n' "$1" ;;
  esac
}

fetch_latest_tag() {
  curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" \
    | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n 1
}

resolve_ref() {
  if [ -n "$INSTALL_REF" ]; then
    printf '%s\n' "$INSTALL_REF"
    return
  fi

  if [ -n "$VERSION" ]; then
    normalize_version "$VERSION"
    return
  fi

  local latest_tag
  latest_tag="$(fetch_latest_tag || true)"
  if [ -n "$latest_tag" ]; then
    printf '%s\n' "$latest_tag"
    return
  fi

  printf '%s\n' "$DEFAULT_BRANCH"
}

ensure_bun() {
  if command -v bun >/dev/null 2>&1; then
    return
  fi

  say "Installing Bun"
  curl -fsSL https://bun.sh/install | bash
}

ensure_bun_on_path() {
  export PATH="$BUN_INSTALL/bin:$PATH"

  if ! command -v bun >/dev/null 2>&1; then
    fail "Bun installation completed but bun is not on PATH"
  fi
}

# Stops before the existing install is removed. Never upgrades Bun itself: other
# projects on this computer may depend on the version they have.
check_bun_version() {
  local have
  have="$(bun --version 2>/dev/null || true)"
  if ! awk -v have="$have" -v min="$MIN_BUN_VERSION" 'BEGIN {
    if (have !~ /^[0-9]+\.[0-9]+/) exit 0
    split(have, h, /[.-]/); split(min, m, ".")
    for (i = 1; i <= 3; i++) {
      if (h[i] + 0 > m[i] + 0) exit 0
      if (h[i] + 0 < m[i] + 0) exit 1
    }
  }'; then
    fail "Bun ${have} is too old; claudex-switch needs ${MIN_BUN_VERSION} or later.
Run: bun upgrade
Or install without Bun: brew install --formula https://raw.githubusercontent.com/${REPO}/main/Formula/claudex-switch.rb"
  fi
}

remove_existing_install() {
  bun remove -g claudex-switch >/dev/null 2>&1 || true
}

main() {
  local ref spec
  ref="$(resolve_ref)"
  spec="git+https://github.com/${REPO}.git#${ref}"

  ensure_bun
  ensure_bun_on_path
  check_bun_version
  remove_existing_install

  say "Installing claudex-switch from ${ref}"
  bun install -g "$spec"

  if ! command -v claudex-switch >/dev/null 2>&1; then
    fail "claudex-switch was not added to PATH"
  fi

  claudex-switch help >/dev/null
  say "Installed claudex-switch at $(command -v claudex-switch)"
}

main "$@"

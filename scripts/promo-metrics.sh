#!/usr/bin/env bash
# Prints the public reach signals for the Wrapped launch as one JSON object:
# GitHub stars / forks, 14-day views and clones (needs repo push access),
# release asset downloads, and npm downloads of @claudex-switch/wrapped.
# Run it before launch and again on day 3, 7 and 14; keep the output outside
# this public repo (e.g. ~/.local/share/claudex-switch/promo-baseline/).
set -euo pipefail

repo="Holden-Lin/claudex-switch"
pkg="@claudex-switch/wrapped"

repo_json=$(gh api "repos/${repo}" --jq '{stars: .stargazers_count, forks: .forks_count, watchers: .subscribers_count}')
views=$(gh api "repos/${repo}/traffic/views" --jq '{count, uniques}' 2>/dev/null || echo null)
clones=$(gh api "repos/${repo}/traffic/clones" --jq '{count, uniques}' 2>/dev/null || echo null)
referrers=$(gh api "repos/${repo}/traffic/popular/referrers" --jq '[.[] | {referrer, count, uniques}]' 2>/dev/null || echo null)
downloads=$(gh api --paginate "repos/${repo}/releases" --jq '[.[].assets[].download_count] | add // 0' | awk '{s+=$1} END {print s+0}')
npm_week=$(curl -fsS "https://api.npmjs.org/downloads/point/last-week/${pkg}" 2>/dev/null | sed -n 's/.*"downloads":\([0-9]*\).*/\1/p' || true)

npm_json=null
npm_status=unavailable
if [[ -n "$npm_week" ]]; then
  npm_json="$npm_week"
  npm_status=available
elif [[ "$(curl -sS -o /dev/null -w "%{http_code}" "https://registry.npmjs.org/@claudex-switch%2fwrapped" || true)" == "404" ]]; then
  npm_status=not_published
fi

cat <<EOF
{
  "at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "github": ${repo_json},
  "views14d": ${views},
  "clones14d": ${clones},
  "referrers14d": ${referrers},
  "releaseDownloads": ${downloads},
  "npmWeeklyDownloads": ${npm_json},
  "npmStatus": "${npm_status}",
  "conversion": {"reportGenerated": null, "productInstalled": null, "reason": "Local reports and installs do not send telemetry. Browser counters measure actions only."}
}
EOF

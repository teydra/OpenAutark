#!/usr/bin/env bash
# Refuses RELEASE_TAG unless it is above every published version: X.Y.Z-beta.N < X.Y.Z < the next version's betas. Who has a
# higher one would never be offered it. Read-only; says nothing when the tag is fine.
set -euo pipefail
published=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq '.[] | select(.draft | not) | .tag_name')
above=$(awk -v tag="$RELEASE_TAG" '
  function holds(a, b,   x, y, i) {
    split(substr(a, 2), x, /[.]|-beta[.]/); split(substr(b, 2), y, /[.]|-beta[.]/)
    if (x[4] == "") x[4] = 2147483647
    if (y[4] == "") y[4] = 2147483647
    for (i = 1; i <= 4; i++) if (x[i] + 0 != y[i] + 0) return x[i] + 0 > y[i] + 0
    return 1
  }
  /^v[0-9]+[.][0-9]+[.][0-9]+(-beta[.][0-9]+)?$/ && holds($0, tag) { printf "%s ", $0 }' <<< "$published")
[[ -z "$above" ]] || { echo "$RELEASE_TAG is not above the published ${above% }; release it as a higher version" >&2; exit 1; }

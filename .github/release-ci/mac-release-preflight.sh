#!/usr/bin/env bash
# Caller must check that the repository's main branch has protection enabled.
set -euo pipefail
tag=${1:?release tag required}
workflow_sha=${2:?workflow commit required}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Invalid release tag' >&2; exit 1; }
[[ "$workflow_sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid workflow SHA' >&2; exit 1; }
# Use isolated refs, not mutable local tags; fetch both in one operation.
git fetch --no-tags origin "+refs/heads/main:refs/preflight/main" "+refs/tags/$tag:refs/preflight/tag"
main=$(git rev-parse --verify 'refs/preflight/main^{commit}')
tag_sha=$(git rev-parse --verify 'refs/preflight/tag^{commit}')
[[ "$main" == "$workflow_sha" ]] || { echo 'Workflow must be dispatched from current main' >&2; exit 1; }
git merge-base --is-ancestor "$tag_sha" "$main" || { echo 'Tag is not an ancestor of main' >&2; exit 1; }
version=$(git show "$tag_sha:apps/desktop/package.json" | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])')
[[ "v$version" == "$tag" ]] || { echo 'Tag and desktop version differ' >&2; exit 1; }
printf 'tag_sha=%s\nmain_sha=%s\n' "$tag_sha" "$main"

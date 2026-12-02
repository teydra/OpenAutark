#!/usr/bin/env bash
# Read-only guard used immediately before adding to a draft. Prints the release ID.
set -euo pipefail
[[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$GITHUB_REF" == "refs/tags/$RELEASE_TAG" ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
refs=$(git ls-remote --exit-code origin "refs/tags/$RELEASE_TAG" "refs/tags/$RELEASE_TAG^{}")
# Prefer the peeled commit for annotated tags; lightweight tags point to the commit directly.
peeled=$(awk -v ref="refs/tags/$RELEASE_TAG^{}" '$2 == ref { print $1 }' <<< "$refs")
tip=$(awk -v ref="refs/tags/$RELEASE_TAG" '$2 == ref { print $1 }' <<< "$refs")
[[ "${peeled:-$tip}" == "$GITHUB_SHA" ]] || {
  echo 'The release tag no longer points to the workflow commit' >&2
  exit 1
}
id=$(gh release view "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --json isDraft,id --jq 'select(.isDraft) | .id')
[[ -n "$id" && "$id" != null ]] || { echo 'Only an existing unpublished draft is accepted' >&2; exit 1; }
[[ -z "${EXPECTED_DRAFT_ID:-}" || "$id" == "$EXPECTED_DRAFT_ID" ]] || {
  echo 'The release draft has changed' >&2
  exit 1
}
printf '%s\n' "$id"

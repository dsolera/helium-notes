#!/usr/bin/env bash
# Is this commit ready to be released? Prints what the release would contain,
# then READY, or a STOP line for each problem (exit code 1). Changes nothing,
# apart from fetching main and the tags from origin.
#
# Usage: .claude/skills/release/scripts/preflight.sh
set -euo pipefail

cd "$(dirname "$0")/../../../.."

problems=()

git fetch --quiet origin main --tags

version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "STOP: no version like 1.2.3 in package.json (found \"$version\")"
  exit 1
fi
tag="v$version"
last="$(git tag --list 'v*' --sort=-version:refname | head -n 1)"

echo "Version in package.json: $version"
echo "Last release: ${last:-none}"

branch="$(git branch --show-current)"
[ "$branch" = main ] || problems+=("on ${branch:-no branch}, not on main")

changes="$(git status --porcelain)"
[ -z "$changes" ] || problems+=("uncommitted changes:"$'\n'"$changes")

behind="$(git rev-list --count HEAD..origin/main)"
[ "$behind" = 0 ] || problems+=("$behind commits on origin/main are not here")

if [ -n "$(git tag --list "$tag")" ]; then
  problems+=("$tag exists already, on $(git log -1 --format='%h' "$tag")")
elif [ -n "$last" ] && [ "$(printf '%s\n' "$last" "$tag" | sort -V | tail -n 1)" != "$tag" ]; then
  problems+=("$version is lower than the last release, $last")
fi

range="${last:+$last..}HEAD"
echo
echo "## Commits since ${last:-the start}: $(git rev-list --count "$range"), of which not pushed yet: $(git rev-list --count origin/main..HEAD)"
git log --format='* %h %s' "$range"

if [ -n "$last" ]; then
  echo
  echo "## Files changed since $last"
  git diff --stat=100 "$last" HEAD
fi

echo
echo "Images deleted by this release: those before $(sed -n 's/^ *RETIRE_BELOW: *"\(.*\)"$/\1/p' .github/workflows/cleanup.yml)"

echo
if [ "${#problems[@]}" -gt 0 ]; then
  printf 'STOP: %s\n' "${problems[@]}"
  exit 1
fi
echo "READY: $tag on $(git log -1 --format='%h')"

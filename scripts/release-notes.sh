#!/usr/bin/env bash
# Prints the notes of a release, which are its announcement too: the summary in
# the tag's message (none for a tag without one), the image's name, then one line
# per commit since the previous tag. Used by .github/workflows/image.yml, and by
# the release skill to preview them before the tag exists.
#
# Usage: scripts/release-notes.sh v1.2.3               # a tag already made
#        scripts/release-notes.sh v1.2.3 summary.md    # preview: this summary, on HEAD
set -euo pipefail

if [[ ! "${1:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: scripts/release-notes.sh v<version> [summary file]" >&2
  exit 2
fi
tag="$1"
owner="${GITHUB_REPOSITORY_OWNER:-dsolera}"

if [ -n "${2:-}" ]; then
  commit=HEAD
  summary="$(cat "$2")"
else
  commit="$tag"
  summary=""
  # A lightweight tag has no message: git would give its commit's instead.
  if [ "$(git cat-file -t "refs/tags/$tag")" = tag ]; then
    summary="$(git tag --list --format='%(contents)' "$tag")"
  fi
fi

if [ -n "$summary" ]; then
  printf '%s\n\n' "$summary"
fi
echo "Image: \`ghcr.io/${owner,,}/helium-notes:${tag#v}\`"

# For a preview, HEAD itself may be the last release (nothing new to list).
from="$commit"
[ -n "${2:-}" ] || from="$commit^"
previous="$(git describe --tags --abbrev=0 --match 'v*' "$from" 2>/dev/null || true)"
if [ -n "$previous" ]; then
  echo
  echo "Changes since $previous:"
  echo
  git log --format='- %s' "$previous..$commit"
fi

#!/usr/bin/env bash
# Waits for the workflow of a pushed release tag, then checks what it published:
# the GitHub release and its announcement, and the image in the registry, under its version and as
# latest. Reads only, without an account: GitHub allows 60 requests an hour, so
# it asks every 20 seconds, for 15 minutes at most (45 requests).
#
# Usage: .claude/skills/release/scripts/watch.sh v1.2.3
#
# Ends with RELEASED (exit code 0), FAILED (1) or UNKNOWN (3).
set -euo pipefail

if [[ ! "${1:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: watch.sh v<version>" >&2
  exit 2
fi
tag="$1"
repo=dsolera/helium-notes
api="https://api.github.com/repos/$repo"
page="https://github.com/$repo/actions"

# The first value of a key in GitHub's JSON, which has one key per line.
value() { sed -n "s/^ *\"$1\": *\"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}\$/\1/p" | head -n 1; }

status=""
for ((i = 0; i < 45; i++)); do
  [ "$i" = 0 ] || sleep 20
  # A failed request is tried again at the next turn.
  run="$(curl -fsS --max-time 15 "$api/actions/workflows/image.yml/runs?branch=$tag&per_page=1")" || continue
  status="$(value status <<<"$run")"
  [ "$status" != completed ] || break
done

if [ "$status" != completed ]; then
  if [ -n "$status" ]; then
    echo "UNKNOWN: the workflow for $tag is still $status: $page"
  else
    echo "UNKNOWN: no workflow found for $tag, or GitHub could not be read: $page"
  fi
  exit 3
fi

id="$(value id <<<"$run")"
conclusion="$(value conclusion <<<"$run")"
echo "Workflow: $conclusion, $page/runs/$id"

if [ "$conclusion" != success ]; then
  echo "Jobs:"
  # Each job's own conclusion, then its name, are indented by 6 spaces, its steps' by more.
  curl -fsS --max-time 15 "$api/actions/runs/$id/jobs" |
    sed -n -e 's/^      "conclusion": "\{0,1\}\([^",]*\)"\{0,1\},$/\1/; t keep' \
      -e 's/^      "name": "\(.*\)",$/\1/; t show' -e d \
      -e ':keep' -e 'h; d' -e ':show' -e 'G; s/\(.*\)\n\(.*\)/  \1: \2/p' || echo "  could not be read"
fi

failed=0
unknown=0

# The answer, then its HTTP code on a last line.
answer="$(curl -sS --max-time 15 -w '\n%{http_code}' "$api/releases/tags/$tag" || true)"
code="${answer##*$'\n'}"
case "$code" in
  200)
    echo "GitHub release: https://github.com/$repo/releases/tag/$tag"
    # Its discussion, when it was announced: without one, the release stands all the same.
    discussion="$(value discussion_url <<<"$answer")"
    echo "Announcement: ${discussion:-MISSING, the release was not announced}"
    ;;
  404) echo "GitHub release: missing"; failed=1 ;;
  *) echo "GitHub release: could not be read (HTTP $code)"; unknown=1 ;;
esac

# The image's digest under a tag; nothing if there is none.
token="$(curl -fsS --max-time 15 "https://ghcr.io/token?scope=repository:$repo:pull" | sed 's/.*"token":"\([^"]*\)".*/\1/' || true)"
digest() {
  curl -fsSI --max-time 15 -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json" \
    "https://ghcr.io/v2/$repo/manifests/$1" 2>/dev/null |
    tr -d '\r' | sed -n 's/^docker-content-digest: //Ip' || true
}
if [ -z "$token" ]; then
  echo "Image: the registry could not be read"
  unknown=1
else
  image="$(digest "${tag#v}")"
  if [ -z "$image" ]; then
    echo "Image: ghcr.io/$repo:${tag#v} not found"
    failed=1
  elif [ "$image" != "$(digest latest)" ]; then
    echo "Image: ghcr.io/$repo:${tag#v} is there, but latest is another one"
    failed=1
  else
    echo "Image: ghcr.io/$repo:${tag#v}, also latest"
  fi
fi

if [ "$conclusion" != success ] || [ "$failed" = 1 ]; then
  echo "FAILED: $tag"
  exit 1
elif [ "$unknown" = 1 ]; then
  echo "UNKNOWN: $tag, see above"
  exit 3
fi
echo "RELEASED: $tag"

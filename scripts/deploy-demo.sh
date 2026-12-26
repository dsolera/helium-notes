#!/usr/bin/env bash
# Redeploys the public demo, which runs on Render, with a published image, and
# waits until it answers with that version. A demo keeps nothing: it starts
# again with the samples.
#
# Usage:
#   scripts/deploy-demo.sh [version]     # default: the version in package.json
#
# Settings, from the environment or from .env.demo at the top of this
# repository (not committed); the environment wins:
#   RENDER_HOOK_FILE  file holding the service's deploy hook, a secret: only
#                     its user should be able to read it                (required)
#   DEMO_URL          the demo's address, https://…; without it the deploy is
#                     started but not checked
#   DEMO_TIMEOUT      seconds to wait for the new version (default: 600);
#                     from the environment only
#
# Ends with DEPLOYED (exit code 0), STARTED (0, not checked), FAILED (1) or
# NOT SET UP (2).
set -euo pipefail

cd "$(dirname "$0")/.."

# .env.demo only fills in what the environment does not set.
hook_file="${RENDER_HOOK_FILE:-}"
url="${DEMO_URL:-}"
if [ -f .env.demo ]; then
  # shellcheck disable=SC1091
  . ./.env.demo
  hook_file="${hook_file:-${RENDER_HOOK_FILE:-}}"
  url="${url:-${DEMO_URL:-}}"
fi
url="${url%/}"

version="${1:-$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)}"
version="${version#v}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Not a version like 1.2.3: $version" >&2
  exit 1
fi

if [ -z "$hook_file" ] || [ ! -r "$hook_file" ]; then
  echo "NOT SET UP: set RENDER_HOOK_FILE, in .env.demo or the environment, to a file that can be read"
  exit 2
fi
hook="$(tr -d '[:space:]' < "$hook_file")"
if [[ ! "$hook" =~ ^https://api\.render\.com/deploy/[A-Za-z0-9-]+\?key=[A-Za-z0-9_-]+$ ]]; then
  echo "NOT SET UP: the file in RENDER_HOOK_FILE does not hold a Render deploy hook"
  exit 2
fi

# The hook goes to curl on its standard input, and its messages are not shown:
# the key must not be seen in the list of processes or in the output.
image="ghcr.io%2Fdsolera%2Fhelium-notes%3A$version"
code="$(printf 'url = "%s&imgURL=%s"\n' "$hook" "$image" |
  curl -s --max-time 60 -X POST -o /dev/null -w '%{http_code}' --config - || true)"
case "$code" in
  2??) echo "Render accepted the deploy of $version" ;;
  *)
    echo "FAILED: Render did not accept the deploy of $version (HTTP $code)"
    exit 1
    ;;
esac

if [ -z "$url" ]; then
  echo "STARTED: not checked, as DEMO_URL is not set"
  exit 0
fi

# The old version answers until the new one is ready, so it waits for the
# version, not just for an answer: every 10 seconds, 10 minutes at most.
running=""
deadline=$((SECONDS + ${DEMO_TIMEOUT:-600}))
while [ "$SECONDS" -lt "$deadline" ]; do
  running="$(curl -fsS --max-time 90 "$url/api/health" 2>/dev/null |
    sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' || true)"
  if [ "$running" = "$version" ]; then
    echo "DEPLOYED: the demo runs $version"
    exit 0
  fi
  sleep 10
done
if [ -n "$running" ]; then
  echo "FAILED: the demo still runs $running, not $version: see the service's events on Render"
else
  echo "FAILED: the demo does not answer: see the service's events on Render"
fi
exit 1

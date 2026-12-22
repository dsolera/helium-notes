#!/usr/bin/env bash
# Builds the Helium Notes container image, for linux/amd64 unless asked otherwise.
# Either platform builds on either kind of host (amd64 or arm64), with no
# emulation: the Dockerfile cross-compiles.
#
# Usage:
#   scripts/build-image.sh [--platform amd64|arm64] [--save FILE] [--no-prune] [extra docker build args...]
#
# Environment:
#   IMAGE        image name (default: helium-notes)
#   VERSION      image tag (default: the version in package.json, e.g. 0.1.0)
#   PLATFORM     amd64 or arm64 (default: amd64); --platform wins
#   KEEP_IMAGES  how many versions of IMAGE to keep after a build, the one just
#                built included (default: 3)
#   CACHE_SIZE   how much build cache to keep after a build (default: 2GB)
#
# The tags are the same for both platforms: building one replaces the other.
#
# After a successful build it prunes, unless --no-prune: older version tags of
# IMAGE beyond KEEP_IMAGES (an image a container uses is left alone), dangling
# images, and the build cache down to CACHE_SIZE, the least recently used
# first, so the next build still finds the Bun packages. On a Raspberry Pi's SD
# card every build otherwise leaves ~100 MB of image and more of cache behind.
#
# Examples:
#   scripts/build-image.sh
#   VERSION=0.1.0 scripts/build-image.sh
#   scripts/build-image.sh --platform arm64        # for an ARM host
#   scripts/build-image.sh --save helium-notes.tar     # also export for copying to another host
#   scripts/build-image.sh --no-cache
#   KEEP_IMAGES=5 scripts/build-image.sh         # keep more versions for rollbacks
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-helium-notes}"
VERSION="${VERSION:-$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)}"

PLATFORM="${PLATFORM:-amd64}"
KEEP_IMAGES="${KEEP_IMAGES:-3}"
CACHE_SIZE="${CACHE_SIZE:-2GB}"
PRUNE=1
SAVE_FILE=""
BUILD_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --platform)
      if [ $# -lt 2 ]; then
        echo "--platform needs amd64 or arm64" >&2
        exit 2
      fi
      PLATFORM="$2"
      shift 2
      ;;
    --platform=*)
      PLATFORM="${1#--platform=}"
      shift
      ;;
    --no-prune)
      PRUNE=0
      shift
      ;;
    --save)
      if [ $# -lt 2 ]; then
        echo "--save needs a file name" >&2
        exit 2
      fi
      SAVE_FILE="$2"
      shift 2
      ;;
    *)
      BUILD_ARGS+=("$1")
      shift
      ;;
  esac
done

case "$KEEP_IMAGES" in
  ''|*[!0-9]*|0)
    echo "KEEP_IMAGES must be a number of 1 or more: ${KEEP_IMAGES}" >&2
    exit 2
    ;;
esac

# linux/amd64 and plain amd64 both work.
PLATFORM="${PLATFORM#linux/}"
case "$PLATFORM" in
  amd64|arm64) ;;
  *)
    echo "Unsupported platform: ${PLATFORM} (use amd64 or arm64)" >&2
    exit 2
    ;;
esac

echo "Building ${IMAGE}:${VERSION} (linux/${PLATFORM})"
docker build \
  --platform "linux/${PLATFORM}" \
  --build-arg VERSION="${VERSION}" \
  --tag "${IMAGE}:${VERSION}" \
  --tag "${IMAGE}:latest" \
  "${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"}" \
  .

if [ -n "$SAVE_FILE" ]; then
  echo "Saving ${IMAGE}:${VERSION} to ${SAVE_FILE}"
  docker save --output "$SAVE_FILE" "${IMAGE}:${VERSION}" "${IMAGE}:latest"
fi

if [ "$PRUNE" = 1 ]; then
  # Version tags (1.2.3) of IMAGE other than this one, newest first; the
  # first KEEP_IMAGES - 1 stay, beside this one and latest.
  OLD_TAGS="$(docker image ls --format '{{.Tag}}' "${IMAGE}" \
    | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | grep -vxF "${VERSION}" \
    | sort -rV | tail -n +"${KEEP_IMAGES}" || true)"
  for tag in $OLD_TAGS; do
    if docker image rm "${IMAGE}:${tag}" >/dev/null 2>&1; then
      echo "Removed ${IMAGE}:${tag}"
    else
      echo "Kept ${IMAGE}:${tag} (in use)"
    fi
  done
  docker image prune --force >/dev/null
  echo "Pruning the build cache to ${CACHE_SIZE}"
  docker builder prune --force --max-used-space "${CACHE_SIZE}" | tail -n 1
fi

echo "Done: ${IMAGE}:${VERSION}"

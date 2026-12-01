#!/usr/bin/env bash
# Builds the Markling container image, for linux/amd64 unless asked otherwise.
# Either platform builds on either kind of host (amd64 or arm64), with no
# emulation: the Dockerfile cross-compiles.
#
# Usage:
#   scripts/build-image.sh [--platform amd64|arm64] [--save FILE] [extra docker build args...]
#
# Environment:
#   IMAGE     image name (default: markling)
#   VERSION   image tag (default: the version in package.json, e.g. 0.1.0)
#   PLATFORM  amd64 or arm64 (default: amd64); --platform wins
#
# The tags are the same for both platforms: building one replaces the other.
#
# Examples:
#   scripts/build-image.sh
#   VERSION=0.1.0 scripts/build-image.sh
#   scripts/build-image.sh --platform arm64        # for an ARM host
#   scripts/build-image.sh --save markling.tar     # also export for copying to the NAS
#   scripts/build-image.sh --no-cache
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-markling}"
VERSION="${VERSION:-$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)}"

PLATFORM="${PLATFORM:-amd64}"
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

echo "Done: ${IMAGE}:${VERSION}"

#!/usr/bin/env bash
# Builds the Markling container image (linux/amd64).
#
# Usage:
#   scripts/build-image.sh [--save FILE] [extra docker build args...]
#
# Environment:
#   IMAGE     image name (default: markling)
#   VERSION   image tag (default: derived from git, e.g. v0.1.0 or 1a2b3c4-dirty)
#
# Examples:
#   scripts/build-image.sh
#   VERSION=0.1.0 scripts/build-image.sh
#   scripts/build-image.sh --save markling.tar     # also export for copying to the NAS
#   scripts/build-image.sh --no-cache
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-markling}"
VERSION="${VERSION:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}"

SAVE_FILE=""
BUILD_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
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

echo "Building ${IMAGE}:${VERSION} (linux/amd64)"
docker build \
  --platform linux/amd64 \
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

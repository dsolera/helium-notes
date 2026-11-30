#!/usr/bin/env bash
# Builds the Markling image and copies it over SSH to another host as a
# compressed archive, ready to be loaded there with `docker load`.
# Nothing is pushed to a registry and nothing is started on that host.
#
# Usage:
#   scripts/copy-image.sh [--no-build] [extra docker build args...]
#
# Settings, from the environment or from .env.copy at the top of this
# repository (not committed):
#   COPY_HOST  SSH destination: a host alias from ~/.ssh/config or user@host  (required)
#   COPY_DIR   folder on that host for the archives                          (required)
#   IMAGE      image name  (default: markling)
#   VERSION    image tag   (default: the version in package.json)
#
# Examples:
#   scripts/copy-image.sh                  # build, then copy markling-<version>.tar.gz
#   scripts/copy-image.sh --no-build       # copy the image already built
#   COPY_HOST=me@192.168.1.10 COPY_DIR=/srv/images scripts/copy-image.sh
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -f .env.copy ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.copy
  set +a
fi

IMAGE="${IMAGE:-markling}"
VERSION="${VERSION:-$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)}"
export IMAGE VERSION

if [ -z "${COPY_HOST:-}" ] || [ -z "${COPY_DIR:-}" ]; then
  echo "Set COPY_HOST and COPY_DIR (in .env.copy or the environment), e.g." >&2
  echo "  COPY_HOST=me@192.168.1.10 COPY_DIR=/srv/images" >&2
  exit 2
fi

BUILD=1
BUILD_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    *) BUILD_ARGS+=("$arg") ;;
  esac
done

if [ "$BUILD" = 1 ]; then
  scripts/build-image.sh "${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"}"
elif ! docker image inspect "${IMAGE}:${VERSION}" >/dev/null 2>&1; then
  echo "No image ${IMAGE}:${VERSION}: build it first, or run without --no-build" >&2
  exit 1
fi

FILE="${IMAGE}-${VERSION}.tar.gz"
REMOTE_DIR="$(printf '%q' "$COPY_DIR")"
REMOTE_FILE="$(printf '%q' "${COPY_DIR}/${FILE}")"

# Streamed through ssh, so the host needs neither SFTP nor scp, and no copy is
# left here. Written to .part first: an interrupted copy never looks complete.
echo "Copying ${IMAGE}:${VERSION} to ${COPY_HOST}:${COPY_DIR}/${FILE}"
docker save "${IMAGE}:${VERSION}" "${IMAGE}:latest" \
  | gzip \
  | ssh "$COPY_HOST" "mkdir -p ${REMOTE_DIR} && cat > ${REMOTE_FILE}.part && mv ${REMOTE_FILE}.part ${REMOTE_FILE}"

cat <<EOF
Done: ${COPY_HOST}:${COPY_DIR}/${FILE}

On that host, load it (tags ${IMAGE}:${VERSION} and ${IMAGE}:latest):
  docker load -i "${COPY_DIR}/${FILE}"
EOF

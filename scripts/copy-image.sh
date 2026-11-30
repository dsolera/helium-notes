#!/usr/bin/env bash
# Builds the Markling image and copies it over SSH to another host as a
# compressed archive, ready to be loaded there with `docker load`.
# Nothing is pushed to a registry and nothing is started on that host.
#
# It connects first, so the user name and password are asked at the start,
# then builds and copies through that one connection. An SSH key accepted by
# the host is used when there is one; otherwise SSH asks for the password.
#
# Usage:
#   scripts/copy-image.sh [--no-build] [extra docker build args...]
#
# Settings, from the environment or from .env.copy at the top of this
# repository (not committed); the environment wins:
#   COPY_HOST  host name or address, a ~/.ssh/config alias, user@host,
#              optionally with :port                                      (required)
#   COPY_DIR   folder on that host for the archives                       (required)
#   COPY_PORT  SSH port   (default: the one in COPY_HOST, else 22 or the alias's Port)
#   COPY_USER  SSH user   (default: asked each time, unless COPY_HOST is user@host)
#   IMAGE      image name (default: markling)
#   VERSION    image tag  (default: the version in package.json)
#
# Examples:
#   scripts/copy-image.sh                  # build, then copy markling-<version>.tar.gz
#                                          # and point markling-latest.tar.gz at it
#   scripts/copy-image.sh --no-build       # copy the image already built
#   COPY_HOST=192.168.1.10:2222 COPY_DIR=/srv/images scripts/copy-image.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# .env.copy only fills in what the environment does not set.
SETTINGS=(COPY_HOST COPY_DIR COPY_PORT COPY_USER IMAGE VERSION)
if [ -f .env.copy ]; then
  declare -A FROM_ENV=()
  for name in "${SETTINGS[@]}"; do
    if [ -n "${!name:-}" ]; then FROM_ENV[$name]="${!name}"; fi
  done
  set -a
  # shellcheck disable=SC1091
  . ./.env.copy
  set +a
  for name in "${!FROM_ENV[@]}"; do
    printf -v "$name" '%s' "${FROM_ENV[$name]}"
  done
fi

IMAGE="${IMAGE:-markling}"
VERSION="${VERSION:-$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)}"
export IMAGE VERSION

if [ -z "${COPY_HOST:-}" ] || [ -z "${COPY_DIR:-}" ]; then
  echo "Set COPY_HOST and COPY_DIR (in .env.copy or the environment), e.g." >&2
  echo "  COPY_HOST=192.168.1.10:2222 COPY_DIR=/srv/images" >&2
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

if [ "$BUILD" = 0 ] && ! docker image inspect "${IMAGE}:${VERSION}" >/dev/null 2>&1; then
  echo "No image ${IMAGE}:${VERSION}: build it first, or run without --no-build" >&2
  exit 1
fi

# host:port (one colon only, so IPv6 addresses are left alone); COPY_PORT wins.
case "$COPY_HOST" in
  *:*:*) ;;
  *:*)
    COPY_PORT="${COPY_PORT:-${COPY_HOST##*:}}"
    COPY_HOST="${COPY_HOST%:*}"
    ;;
esac

SSH_OPTS=()
if [ -n "${COPY_PORT:-}" ]; then
  SSH_OPTS+=(-p "$COPY_PORT")
fi

case "$COPY_HOST" in
  *@*) ;;
  *)
    if [ -z "${COPY_USER:-}" ]; then
      # Offer the user SSH would pick (from ~/.ssh/config, or the local one).
      DEFAULT_USER="$(ssh -G "${SSH_OPTS[@]+"${SSH_OPTS[@]}"}" "$COPY_HOST" 2>/dev/null | sed -n 's/^user //p')"
      read -r -p "User on ${COPY_HOST} [${DEFAULT_USER}]: " COPY_USER </dev/tty
      COPY_USER="${COPY_USER:-$DEFAULT_USER}"
    fi
    SSH_OPTS+=(-l "$COPY_USER")
    ;;
esac

# One shared connection: the password (if any) is asked once, now, and the
# copy reuses it after the build.
SOCKET_DIR="$(mktemp -d)"
SOCKET="${SOCKET_DIR}/ssh"
cleanup() {
  ssh -S "$SOCKET" -O exit "$COPY_HOST" >/dev/null 2>&1 || true
  rm -rf "$SOCKET_DIR"
}
trap cleanup EXIT

echo "Connecting to ${COPY_HOST}"
ssh -M -S "$SOCKET" -fN "${SSH_OPTS[@]+"${SSH_OPTS[@]}"}" "$COPY_HOST"

if [ "$BUILD" = 1 ]; then
  scripts/build-image.sh "${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"}"
fi

# The archive carries <image>:latest too, for compose.image.yaml. It must be the
# same image as the version copied (it is not when copying an older version with
# --no-build), or the archive would hold two images and latest the wrong one.
if [ "$(docker image inspect -f '{{.Id}}' "${IMAGE}:latest" 2>/dev/null)" \
     != "$(docker image inspect -f '{{.Id}}' "${IMAGE}:${VERSION}")" ]; then
  echo "Tagging ${IMAGE}:${VERSION} as ${IMAGE}:latest"
  docker tag "${IMAGE}:${VERSION}" "${IMAGE}:latest"
fi

FILE="${IMAGE}-${VERSION}.tar.gz"
LATEST="${IMAGE}-latest.tar.gz"
REMOTE_DIR="$(printf '%q' "$COPY_DIR")"

# Streamed through ssh, so the host needs neither SFTP nor scp, and no copy is
# left here. Written to .part first: an interrupted copy never looks complete.
# Then <image>-latest.tar.gz, a relative symlink, is pointed at it, so scripts
# on the host can always load the same name; older versions stay for rollback.
echo "Copying ${IMAGE}:${VERSION} to ${COPY_HOST}:${COPY_DIR}/${FILE}"
docker save "${IMAGE}:${VERSION}" "${IMAGE}:latest" \
  | gzip \
  | ssh -S "$SOCKET" "${SSH_OPTS[@]+"${SSH_OPTS[@]}"}" "$COPY_HOST" \
      "mkdir -p ${REMOTE_DIR} && cd ${REMOTE_DIR} \
        && cat > $(printf '%q' "$FILE").part && mv $(printf '%q' "$FILE").part $(printf '%q' "$FILE") \
        && ln -sfn $(printf '%q' "$FILE") $(printf '%q' "$LATEST")"

cat <<EOF
Done: ${COPY_HOST}:${COPY_DIR}/${FILE}
      ${COPY_HOST}:${COPY_DIR}/${LATEST} -> ${FILE}

On that host, load it (tags ${IMAGE}:${VERSION} and ${IMAGE}:latest):
  docker load -i "${COPY_DIR}/${LATEST}"
EOF

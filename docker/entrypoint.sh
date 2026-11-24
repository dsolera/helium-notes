#!/bin/sh
# Starts Markling as an unprivileged user.
#
# Started as root (the default): drops to PUID:PGID, so files in /data belong
# to that user on the host. Started with `docker run --user ...`: runs as is.
set -eu

DATA_DIR="${MARKLING_DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-1000}"
  PGID="${PGID:-1000}"

  if [ "$PUID" = "0" ] || [ "$PGID" = "0" ]; then
    echo "Refusing to run Markling as root: set PUID and PGID to a non-zero user and group." >&2
    exit 1
  fi

  mkdir -p "$DATA_DIR"
  # Only the top-level folder: existing notes are never chowned.
  chown "$PUID:$PGID" "$DATA_DIR"

  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- "$@"
fi

exec "$@"

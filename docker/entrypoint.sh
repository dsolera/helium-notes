#!/bin/sh
# Starts Helium Notes as an unprivileged user.
#
# Started as root (the default): drops to PUID:PGID, so files in /data belong
# to that user on the host. Started with `docker run --user ...`: runs as is.
# Either way with no_new_privs: nothing it starts can gain rights (setuid programs).
set -eu

DATA_DIR="${HELIUM_DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-1000}"
  PGID="${PGID:-1000}"

  if [ "$PUID" = "0" ] || [ "$PGID" = "0" ]; then
    echo "Refusing to run Helium Notes as root: set PUID and PGID to a non-zero user and group." >&2
    exit 1
  fi

  mkdir -p "$DATA_DIR"
  # Only the top-level folder: existing notes are never chowned.
  chown "$PUID:$PGID" "$DATA_DIR"

  # A volume mounted inside the data folder (a shared folder at /data/notes/Shared)
  # makes Docker create the missing folders on the way to it as root (/data/notes)
  # before the container starts. Those still owned by root are given to the user
  # too; never the mounted folder itself, nor anything in it.
  while read -r _ _ _ _ mnt _; do
    case "$mnt" in "$DATA_DIR"/*) ;; *) continue ;; esac
    dir=$(dirname "$mnt")
    while [ "$dir" != "$DATA_DIR" ]; do
      if [ "$(stat -c %u "$dir")" = "0" ]; then
        chown "$PUID:$PGID" "$dir"
        echo "Gave $dir to $PUID:$PGID (created by Docker as root for the volume at $mnt)"
      fi
      dir=$(dirname "$dir")
    done
  done < /proc/self/mountinfo

  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups --no-new-privs -- "$@"
fi

exec setpriv --no-new-privs -- "$@"

import type { Database } from "bun:sqlite";

/**
 * Makes a small write that may be lost in a power cut (when a login or token was last used),
 * without waiting for the disk: SQLite waits in the server's one thread, so nothing else would be
 * answered for the seconds a sleeping disk takes to spin up. The next ordinary write (a login, one
 * ended, a token revoked) waits for the disk as always, and puts these on it too.
 */
export function quickWrite(db: Database, write: () => void): void {
  db.exec("PRAGMA synchronous = NORMAL");
  try {
    write();
  } finally {
    db.exec("PRAGMA synchronous = FULL");
  }
}

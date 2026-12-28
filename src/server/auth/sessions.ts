import { quickWrite } from "./quick-write";
import { Database } from "bun:sqlite";
import { OAUTH_TABLES, OAUTH_USED_TABLE } from "./oauth-store";
import { TOKENS_TABLE } from "./tokens";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A session ends after this long without any request from its device. There is no absolute
 * limit: a session in use lasts until logout or until it is ended from the sessions page.
 */
export const SESSION_IDLE_TIMEOUT_MS = 30 * DAY_MS;

/** A demo's visitors' sessions end after this long unused (Requirements: 56): each visitor gets one. */
export const DEMO_SESSION_IDLE_MS = DAY_MS;

/** `last_used_at` (and the cookie's expiry) is renewed at most this often, not on every request. */
const TOUCH_INTERVAL_MS = 60 * 1000;

const MAX_TOKEN_LENGTH = 128;
const MAX_USER_AGENT_LENGTH = 512;
/** An IPv6 address written in full is 39 characters; anything longer is not an address. */
const MAX_IP_LENGTH = 64;

export interface Session {
  /** Public identifier, shown on the sessions page and used to end the session. */
  id: string;
  createdAt: number;
  lastUsedAt: number;
  userAgent: string;
  /** Logged in from the installed PWA rather than a browser tab. */
  installed: boolean;
  /** The client address of its latest request (net.ts, `clientAddress`); null when not known. */
  lastIp: string | null;
  /** This device gets the notifications of tasks due (a Web Push subscription is kept for it, push.ts). */
  notifications: boolean;
}

interface Row {
  id: string;
  created_at: number;
  last_used_at: number;
  user_agent: string;
  installed: number;
  last_ip: string | null;
  notifications: number;
}

const COLUMNS = "id, created_at, last_used_at, user_agent, installed, last_ip, push IS NOT NULL AS notifications";

/**
 * Login sessions, one per device and browser, in a SQLite database in the data volume.
 *
 * Unlike the search index this database is not rebuildable: deleting it logs out every device.
 * Only a SHA-256 hash of each session token is stored, so a copy of the database (for example
 * in a backup) cannot be used to log in.
 */
export class SessionStore {
  /** The database, which also holds the access tokens (tokens.ts). */
  readonly db: Database;

  constructor(
    file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.db = new Database(file, { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.migrate();
  }

  private migrate(): void {
    const { user_version: version } = this.db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
    if (version < 1) {
      this.db.exec(`
        CREATE TABLE sessions (
          id           TEXT PRIMARY KEY,
          token_hash   TEXT NOT NULL UNIQUE,
          created_at   INTEGER NOT NULL,
          last_used_at INTEGER NOT NULL,
          user_agent   TEXT NOT NULL,
          installed    INTEGER NOT NULL DEFAULT 0
        );
        PRAGMA user_version = 1;
      `);
    }
    if (version < 2) {
      // The address of each session's latest request, shown on the Account page (null until its next one).
      this.db.exec(`
        ALTER TABLE sessions ADD COLUMN last_ip TEXT;
        PRAGMA user_version = 2;
      `);
    }
    if (version < 3) {
      // The device's Web Push subscription (JSON), for the notifications of tasks due (push.ts):
      // kept with the session, so it goes when the session ends.
      this.db.exec(`
        ALTER TABLE sessions ADD COLUMN push TEXT;
        PRAGMA user_version = 3;
      `);
    }
    if (version < 4) {
      // Access tokens for agent access and the REST API (tokens.ts): beside the sessions, not in them.
      this.db.exec(`
        ${TOKENS_TABLE}
        PRAGMA user_version = 4;
      `);
    }
    if (version < 5) {
      // OAuth (oauth-store.ts): registered clients and the grants a user allowed, each with its
      // refresh token's hash; access tokens issued through OAuth sit in `tokens`, tied to their grant.
      this.db.exec(`
        ALTER TABLE tokens ADD COLUMN grant_id TEXT;
        ${OAUTH_TABLES}
        PRAGMA user_version = 5;
      `);
    }
    if (version < 6) {
      // Refresh tokens already replaced, so that one sent again ends its grant (oauth-store.ts).
      this.db.exec(`
        ${OAUTH_USED_TABLE}
        PRAGMA user_version = 6;
      `);
    }
  }

  /** Creates a session and returns it with its secret token (to be put in the cookie). */
  create(userAgent: string, installed: boolean, ip?: string): { session: Session; token: string } {
    const now = this.now();
    const session: Session = {
      id: randomToken(16),
      createdAt: now,
      lastUsedAt: now,
      userAgent: userAgent.slice(0, MAX_USER_AGENT_LENGTH),
      installed,
      lastIp: cleanIp(ip),
      notifications: false,
    };
    const token = randomToken(32);
    this.db
      .query(
        `INSERT INTO sessions (id, token_hash, created_at, last_used_at, user_agent, installed, last_ip)
         VALUES ($id, $tokenHash, $createdAt, $lastUsedAt, $userAgent, $installed, $lastIp)`,
      )
      .run({
        id: session.id,
        tokenHash: hashToken(token),
        createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt,
        userAgent: session.userAgent,
        installed: installed ? 1 : 0,
        lastIp: session.lastIp,
      });
    return { session, token };
  }

  /**
   * Returns the session for a token, or null when it does not exist or has expired. Records the
   * use; `renewed` tells that it was recorded now, so the cookie's expiry should be renewed too.
   * The client address `ip` is recorded at once when it changed (a phone moving from Wi-Fi to
   * mobile data), not only once a minute like the time.
   */
  validate(token: string, ip?: string): { session: Session; renewed: boolean } | null {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;
    const tokenHash = hashToken(token);
    const row = this.db
      .query<Row, { tokenHash: string }>(`SELECT ${COLUMNS} FROM sessions WHERE token_hash = $tokenHash`)
      .get({ tokenHash });
    if (!row) return null;

    const now = this.now();
    if (now - row.last_used_at > SESSION_IDLE_TIMEOUT_MS) {
      this.delete(row.id);
      return null;
    }
    const renewed = now - row.last_used_at > TOUCH_INTERVAL_MS;
    const address = cleanIp(ip) ?? row.last_ip;
    if (renewed || address !== row.last_ip) {
      quickWrite(this.db, () => this.db.query("UPDATE sessions SET last_used_at = $now, last_ip = $ip WHERE id = $id").run({ now, ip: address, id: row.id }));
      row.last_used_at = now;
      row.last_ip = address;
    }
    return { session: toSession(row), renewed };
  }

  /** All active sessions, most recently used first. */
  list(): Session[] {
    return this.db
      .query<Row, []>(`SELECT ${COLUMNS} FROM sessions ORDER BY last_used_at DESC`)
      .all()
      .map(toSession);
  }

  /** Keeps (or with null removes) the Web Push subscription of a session, as JSON. */
  setPush(id: string, subscription: string | null): boolean {
    return this.db.query("UPDATE sessions SET push = $push WHERE id = $id").run({ id, push: subscription }).changes > 0;
  }

  /** The sessions with a Web Push subscription, with it (JSON). */
  pushSubscriptions(): { id: string; push: string }[] {
    return this.db.query<{ id: string; push: string }, []>("SELECT id, push FROM sessions WHERE push IS NOT NULL").all();
  }

  delete(id: string): boolean {
    return this.db.query("DELETE FROM sessions WHERE id = $id").run({ id }).changes > 0;
  }

  deleteByToken(token: string): boolean {
    if (!token || token.length > MAX_TOKEN_LENGTH) return false;
    return this.db.query("DELETE FROM sessions WHERE token_hash = $tokenHash").run({ tokenHash: hashToken(token) })
      .changes > 0;
  }

  /** Ends every session except the given one. Returns how many were ended. */
  deleteAllExcept(id: string): number {
    return this.db.query("DELETE FROM sessions WHERE id != $id").run({ id }).changes;
  }

  deleteAll(): number {
    return this.db.query("DELETE FROM sessions").run().changes;
  }

  /** Removes sessions that have been idle for longer than `idleMs`. */
  prune(idleMs = SESSION_IDLE_TIMEOUT_MS): number {
    return this.db
      .query("DELETE FROM sessions WHERE last_used_at < $cutoff")
      .run({ cutoff: this.now() - idleMs }).changes;
  }

  close(): void {
    this.db.close();
  }
}

function toSession(row: Row): Session {
  return {
    id: row.id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    userAgent: row.user_agent,
    installed: row.installed === 1,
    lastIp: row.last_ip,
    notifications: row.notifications === 1,
  };
}

function cleanIp(ip: string | undefined): string | null {
  return ip && ip.length <= MAX_IP_LENGTH ? ip : null;
}

function randomToken(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

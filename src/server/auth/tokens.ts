import { quickWrite } from "./quick-write";
import type { Database } from "bun:sqlite";

/**
 * Access tokens for agent access (Requirements: 42) and the REST API (43), kept in the sessions
 * database (`.auth/sessions.db`, table `tokens`, made by SessionStore's migrations) but apart from
 * the sessions: a token never logs in to the app, and a session's cookie never works where a
 * token is asked for (decisions.md, "Agent access through MCP"). Only a SHA-256 hash of each token
 * is kept, as for sessions.
 */

/** What a token may do: `read` only reads; `write` may also create, change and rename. */
export type TokenScope = "read" | "write";

/** Where a token works: the MCP server (`/api/mcp`) and the REST API (`/api/v1`). */
export type TokenInterface = "mcp" | "rest";

export const TOKEN_INTERFACES: readonly TokenInterface[] = ["mcp", "rest"];

/** How a token was issued: made by hand on the Account page, or through OAuth (not built). */
export type TokenIssue = "manual" | "oauth";

/** The prefix of a token made by hand, so it is recognised in logs and config files. */
export const MANUAL_PREFIX = "hn_";

/** The prefix of an access token issued through OAuth (oauth.ts). */
export const OAUTH_PREFIX = "hno_";

/** A token's name is shown on the Account page; enough for "Claude Code on the laptop". */
export const MAX_TOKEN_NAME_LENGTH = 100;

/** At most this many tokens: plenty for one person, and a page that lists them stays short. */
export const MAX_TOKENS = 100;

const DAY_MS = 24 * 60 * 60 * 1000;
/** `last_used_at` is recorded at most this often, not on every request. */
const TOUCH_INTERVAL_MS = 60 * 1000;
/** `hn_` and 43 characters of base64url (32 bytes); anything much longer is not a token. */
const MAX_TOKEN_LENGTH = 128;
const MAX_IP_LENGTH = 64;

export interface TokenInfo {
  /** Public identifier, used to revoke it. */
  id: string;
  name: string;
  scope: TokenScope;
  interfaces: TokenInterface[];
  issued: TokenIssue;
  createdAt: number;
  /** When it stops working; null for never. */
  expiresAt: number | null;
  /** Its last use, and from which address; null until used. */
  lastUsedAt: number | null;
  lastIp: string | null;
  /** The OAuth grant it was issued for (oauth-store.ts); null for a token made by hand. */
  grantId: string | null;
}

interface Row {
  id: string;
  name: string;
  scope: string;
  interfaces: string;
  issued: string;
  created_at: number;
  expires_at: number | null;
  last_used_at: number | null;
  last_ip: string | null;
  grant_id: string | null;
}

const COLUMNS = "id, name, scope, interfaces, issued, created_at, expires_at, last_used_at, last_ip, grant_id";

/** The `tokens` table, created by SessionStore's migration to version 4. */
export const TOKENS_TABLE = `
  CREATE TABLE tokens (
    id           TEXT PRIMARY KEY,
    token_hash   TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    scope        TEXT NOT NULL,
    interfaces   TEXT NOT NULL,
    issued       TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER,
    last_used_at INTEGER,
    last_ip      TEXT
  );
`;

export class TokenStore {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** Makes a token by hand and returns it with its secret, shown once and never kept. Null days: never expires. */
  create(options: { name: string; scope: TokenScope; interfaces: TokenInterface[]; expiresInDays: number | null }): {
    info: TokenInfo;
    token: string;
  } {
    const now = this.now();
    const info: TokenInfo = {
      id: randomToken(16),
      name: options.name.slice(0, MAX_TOKEN_NAME_LENGTH),
      scope: options.scope,
      interfaces: TOKEN_INTERFACES.filter((i) => options.interfaces.includes(i)),
      issued: "manual",
      createdAt: now,
      expiresAt: options.expiresInDays === null ? null : now + options.expiresInDays * DAY_MS,
      lastUsedAt: null,
      lastIp: null,
      grantId: null,
    };
    const token = MANUAL_PREFIX + randomToken(32);
    this.db
      .query(
        `INSERT INTO tokens (id, token_hash, name, scope, interfaces, issued, created_at, expires_at)
         VALUES ($id, $tokenHash, $name, $scope, $interfaces, $issued, $createdAt, $expiresAt)`,
      )
      .run({
        id: info.id,
        tokenHash: hashToken(token),
        name: info.name,
        scope: info.scope,
        interfaces: info.interfaces.join(","),
        issued: info.issued,
        createdAt: info.createdAt,
        expiresAt: info.expiresAt,
      });
    return { info, token };
  }

  /**
   * Issues an access token through OAuth for a grant (oauth.ts): short-lived, named after the
   * client, with the grant's scope and interfaces. Returned with its secret, never kept.
   */
  createForGrant(options: { grantId: string; name: string; scope: TokenScope; interfaces: TokenInterface[]; lifetimeMs: number }): string {
    const now = this.now();
    const token = OAUTH_PREFIX + randomToken(32);
    this.db
      .query(
        `INSERT INTO tokens (id, token_hash, name, scope, interfaces, issued, created_at, expires_at, grant_id)
         VALUES ($id, $tokenHash, $name, $scope, $interfaces, 'oauth', $createdAt, $expiresAt, $grantId)`,
      )
      .run({
        id: randomToken(16),
        tokenHash: hashToken(token),
        name: options.name.slice(0, MAX_TOKEN_NAME_LENGTH),
        scope: options.scope,
        interfaces: TOKEN_INTERFACES.filter((i) => options.interfaces.includes(i)).join(","),
        createdAt: now,
        expiresAt: now + options.lifetimeMs,
        grantId: options.grantId,
      });
    return token;
  }

  /** Revokes the access tokens of a grant: when it is revoked, or when its refresh token is used. */
  deleteForGrant(grantId: string): number {
    return this.db.query("DELETE FROM tokens WHERE grant_id = $grantId").run({ grantId }).changes;
  }

  /**
   * The token sent, if it exists, has not expired and works on `iface`; null otherwise (an
   * expired one is deleted). Records the use: the time at most once a minute, the address at once
   * when it changed. The scope is the caller's to check. `refused` is told why one is refused,
   * for the log: never the token itself, only its name when it is known.
   */
  validate(token: string, iface: TokenInterface, ip?: string, refused?: (reason: string) => void): TokenInfo | null {
    if (!token || token.length > MAX_TOKEN_LENGTH) {
      refused?.("unknown token");
      return null;
    }
    const row = this.db
      .query<Row, { tokenHash: string }>(`SELECT ${COLUMNS} FROM tokens WHERE token_hash = $tokenHash`)
      .get({ tokenHash: hashToken(token) });
    if (!row) {
      refused?.("unknown or revoked token");
      return null;
    }
    const now = this.now();
    if (row.expires_at !== null && now >= row.expires_at) {
      this.delete(row.id);
      refused?.(`token "${row.name}" expired`);
      return null;
    }
    const info = toInfo(row);
    if (!info.interfaces.includes(iface)) {
      refused?.(`token "${row.name}" not made for ${iface === "mcp" ? "MCP" : "the REST API"}`);
      return null;
    }
    const address = ip && ip.length <= MAX_IP_LENGTH ? ip : row.last_ip;
    if (row.last_used_at === null || now - row.last_used_at > TOUCH_INTERVAL_MS || address !== row.last_ip) {
      quickWrite(this.db, () => this.db.query("UPDATE tokens SET last_used_at = $now, last_ip = $ip WHERE id = $id").run({ now, ip: address, id: row.id }));
      info.lastUsedAt = now;
      info.lastIp = address;
    }
    return info;
  }

  /** Every token made by hand and not expired, the most recently made first (OAuth's are listed by grant). */
  list(): TokenInfo[] {
    this.prune();
    return this.db
      .query<Row, []>(`SELECT ${COLUMNS} FROM tokens WHERE grant_id IS NULL ORDER BY created_at DESC, rowid DESC`)
      .all()
      .map(toInfo);
  }

  /** How many tokens were made by hand (the limit of MAX_TOKENS). */
  count(): number {
    return this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM tokens WHERE grant_id IS NULL").get()!.n;
  }

  /** Revokes one token. */
  delete(id: string): boolean {
    return this.db.query("DELETE FROM tokens WHERE id = $id").run({ id }).changes > 0;
  }

  /**
   * Takes an interface away from every token: a token made only for it is deleted, one made for
   * it and the other keeps the other (agent access or the REST API turned off). How many were
   * deleted and how many kept their other interface.
   */
  revokeInterface(iface: TokenInterface): { deleted: number; narrowed: number } {
    const deleted = this.db.query("DELETE FROM tokens WHERE interfaces = $iface").run({ iface }).changes;
    let narrowed = 0;
    for (const row of this.db.query<{ id: string; interfaces: string }, []>("SELECT id, interfaces FROM tokens").all()) {
      const list = row.interfaces.split(",");
      if (!list.includes(iface)) continue;
      const rest = list.filter((i) => i !== iface).join(",");
      this.db.query("UPDATE tokens SET interfaces = $rest WHERE id = $id").run({ rest, id: row.id });
      narrowed++;
    }
    return { deleted, narrowed };
  }

  /** Revokes every token (`helium reset-password`). */
  deleteAll(): number {
    return this.db.query("DELETE FROM tokens").run().changes;
  }

  /** Removes the tokens past their expiry. */
  prune(): number {
    return this.db.query("DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at <= $now").run({ now: this.now() }).changes;
  }
}

function toInfo(row: Row): TokenInfo {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope === "write" ? "write" : "read",
    interfaces: TOKEN_INTERFACES.filter((i) => row.interfaces.split(",").includes(i)),
    issued: row.issued === "oauth" ? "oauth" : "manual",
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    lastIp: row.last_ip,
    grantId: row.grant_id,
  };
}

function randomToken(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

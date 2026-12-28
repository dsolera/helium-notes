import { quickWrite } from "./quick-write";
import type { Database } from "bun:sqlite";
import type { TokenInterface, TokenScope } from "./tokens";

/**
 * OAuth's records (oauth.ts), in the sessions database beside the tokens: the clients registered
 * through Dynamic Client Registration (RFC 7591), and the grants the user allowed on the consent
 * page, each with the hash of its current refresh token. A grant's access tokens are rows of
 * `tokens` (tokens.ts) tied to it by `grant_id`. Only hashes of secrets are kept.
 */

/** The tables, created by SessionStore's migration to version 5. */
export const OAUTH_TABLES = `
  CREATE TABLE oauth_clients (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE oauth_grants (
    id                 TEXT PRIMARY KEY,
    client_id          TEXT NOT NULL,
    client_name        TEXT NOT NULL,
    redirect_host      TEXT NOT NULL,
    scope              TEXT NOT NULL,
    interfaces         TEXT NOT NULL,
    created_at         INTEGER NOT NULL,
    last_used_at       INTEGER,
    last_ip            TEXT,
    refresh_hash       TEXT NOT NULL UNIQUE,
    refresh_expires_at INTEGER NOT NULL
  );
`;

/**
 * Refresh tokens already replaced, by hash (version 6), kept as long as one lasts: one of them sent
 * again is a sign that it was copied (rotate).
 */
export const OAUTH_USED_TABLE = `
  CREATE TABLE oauth_used_refresh (
    hash     TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL,
    used_at  INTEGER NOT NULL
  );
`;

/** A refresh token's prefix, so it is recognised in logs. */
export const REFRESH_PREFIX = "hnr_";

/** A refresh token lasts this long from its last use: a connection used once a quarter stays. */
export const REFRESH_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * A replaced refresh token sent again within this long is only refused: an app asking twice at
 * once, or trying again as an answer got lost. Later, the grant ends.
 */
export const REUSE_GRACE_MS = 60 * 1000;

/** At most this many registered clients: registration is open to anyone, so it is bounded. */
export const MAX_CLIENTS = 50;

/** A client registered but never allowed by the user is forgotten after this long. */
const UNUSED_CLIENT_MS = 24 * 60 * 60 * 1000;

const TOUCH_INTERVAL_MS = 60 * 1000;
const MAX_IP_LENGTH = 64;

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
  createdAt: number;
}

export interface Grant {
  id: string;
  clientId: string;
  /** The client's name as it registered (self-asserted), shown with the host it redirects to. */
  clientName: string;
  redirectHost: string;
  scope: TokenScope;
  interfaces: TokenInterface[];
  createdAt: number;
  lastUsedAt: number | null;
  lastIp: string | null;
  /** When it ends unless its refresh token is used again before. */
  expiresAt: number;
}

interface GrantRow {
  id: string;
  client_id: string;
  client_name: string;
  redirect_host: string;
  scope: string;
  interfaces: string;
  created_at: number;
  last_used_at: number | null;
  last_ip: string | null;
  refresh_expires_at: number;
}

const GRANT_COLUMNS = "id, client_id, client_name, redirect_host, scope, interfaces, created_at, last_used_at, last_ip, refresh_expires_at";

/** An authorization code given and not exchanged yet (oauth.ts), by its hash, in memory only. */
export interface PendingCode {
  clientId: string;
  redirectUri: string;
  redirectHost: string;
  challenge: string;
  scope: TokenScope;
  resource: string;
  expiresAt: number;
}

export class OAuthStore {
  /** Here, not in the routes, so that whatever revokes the grants ends the codes on their way too. */
  readonly codes = new Map<string, PendingCode>();

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** Registers a client; null when there are too many already (after forgetting unused ones). */
  register(name: string, redirectUris: string[]): OAuthClient | null {
    this.pruneClients();
    const count = this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM oauth_clients").get()!.n;
    if (count >= MAX_CLIENTS) return null;
    const client: OAuthClient = { id: randomToken(16), name, redirectUris, createdAt: this.now() };
    this.db
      .query("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ($id, $name, $uris, $createdAt)")
      .run({ id: client.id, name, uris: JSON.stringify(redirectUris), createdAt: client.createdAt });
    return client;
  }

  client(id: string): OAuthClient | null {
    if (!id || id.length > 128) return null;
    const row = this.db
      .query<{ id: string; name: string; redirect_uris: string; created_at: number }, { id: string }>("SELECT * FROM oauth_clients WHERE id = $id")
      .get({ id });
    return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[], createdAt: row.created_at } : null;
  }

  /** Creates a grant the user allowed, with its first refresh token (returned, never kept). */
  createGrant(options: { client: OAuthClient; redirectHost: string; scope: TokenScope; interfaces: TokenInterface[] }): { grant: Grant; refreshToken: string } {
    const now = this.now();
    const refreshToken = REFRESH_PREFIX + randomToken(32);
    const id = randomToken(16);
    this.db
      .query(
        `INSERT INTO oauth_grants (id, client_id, client_name, redirect_host, scope, interfaces, created_at, refresh_hash, refresh_expires_at)
         VALUES ($id, $clientId, $clientName, $redirectHost, $scope, $interfaces, $createdAt, $refreshHash, $expiresAt)`,
      )
      .run({
        id,
        clientId: options.client.id,
        clientName: options.client.name,
        redirectHost: options.redirectHost,
        scope: options.scope,
        interfaces: options.interfaces.join(","),
        createdAt: now,
        refreshHash: hashToken(refreshToken),
        expiresAt: now + REFRESH_LIFETIME_MS,
      });
    return { grant: this.grant(id)!, refreshToken };
  }

  grant(id: string): Grant | null {
    const row = this.db.query<GrantRow, { id: string }>(`SELECT ${GRANT_COLUMNS} FROM oauth_grants WHERE id = $id`).get({ id });
    return row ? toGrant(row) : null;
  }

  /**
   * Uses a refresh token: the grant it belongs to, with a new refresh token replacing it (the old
   * one stops working, OAuth 2.1's rotation for public clients) and its 90 days counted again.
   * Null when the token is unknown, already used, expired, or not the client's. One used already
   * is held by two, the app and someone who copied it, and which of them renewed it cannot be
   * told: past REUSE_GRACE_MS the grant ends for both (OAuth 2.1), and `reused` is told its app.
   */
  rotate(refreshToken: string, clientId: string, ip?: string, reused?: (grant: Grant) => void): { grant: Grant; refreshToken: string } | null {
    if (!refreshToken || refreshToken.length > 128) return null;
    const row = this.db
      .query<GrantRow, { hash: string }>(`SELECT ${GRANT_COLUMNS} FROM oauth_grants WHERE refresh_hash = $hash`)
      .get({ hash: hashToken(refreshToken) });
    const now = this.now();
    if (!row) {
      const used = this.db
        .query<{ grant_id: string; used_at: number }, { hash: string }>("SELECT grant_id, used_at FROM oauth_used_refresh WHERE hash = $hash")
        .get({ hash: hashToken(refreshToken) });
      const grant = used && now - used.used_at > REUSE_GRACE_MS ? this.grant(used.grant_id) : null;
      if (grant && grant.clientId === clientId) {
        this.deleteGrant(grant.id);
        reused?.(grant);
      }
      return null;
    }
    if (row.client_id !== clientId) return null;
    if (now >= row.refresh_expires_at) {
      this.deleteGrant(row.id);
      return null;
    }
    const next = REFRESH_PREFIX + randomToken(32);
    this.db.query("DELETE FROM oauth_used_refresh WHERE used_at < $cutoff").run({ cutoff: now - REFRESH_LIFETIME_MS });
    this.db.query("INSERT OR REPLACE INTO oauth_used_refresh (hash, grant_id, used_at) VALUES ($hash, $id, $now)").run({ hash: hashToken(refreshToken), id: row.id, now });
    this.db
      .query("UPDATE oauth_grants SET refresh_hash = $hash, refresh_expires_at = $expiresAt, last_used_at = $now, last_ip = COALESCE($ip, last_ip) WHERE id = $id")
      .run({ hash: hashToken(next), expiresAt: now + REFRESH_LIFETIME_MS, now, ip: cleanIp(ip), id: row.id });
    return { grant: this.grant(row.id)!, refreshToken: next };
  }

  /** Records a use of one of the grant's access tokens: the time at most once a minute, the address when it changed. */
  touch(id: string, ip?: string): void {
    const row = this.db.query<{ last_used_at: number | null; last_ip: string | null }, { id: string }>("SELECT last_used_at, last_ip FROM oauth_grants WHERE id = $id").get({ id });
    if (!row) return;
    const now = this.now();
    const address = cleanIp(ip) ?? row.last_ip;
    if (row.last_used_at === null || now - row.last_used_at > TOUCH_INTERVAL_MS || address !== row.last_ip) {
      quickWrite(this.db, () => this.db.query("UPDATE oauth_grants SET last_used_at = $now, last_ip = $ip WHERE id = $id").run({ now, ip: address, id }));
    }
  }

  /** Every grant not expired, the most recent first. */
  grants(): Grant[] {
    this.db.query("DELETE FROM oauth_grants WHERE refresh_expires_at <= $now").run({ now: this.now() });
    return this.db.query<GrantRow, []>(`SELECT ${GRANT_COLUMNS} FROM oauth_grants ORDER BY created_at DESC, rowid DESC`).all().map(toGrant);
  }

  /** Revokes a grant: its refresh token stops working (its access tokens are deleted by the caller). */
  deleteGrant(id: string): boolean {
    this.db.query("DELETE FROM oauth_used_refresh WHERE grant_id = $id").run({ id });
    return this.db.query("DELETE FROM oauth_grants WHERE id = $id").run({ id }).changes > 0;
  }

  /** Everything OAuth holds, for `helium reset-password`. */
  deleteAll(): void {
    this.codes.clear();
    this.db.exec("DELETE FROM oauth_grants; DELETE FROM oauth_clients; DELETE FROM oauth_used_refresh;");
  }

  /** Forgets clients registered more than a day ago that the user never allowed. */
  private pruneClients(): void {
    this.db
      .query("DELETE FROM oauth_clients WHERE created_at < $cutoff AND id NOT IN (SELECT client_id FROM oauth_grants)")
      .run({ cutoff: this.now() - UNUSED_CLIENT_MS });
  }
}

function toGrant(row: GrantRow): Grant {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    redirectHost: row.redirect_host,
    scope: row.scope === "write" ? "write" : "read",
    interfaces: row.interfaces.split(",").filter((i): i is TokenInterface => i === "mcp" || i === "rest"),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    lastIp: row.last_ip,
    expiresAt: row.refresh_expires_at,
  };
}

function cleanIp(ip: string | undefined): string | null {
  return ip && ip.length <= MAX_IP_LENGTH ? ip : null;
}

function randomToken(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

export function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

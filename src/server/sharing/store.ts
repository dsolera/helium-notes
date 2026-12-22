/**
 * What shared folders keep (Requirements: 55; decisions.md, "Shared folders between instances"),
 * in `.auth/sharing.db`: beside the sessions, as it holds the keys the instances call each other
 * with, and so out of the ZIP download (a restored copy must not sync against records it no
 * longer matches).
 *
 * - **Instance:** this Helium Notes' own id, made once, never changed: how the other side tells it
 *   apart (its name, `instance.name`, is only for people).
 * - **Share:** a folder here (`root`, in the notes folder) and the id every instance sharing it
 *   knows it by, the same on each side, whatever each calls the folder.
 * - **Link:** this instance's connection to one other instance for a share: who it is and where,
 *   the two keys (the hash of the one it calls us with, the one we call it with), the record of
 *   the last sync (`base`: each path with the version both sides had), and its state. A share
 *   holds a list of links; the app makes one per share for now (one peer per folder), so more
 *   peers later need no change here.
 * - **Pending renames:** the renames Helium Notes made in a shared folder, kept per link until the
 *   other side has made them too.
 * - **Invitations:** one per share while it waits, by the hash of its secret, used once.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AUTH_DIR } from "../auth/auth";

export const SHARING_FILE = "sharing.db";

/** Which side of a link runs the sync: the one that accepted the invitation, which can reach the other. */
export type LinkRole = "driver" | "passive";

/**
 * A link's state, as the Shares page shows it: syncing as it should; the other side unreachable
 * or refusing (`error`, why in `detail`); deletions held back (`held`); the folder gone here
 * (`folder_missing`); the share ended by the other side (`ended`).
 */
export type LinkState = "ok" | "error" | "held" | "folder_missing" | "ended";

export interface Share {
  id: string;
  /** The shared folder, in the notes folder (`Family/Garden`). */
  root: string;
  createdAt: number;
}

export interface Link {
  id: string;
  shareId: string;
  role: LinkRole;
  peerId: string;
  peerName: string;
  /** The other side's address (`https://notes.example.com`). */
  peerUrl: string;
  /** The key this instance calls the other side with. */
  tokenOut: string;
  createdAt: number;
  /** When a sync last ended without an error (the driver), or when the other side last synced (the passive side). */
  lastSyncAt: number | null;
  /** When the other side last called this one. */
  lastSeenAt: number | null;
  state: LinkState;
  /** What goes with the state: an error's code, the deletions held (`{count, total, side}`). */
  detail: Record<string, unknown> | null;
  /** The user let the deletions held back be made (once). */
  approveDeletes: boolean;
  /** The other side's state, as the driver reported it last (the passive side shows it). */
  peerState: { state: LinkState; detail: Record<string, unknown> | null; at: number } | null;
}

/** One path in the record of the last sync: its version on both sides then, and a note's text (for merging). */
export interface BaseEntry {
  path: string;
  version: string;
  text: string | null;
}

export interface PendingRename {
  id: number;
  kind: "note" | "file";
  /** Paths in the shared folder, with `.md` for notes. */
  from: string;
  to: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS instance (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS shares (
    id         TEXT PRIMARY KEY,
    root       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invitations (
    share_id    TEXT PRIMARY KEY,
    secret_hash TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS links (
    id              TEXT PRIMARY KEY,
    share_id        TEXT NOT NULL,
    role            TEXT NOT NULL,
    peer_id         TEXT NOT NULL,
    peer_name       TEXT NOT NULL,
    peer_url        TEXT NOT NULL,
    token_in_hash   TEXT NOT NULL UNIQUE,
    token_out       TEXT NOT NULL,
    created_at      INTEGER NOT NULL,
    last_sync_at    INTEGER,
    last_seen_at    INTEGER,
    state           TEXT NOT NULL DEFAULT 'ok',
    detail          TEXT,
    approve_deletes INTEGER NOT NULL DEFAULT 0,
    peer_state      TEXT
  );
  CREATE TABLE IF NOT EXISTS base (
    link_id TEXT NOT NULL,
    key     TEXT NOT NULL,
    path    TEXT NOT NULL,
    version TEXT NOT NULL,
    text    TEXT,
    PRIMARY KEY (link_id, key)
  );
  CREATE TABLE IF NOT EXISTS renames (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    link_id TEXT NOT NULL,
    kind    TEXT NOT NULL,
    from_path TEXT NOT NULL,
    to_path   TEXT NOT NULL
  );
`;

interface LinkRow {
  id: string;
  share_id: string;
  role: string;
  peer_id: string;
  peer_name: string;
  peer_url: string;
  token_out: string;
  created_at: number;
  last_sync_at: number | null;
  last_seen_at: number | null;
  state: string;
  detail: string | null;
  approve_deletes: number;
  peer_state: string | null;
}

const LINK_COLUMNS =
  "id, share_id, role, peer_id, peer_name, peer_url, token_out, created_at, last_sync_at, last_seen_at, state, detail, approve_deletes, peer_state";

/** The key of a path in the records: paths that differ only in case are one (Requirements: 1). */
export const pathKey = (path: string) => path.toLowerCase();

export function randomSecret(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

export function hashSecret(secret: string): string {
  return new Bun.CryptoHasher("sha256").update(secret).digest("hex");
}

function parseJson<T>(text: string | null): T | null {
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function toLink(row: LinkRow): Link {
  return {
    id: row.id,
    shareId: row.share_id,
    role: row.role === "driver" ? "driver" : "passive",
    peerId: row.peer_id,
    peerName: row.peer_name,
    peerUrl: row.peer_url,
    tokenOut: row.token_out,
    createdAt: row.created_at,
    lastSyncAt: row.last_sync_at,
    lastSeenAt: row.last_seen_at,
    state: (["ok", "error", "held", "folder_missing", "ended"].includes(row.state) ? row.state : "ok") as LinkState,
    detail: parseJson(row.detail),
    approveDeletes: row.approve_deletes === 1,
    peerState: parseJson(row.peer_state),
  };
}

export class SharingStore {
  readonly db: Database;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    const dir = join(dataDir, AUTH_DIR);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new Database(join(dir, SHARING_FILE), { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** This instance's id, made the first time it is asked for. */
  instanceId(): string {
    const row = this.db.query<{ value: string }, []>("SELECT value FROM instance WHERE key = 'id'").get();
    if (row) return row.value;
    const id = randomSecret(16);
    this.db.query("INSERT INTO instance (key, value) VALUES ('id', $id)").run({ id });
    return id;
  }

  // --- Shares ---------------------------------------------------------------------------------------

  createShare(root: string, id = randomSecret(16)): Share {
    const share = { id, root, createdAt: this.now() };
    this.db.query("INSERT INTO shares (id, root, created_at) VALUES ($id, $root, $createdAt)").run(share);
    return share;
  }

  shares(): Share[] {
    return this.db
      .query<{ id: string; root: string; created_at: number }, []>("SELECT id, root, created_at FROM shares ORDER BY root COLLATE NOCASE")
      .all()
      .map((r) => ({ id: r.id, root: r.root, createdAt: r.created_at }));
  }

  share(id: string): Share | null {
    return this.shares().find((s) => s.id === id) ?? null;
  }

  /** Ends a share here: its links, their records and renames, and its invitation go with it. */
  deleteShare(id: string): void {
    this.db.transaction(() => {
      for (const link of this.links(id)) this.deleteLinkRows(link.id);
      this.db.query("DELETE FROM invitations WHERE share_id = $id").run({ id });
      this.db.query("DELETE FROM shares WHERE id = $id").run({ id });
    })();
  }

  // --- Invitations ----------------------------------------------------------------------------------

  /** Makes the share's invitation (replacing one it had), answering its secret, never kept. */
  createInvitation(shareId: string, lifetimeMs: number): { secret: string; expiresAt: number } {
    const secret = randomSecret();
    const now = this.now();
    this.db.query("DELETE FROM invitations WHERE share_id = $shareId").run({ shareId });
    this.db
      .query("INSERT INTO invitations (share_id, secret_hash, created_at, expires_at) VALUES ($shareId, $hash, $now, $expiresAt)")
      .run({ shareId, hash: hashSecret(secret), now, expiresAt: now + lifetimeMs });
    return { secret, expiresAt: now + lifetimeMs };
  }

  /** The share an invitation's secret is for, while it has not expired; null otherwise. */
  invitation(secret: string): { shareId: string; expiresAt: number } | null {
    if (!secret || secret.length > 128) return null;
    const row = this.db
      .query<{ share_id: string; expires_at: number }, { hash: string }>("SELECT share_id, expires_at FROM invitations WHERE secret_hash = $hash")
      .get({ hash: hashSecret(secret) });
    return row && row.expires_at > this.now() ? { shareId: row.share_id, expiresAt: row.expires_at } : null;
  }

  /** When a share's invitation expires, if it has one waiting. */
  invitationOf(shareId: string): { expiresAt: number } | null {
    const row = this.db.query<{ expires_at: number }, { shareId: string }>("SELECT expires_at FROM invitations WHERE share_id = $shareId").get({ shareId });
    return row ? { expiresAt: row.expires_at } : null;
  }

  deleteInvitation(shareId: string): void {
    this.db.query("DELETE FROM invitations WHERE share_id = $shareId").run({ shareId });
  }

  // --- Links ----------------------------------------------------------------------------------------

  /** Adds a link, answering it; `tokenIn` is the key the other side calls with (only its hash is kept). */
  createLink(options: { shareId: string; role: LinkRole; peerId: string; peerName: string; peerUrl: string; tokenIn: string; tokenOut: string }): Link {
    const id = randomSecret(16);
    this.db
      .query(
        `INSERT INTO links (id, share_id, role, peer_id, peer_name, peer_url, token_in_hash, token_out, created_at)
         VALUES ($id, $shareId, $role, $peerId, $peerName, $peerUrl, $tokenInHash, $tokenOut, $now)`,
      )
      .run({
        id,
        shareId: options.shareId,
        role: options.role,
        peerId: options.peerId,
        peerName: options.peerName,
        peerUrl: options.peerUrl,
        tokenInHash: hashSecret(options.tokenIn),
        tokenOut: options.tokenOut,
        now: this.now(),
      });
    return this.link(id)!;
  }

  links(shareId?: string): Link[] {
    const rows =
      shareId === undefined
        ? this.db.query<LinkRow, []>(`SELECT ${LINK_COLUMNS} FROM links ORDER BY created_at`).all()
        : this.db.query<LinkRow, { shareId: string }>(`SELECT ${LINK_COLUMNS} FROM links WHERE share_id = $shareId ORDER BY created_at`).all({ shareId });
    return rows.map(toLink);
  }

  link(id: string): Link | null {
    const row = this.db.query<LinkRow, { id: string }>(`SELECT ${LINK_COLUMNS} FROM links WHERE id = $id`).get({ id });
    return row ? toLink(row) : null;
  }

  /** The link a key the other side sent is for; null for an unknown key. */
  linkByToken(token: string): Link | null {
    if (!token || token.length > 128) return null;
    const row = this.db
      .query<LinkRow, { hash: string }>(`SELECT ${LINK_COLUMNS} FROM links WHERE token_in_hash = $hash`)
      .get({ hash: hashSecret(token) });
    return row ? toLink(row) : null;
  }

  update(
    id: string,
    changes: Partial<Pick<Link, "state" | "detail" | "lastSyncAt" | "lastSeenAt" | "approveDeletes" | "peerState" | "peerName" | "peerUrl">>,
  ): void {
    const sets: string[] = [];
    const values: Record<string, string | number | null> = { id };
    const column = { state: "state", detail: "detail", lastSyncAt: "last_sync_at", lastSeenAt: "last_seen_at", approveDeletes: "approve_deletes", peerState: "peer_state", peerName: "peer_name", peerUrl: "peer_url" } as const;
    for (const [key, value] of Object.entries(changes) as [keyof typeof column, unknown][]) {
      sets.push(`${column[key]} = $${key}`);
      values[key] =
        key === "detail" || key === "peerState" ? (value === null ? null : JSON.stringify(value)) : key === "approveDeletes" ? (value ? 1 : 0) : (value as string | number | null);
    }
    if (sets.length) this.db.query(`UPDATE links SET ${sets.join(", ")} WHERE id = $id`).run(values);
  }

  private deleteLinkRows(id: string): void {
    this.db.query("DELETE FROM base WHERE link_id = $id").run({ id });
    this.db.query("DELETE FROM renames WHERE link_id = $id").run({ id });
    this.db.query("DELETE FROM links WHERE id = $id").run({ id });
  }

  // --- The record of the last sync ------------------------------------------------------------------

  base(linkId: string): Map<string, BaseEntry> {
    const rows = this.db
      .query<{ key: string; path: string; version: string; text: string | null }, { linkId: string }>("SELECT key, path, version, text FROM base WHERE link_id = $linkId")
      .all({ linkId });
    return new Map(rows.map((r) => [r.key, { path: r.path, version: r.version, text: r.text }]));
  }

  setBase(linkId: string, entry: BaseEntry): void {
    this.db
      .query("INSERT OR REPLACE INTO base (link_id, key, path, version, text) VALUES ($linkId, $key, $path, $version, $text)")
      .run({ linkId, key: pathKey(entry.path), path: entry.path, version: entry.version, text: entry.text });
  }

  deleteBase(linkId: string, path: string): void {
    this.db.query("DELETE FROM base WHERE link_id = $linkId AND key = $key").run({ linkId, key: pathKey(path) });
  }

  /** Moves a path's record to its new name (a rename made on both sides). */
  moveBase(linkId: string, from: string, to: string): void {
    const entry = this.base(linkId).get(pathKey(from));
    if (!entry) return;
    this.deleteBase(linkId, from);
    this.setBase(linkId, { ...entry, path: to });
  }

  // --- Pending renames ------------------------------------------------------------------------------

  addRename(linkId: string, kind: "note" | "file", from: string, to: string): void {
    this.db.query("INSERT INTO renames (link_id, kind, from_path, to_path) VALUES ($linkId, $kind, $from, $to)").run({ linkId, kind, from, to });
  }

  renames(linkId: string): PendingRename[] {
    return this.db
      .query<{ id: number; kind: string; from_path: string; to_path: string }, { linkId: string }>(
        "SELECT id, kind, from_path, to_path FROM renames WHERE link_id = $linkId ORDER BY id",
      )
      .all({ linkId })
      .map((r) => ({ id: r.id, kind: r.kind === "file" ? "file" : "note", from: r.from_path, to: r.to_path }));
  }

  /** Forgets renames the other side has made; only this link's. */
  deleteRenames(linkId: string, ids: number[]): void {
    const del = this.db.query("DELETE FROM renames WHERE link_id = $linkId AND id = $id");
    this.db.transaction(() => {
      for (const id of ids) del.run({ linkId, id });
    })();
  }
}

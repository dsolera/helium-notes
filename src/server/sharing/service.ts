/**
 * Shared folders at work (Requirements: 55): when each link syncs, what tells the other side to,
 * and the renames to send on. Made once per API (api.ts) on the one note store.
 *
 * - The side that accepted an invitation runs the syncs of its link (the driver; it reached the
 *   other side to accept, so it can reach it again): every POLL_MS, and DEBOUNCE_MS after a
 *   change in the folder here, or when the other side asks (a nudge).
 * - The other side (passive) answers, and after a change in its folder asks the driver to sync,
 *   when it can reach it; when it cannot (a Helium Notes at home behind a router), the driver's
 *   regular syncs pick the change up.
 * - Helium Notes' own renames in a shared folder are kept for each link until the other side made
 *   them too (store.ts); those made by a sync are not.
 * - A shared folder is never removed for being empty (note-files.ts, keepFolders).
 * - Nothing runs while `sharing.enabled` is off.
 */
import { keepFolders } from "../note-files";
import type { NoteStore } from "../note-store";
import { readSettings } from "../settings";
import { isShareSource, SharedFolder } from "./folder";
import { type Fetcher, PeerClient, PeerError } from "./peer-client";
import { type Link, pathKey, type Share, SharingStore } from "./store";
import { type SyncReport, syncLink } from "./sync";
import { NOTE_EXT } from "../note-files";

/** The driver's regular sync. */
export const POLL_MS = 60_000;
/** After a change in a shared folder, before syncing or nudging: a burst of saves is one sync. */
export const DEBOUNCE_MS = 3_000;
/** A passive side does not nudge within this long of the driver's last call (its own writes are changes too). */
const QUIET_AFTER_PEER_MS = 10_000;

/** How long an invitation can be accepted. */
export const INVITATION_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** What an invitation holds, as `helium-share:` and base64url JSON. */
export interface Invitation {
  /** The inviting instance's address. */
  url: string;
  /** The share's id, the same on both sides. */
  share: string;
  /** The one-time secret. */
  secret: string;
  /** The inviting instance's name. */
  name: string;
}

/** How long ending a share waits for the other side to hear of it. */
const END_TIMEOUT_MS = 5000;

const INVITATION_PREFIX = "helium-share:";

export function encodeInvitation(inv: Invitation): string {
  return INVITATION_PREFIX + Buffer.from(JSON.stringify({ v: 1, u: inv.url, s: inv.share, k: inv.secret, n: inv.name })).toString("base64url");
}

/** An invitation pasted (spaces and line breaks dropped); null when it is not one. */
export function decodeInvitation(text: unknown): Invitation | null {
  if (typeof text !== "string") return null;
  const compact = text.replace(/\s+/g, "");
  if (!compact.startsWith(INVITATION_PREFIX) || compact.length > 2000) return null;
  try {
    const data = JSON.parse(Buffer.from(compact.slice(INVITATION_PREFIX.length), "base64url").toString("utf8")) as Record<string, unknown>;
    const { v, u, s, k, n } = data;
    if (v !== 1 || typeof u !== "string" || typeof s !== "string" || typeof k !== "string" || typeof n !== "string") return null;
    const url = new URL(u);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(s) || !/^[A-Za-z0-9_-]{16,128}$/.test(k)) return null;
    return { url: url.origin, share: s, secret: k, name: n.slice(0, 100) };
  } catch {
    return null;
  }
}

export interface SharingOptions {
  /** How calls to other instances are made (tests route them to another API). */
  fetcher?: Fetcher;
  log?: (message: string) => void;
  now?: () => number;
  /** Whether syncs run by themselves (off in tests, which run them by hand). */
  timers?: boolean;
  /**
   * Whether a password is set (Auth.passwordIsSet, which ends every share when it is not). Asked at
   * every sync and every call from another instance, so `reset-password`, run in another process,
   * ends them at once.
   */
  passwordIsSet?: () => Promise<boolean>;
}

export class Sharing {
  readonly store: SharingStore;
  readonly fetcher?: Fetcher;
  readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly passwordIsSet: () => Promise<boolean>;
  /** The sync running for each link, so two never run at once. */
  private readonly running = new Map<string, Promise<SyncReport>>();
  /** Each share's folder as last synced or nudged for (SharedFolder.fingerprint). */
  private readonly fingerprints = new Map<string, string>();
  private readonly timers: Timer[] = [];
  private debounce: Timer | null = null;
  private soon = new Map<string, Timer>();

  constructor(
    readonly dataDir: string,
    readonly notes: NoteStore,
    options: SharingOptions = {},
  ) {
    this.store = new SharingStore(dataDir, options.now);
    this.fetcher = options.fetcher;
    this.log = options.log ?? console.warn;
    this.now = options.now ?? Date.now;
    this.passwordIsSet = options.passwordIsSet ?? (async () => true);
    keepFolders(notes.notesDir, (folder) => this.store.shares().some((s) => pathKey(s.root) === pathKey(folder)));
    notes.onRename((kind, from, to, source) => this.renamed(kind, from, to, source));
    if (options.timers !== false) {
      notes.queue.onChange(() => this.changed());
      const poll = () => this.pollAll().catch((err) => this.log(`Sharing: syncs could not run: ${err instanceof Error ? err.message : String(err)}`));
      this.timers.push(setInterval(poll, POLL_MS).unref(), setTimeout(poll, DEBOUNCE_MS).unref());
    }
  }

  /** Stops the timers (development's hot reload makes a new API). */
  stop(): void {
    for (const t of this.timers) clearInterval(t);
    if (this.debounce) clearTimeout(this.debounce);
    for (const t of this.soon.values()) clearTimeout(t);
    keepFolders(this.notes.notesDir, null);
  }

  /** The shared folders that are there, by path in the notes folder, ended shares too (their folders stay). */
  async folders(): Promise<string[]> {
    const roots = this.store.shares().map((s) => s.root);
    const there = await Promise.all(roots.map((root) => new SharedFolder(this.notes, root).exists()));
    return roots.filter((_, i) => there[i]);
  }

  /** This instance as the other side sees it: its id, and its name (`instance.name`, else the host it was last reached at). */
  async instance(): Promise<{ id: string; name: string }> {
    const { instanceName } = await readSettings(this.dataDir);
    return { id: this.store.instanceId(), name: instanceName || this.addressName() };
  }

  /** The address this instance was last reached at, as the app or an invitation saw it. */
  rememberAddress(url: string): void {
    this.store.db.query("INSERT OR REPLACE INTO instance (key, value) VALUES ('url', $url)").run({ url });
  }

  private addressName(): string {
    const row = this.store.db.query<{ value: string }, []>("SELECT value FROM instance WHERE key = 'url'").get();
    try {
      return row ? new URL(row.value).host : "Helium Notes";
    } catch {
      return "Helium Notes";
    }
  }

  /** Whether shared folders work now: turned on, and a password set. The setting first: a demo has no password. */
  async enabled(): Promise<boolean> {
    return (await readSettings(this.dataDir)).sharingEnabled && (await this.passwordIsSet());
  }

  /**
   * Ends a share here, its keys first, then tells the other side; the folder and its notes stay on
   * both. Whether the other side could be told.
   */
  async end(share: Share): Promise<boolean> {
    const links = this.store.links(share.id).filter((l) => l.state !== "ended");
    this.store.deleteShare(share.id);
    if (!links.length) return true;
    const me = await this.instance();
    let told = true;
    for (const link of links) {
      try {
        await Promise.race([
          new PeerClient(link.peerUrl, link.tokenOut, me, this.fetcher).end(),
          new Promise((_, reject) => setTimeout(() => reject(new PeerError("unreachable")), END_TIMEOUT_MS).unref()),
        ]);
      } catch (err) {
        // Refused: it found the share ended meanwhile (its sync came first), so it knows.
        if (!(err instanceof PeerError && err.code === "ended")) told = false;
      }
    }
    return told;
  }

  /** Ends every share, invitations included, as the password was removed; the other sides are told meanwhile. */
  endAll(): void {
    for (const share of this.store.shares()) {
      this.log(`Sharing: "${share.root}" no longer shared, as the password was reset`);
      this.end(share).catch((err) => this.log(`Sharing: the other side of "${share.root}" could not be told: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  /**
   * Runs a link's sync now (the driver's), or waits for the one running; `fresh`: then runs
   * another, which sees what changed since that one started (Sync now).
   */
  async sync(linkId: string, fresh = false): Promise<SyncReport | null> {
    const running = this.running.get(linkId);
    if (running) {
      if (!fresh) return running;
      await running.catch(() => null);
      return this.sync(linkId, true);
    }
    if (!(await this.enabled())) return null;
    const run = (async () => {
      const report = await syncLink({ sharing: this.store, store: this.notes, instance: await this.instance(), fetcher: this.fetcher, log: this.log, now: this.now }, linkId);
      const link = this.store.link(linkId);
      const share = link && this.store.share(link.shareId);
      if (share) this.fingerprints.set(share.id, await new SharedFolder(this.notes, share.root).fingerprint().catch(() => ""));
      return report;
    })();
    this.running.set(linkId, run);
    try {
      return await run;
    } finally {
      this.running.delete(linkId);
    }
  }

  /** A sync of the link soon: asked by the other side, or after a change. */
  syncSoon(linkId: string, ms = 1000): void {
    if (this.soon.has(linkId)) return;
    this.soon.set(
      linkId,
      setTimeout(() => {
        this.soon.delete(linkId);
        this.sync(linkId).catch((err) => this.log(`Sharing: a sync could not start: ${err instanceof Error ? err.message : String(err)}`));
      }, ms).unref(),
    );
  }

  /** Asks the driver of a passive link to sync; false when it cannot be reached. */
  async nudge(link: Link): Promise<boolean> {
    try {
      await new PeerClient(link.peerUrl, link.tokenOut, await this.instance(), this.fetcher).nudge();
      return true;
    } catch {
      return false;
    }
  }

  /** Every driver link synced (the regular sync); those not ended. */
  private async pollAll(): Promise<void> {
    if (!(await this.enabled())) return;
    for (const link of this.store.links()) if (link.role === "driver" && link.state !== "ended") await this.sync(link.id);
  }

  /** A change in the notes folder: soon, the shares whose folder changed sync, or ask for a sync. */
  private changed(): void {
    if (this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = null;
      this.checkFolders().catch(() => {});
    }, DEBOUNCE_MS).unref();
  }

  private async checkFolders(): Promise<void> {
    if (!(await this.enabled())) return;
    for (const share of this.store.shares()) {
      const links = this.store.links(share.id).filter((l) => l.state !== "ended");
      if (!links.length || links.some((l) => this.running.has(l.id))) continue;
      const print = await new SharedFolder(this.notes, share.root).fingerprint().catch(() => "");
      if (this.fingerprints.get(share.id) === print) continue;
      this.fingerprints.set(share.id, print);
      for (const link of links) {
        if (link.role === "driver") this.syncSoon(link.id, 0);
        else if (!link.lastSeenAt || this.now() - link.lastSeenAt > QUIET_AFTER_PEER_MS) void this.nudge(link);
      }
    }
  }

  /** A rename Helium Notes made: kept for each link of the share it happened in, unless a sync made it. */
  private renamed(kind: "note" | "file", from: string, to: string, source: { key: string; name: string }): void {
    if (isShareSource(source)) return;
    const ext = kind === "note" ? NOTE_EXT : "";
    for (const share of this.store.shares()) {
      const prefix = pathKey(share.root) + "/";
      if (!pathKey(from).startsWith(prefix) || !pathKey(to).startsWith(prefix)) continue;
      for (const link of this.store.links(share.id)) {
        this.store.addRename(link.id, kind, from.slice(prefix.length) + ext, to.slice(prefix.length) + ext);
      }
    }
  }
}

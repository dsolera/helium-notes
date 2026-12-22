/**
 * One sync of a link (Requirements: 55; decisions.md, "Shared folders between instances"), run
 * by the side that accepted the invitation (the driver), which can reach the other: it reads both
 * folders, compares each path with the record of the last sync, and makes each side match.
 *
 * 1. Renames first, each side's made on the other (with links rewritten there as here).
 * 2. Then each path: changed on one side only, the change is copied to the other (a deletion
 *    deletes, to the bin); the same on both, nothing to do; changed on both, a note's changes
 *    are merged by lines from the version of the last sync (shared/merge.ts) and, where both
 *    changed the same lines, the most recently changed side's lines are kept and the other
 *    side's whole text is saved beside it as a conflict copy, on both sides; a file changed on
 *    both keeps the newer one, the other as a conflict copy. Changed on one side and deleted on
 *    the other, the change wins: it comes back where it was deleted.
 * 3. Many deletions at once (MASS_DELETE) are held back until the user lets them through.
 *
 * Every write names the version it replaces, so a change made meanwhile on either side is never
 * overwritten: that path is left for the next sync. Content the same on both sides is nothing to
 * do, whatever the record says, which also keeps a change from being sent back where it came from.
 */
import { mkdir } from "node:fs/promises";
import { localDate } from "../../shared/values";
import { mergeTexts } from "../../shared/merge";
import { isNoteName, numberedName } from "../attachments";
import { resolveWritablePath } from "../note-files";
import type { NoteStore } from "../note-store";
import { type Entry, SharedFolder, shareSource, textOf, versionOf } from "./folder";
import { type Fetcher, type Origin, PeerClient, PeerError } from "./peer-client";
import { type BaseEntry, type LinkState, pathKey, type SharingStore } from "./store";

/**
 * Deletions held back: more than this share of the folder's records at once, and at least `min`
 * of them (a folder emptied by mistake, outside Helium Notes or on the other side).
 */
export const MASS_DELETE = { min: 10, share: 0.25 };

export interface SyncContext {
  sharing: SharingStore;
  store: NoteStore;
  /** This instance, as changes made here are sent. */
  instance: Origin;
  fetcher?: Fetcher;
  log: (message: string) => void;
  now?: () => number;
}

/** What one sync did, for the log and the tests. */
export interface SyncReport {
  state: LinkState;
  /** Paths copied from the other side, and to it. */
  pulled: string[];
  pushed: string[];
  /** Notes merged from both sides' changes. */
  merged: string[];
  /** Conflict copies made. */
  conflicts: string[];
  /** Paths deleted here, and there. */
  deletedHere: string[];
  deletedThere: string[];
  renamed: string[];
  /** Paths left for the next sync (changed meanwhile, or refused: storage full, too large). */
  skipped: { path: string; error: string }[];
  /** Deletions held back. */
  held: { count: number; total: number } | null;
  error: string | null;
}

const encode = (text: string) => new TextEncoder().encode(text);

/** Characters a conflict copy's name leaves out of an instance's name (they are not allowed in names). */
const UNSAFE_NAME = /[/\\:*?"<>|\u0000-\u001f]/g;

/**
 * A conflict copy's path next to `path`: `Plan (conflict, Anna's notes, 2026-12-21).md`, numbered
 * when taken (`taken`: the keys of every path on both sides).
 */
export function conflictPath(path: string, name: string, date: string, taken: Set<string>): string {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash + 1);
  const file = path.slice(slash + 1);
  const dot = isNoteName(file) ? file.length - 3 : file.lastIndexOf(".") > 0 ? file.lastIndexOf(".") : file.length;
  const safe = name.replace(UNSAFE_NAME, "").trim() || "other side";
  const base = `${file.slice(0, dot)} (conflict, ${safe}, ${date})${file.slice(dot)}`;
  for (let n = 1; ; n++) {
    const candidate = dir + numberedName(base, n);
    if (!taken.has(pathKey(candidate))) return candidate;
  }
}

/** Runs one sync of a link from the driver's side. Never throws: a failure is the report's `error`, and the link's state. */
export async function syncLink(ctx: SyncContext, linkId: string): Promise<SyncReport> {
  const { sharing, store, instance } = ctx;
  const now = ctx.now ?? Date.now;
  const report: SyncReport = { state: "ok", pulled: [], pushed: [], merged: [], conflicts: [], deletedHere: [], deletedThere: [], renamed: [], skipped: [], held: null, error: null };
  const link = sharing.link(linkId);
  const share = link && sharing.share(link.shareId);
  if (!link || !share || link.role !== "driver" || link.state === "ended") return { ...report, state: link?.state ?? "error", error: "no_link" };
  const folder = new SharedFolder(store, share.root);
  const peer = new PeerClient(link.peerUrl, link.tokenOut, instance, ctx.fetcher);
  const source = shareSource({ id: link.peerId, name: link.peerName });

  const finish = (state: LinkState, detail: Record<string, unknown> | null, error: string | null = null): SyncReport => {
    sharing.update(link.id, { state, detail, ...(state === "ok" || state === "held" ? { lastSyncAt: now() } : {}) });
    return { ...report, state, error };
  };

  try {
    let base = sharing.base(link.id);
    if (!(await folder.exists())) {
      if (base.size) return finish("folder_missing", null, "folder_missing");
      if (!(await mkdirIn(store, share.root))) return finish("folder_missing", null, "folder_missing");
    }
    let remote = await peer.state();
    if (remote.instance.name && remote.instance.name !== link.peerName) sharing.update(link.id, { peerName: remote.instance.name });
    let local = await folder.scan();
    let there = byKey(remote.entries);

    // 1. Renames: this side's on the other, then the other's here.
    let renamed = false;
    for (const r of sharing.renames(link.id)) {
      if (base.has(pathKey(r.from)) && there.has(pathKey(r.from)) && !there.has(pathKey(r.to)) && local.has(pathKey(r.to))) {
        const done = await peer.rename(r.kind, r.from, r.to);
        if (done.ok) {
          sharing.moveBase(link.id, r.from, r.to);
          report.renamed.push(`${r.from} → ${r.to}`);
          renamed = true;
        }
      }
      sharing.deleteRenames(link.id, [r.id]);
    }
    const theirRenames: number[] = [];
    for (const r of remote.renames) {
      if (base.has(pathKey(r.from)) && local.has(pathKey(r.from)) && !local.has(pathKey(r.to))) {
        const done = await folder.rename(r.kind, r.from, r.to, source);
        if (done.ok) {
          sharing.moveBase(link.id, r.from, r.to);
          report.renamed.push(`${r.from} → ${r.to}`);
          renamed = true;
        }
      }
      theirRenames.push(r.id);
    }
    if (renamed) {
      // Links were rewritten on both sides: read both again.
      remote = await peer.state();
      local = await folder.scan();
      there = byKey(remote.entries);
      base = sharing.base(link.id);
    }

    // 2. Each path.
    const taken = new Set([...local.keys(), ...there.keys()]);
    const deletions: { here: boolean; path: string; version: string }[] = [];
    const setBase = (entry: BaseEntry) => sharing.setBase(link.id, entry);
    const skip = (path: string, error: string) => report.skipped.push({ path, error });
    const today = localDate(new Date(now()));

    /** The other side's copy written here. */
    const pull = async (theirs: Entry, mine: Entry | undefined) => {
      const data = await peer.read(theirs.path);
      if (!data) return skip(theirs.path, "gone");
      const path = mine?.path ?? theirs.path;
      const written = await folder.write(path, data.bytes, mine?.version ?? null, source);
      if (!written.ok) return skip(path, written.error);
      setBase({ path, version: written.version, text: isNoteName(path) ? textOf(data.bytes) : null });
      report.pulled.push(path);
    };

    /** This side's copy written there. */
    const push = async (mine: Entry, theirs: Entry | undefined) => {
      const data = await folder.read(mine.path);
      if (!data) return skip(mine.path, "gone");
      const written = await peer.write(theirs?.path ?? mine.path, data.bytes, theirs?.version ?? null);
      if (!written.ok) return skip(mine.path, written.error);
      setBase({ path: mine.path, version: data.version, text: isNoteName(mine.path) ? textOf(data.bytes) : null });
      report.pushed.push(mine.path);
    };

    /** A conflict copy, written on both sides before anything is replaced. */
    const copy = async (path: string, bytes: Uint8Array, name: string): Promise<boolean> => {
      const target = conflictPath(path, name, today, taken);
      taken.add(pathKey(target));
      const here = await folder.write(target, bytes, null, source);
      if (!here.ok) {
        skip(path, here.error);
        return false;
      }
      const there = await peer.write(target, bytes, null);
      if (!there.ok) {
        skip(path, there.error);
        return false;
      }
      setBase({ path: target, version: here.version, text: isNoteName(target) ? textOf(bytes) : null });
      report.conflicts.push(target);
      return true;
    };

    /** A note changed on both sides: merged by lines, a conflict copy of the older side where both changed the same lines. */
    const merge = async (mine: Entry, theirs: Entry, last: BaseEntry | undefined) => {
      const [ours, other] = await Promise.all([folder.read(mine.path), peer.read(theirs.path)]);
      if (!ours || !other) return skip(mine.path, "gone");
      const ourText = textOf(ours.bytes);
      const theirText = textOf(other.bytes);
      const oursNewer = mine.mtime >= theirs.mtime;
      const merged = mergeTexts(last?.text ?? "", ourText, theirText, oursNewer ? "mine" : "theirs");
      if (merged.overlaps) {
        const kept = await copy(mine.path, oursNewer ? other.bytes : ours.bytes, oursNewer ? link.peerName : instance.name);
        if (!kept) return;
      }
      const bytes = encode(merged.text);
      if (merged.text !== ourText) {
        const here = await folder.write(mine.path, bytes, ours.version, source);
        if (!here.ok) return skip(mine.path, here.error);
      }
      if (merged.text !== theirText) {
        const there = await peer.write(theirs.path, bytes, other.version);
        if (!there.ok) return skip(mine.path, there.error);
      }
      setBase({ path: mine.path, version: versionOf(mine.path, bytes), text: merged.text });
      report.merged.push(mine.path);
    };

    /** A file changed on both sides: the newer kept on both, the other as a conflict copy. */
    const fileConflict = async (mine: Entry, theirs: Entry) => {
      const [ours, other] = await Promise.all([folder.read(mine.path), peer.read(theirs.path)]);
      if (!ours || !other) return skip(mine.path, "gone");
      const oursNewer = mine.mtime >= theirs.mtime;
      if (!(await copy(mine.path, oursNewer ? other.bytes : ours.bytes, oursNewer ? link.peerName : instance.name))) return;
      const written = oursNewer ? await peer.write(theirs.path, ours.bytes, other.version) : await folder.write(mine.path, other.bytes, ours.version, source);
      if (!written.ok) return skip(mine.path, written.error);
      setBase({ path: mine.path, version: oursNewer ? ours.version : other.version, text: null });
      report.merged.push(mine.path);
    };

    for (const key of new Set([...local.keys(), ...there.keys(), ...base.keys()])) {
      const mine = local.get(key);
      const theirs = there.get(key);
      const last = base.get(key);
      if (mine && theirs && mine.version === theirs.version) {
        if (last?.version !== mine.version) {
          const data = isNoteName(mine.path) ? await folder.read(mine.path) : null;
          setBase({ path: mine.path, version: mine.version, text: data ? textOf(data.bytes) : null });
        }
        continue;
      }
      if (!mine && !theirs) {
        if (last) sharing.deleteBase(link.id, last.path);
        continue;
      }
      const changedHere = (mine?.version ?? null) !== (last?.version ?? null);
      const changedThere = (theirs?.version ?? null) !== (last?.version ?? null);
      if (!changedHere) {
        if (!theirs) deletions.push({ here: true, path: mine!.path, version: mine!.version });
        else await pull(theirs, mine);
      } else if (!changedThere) {
        if (!mine) deletions.push({ here: false, path: theirs!.path, version: theirs!.version });
        else await push(mine, theirs);
      } else if (!mine) {
        await pull(theirs!, undefined); // Deleted here, changed there: the change wins.
      } else if (!theirs) {
        await push(mine, undefined); // Changed here, deleted there: the change wins.
      } else if (isNoteName(mine.path)) {
        await merge(mine, theirs, last);
      } else {
        await fileConflict(mine, theirs);
      }
    }

    // 3. Deletions, unless many at once.
    const approved = link.approveDeletes || remote.approveDeletes;
    const total = Math.max(base.size, 1);
    let state: LinkState = "ok";
    let detail: Record<string, unknown> | null = null;
    if (deletions.length >= MASS_DELETE.min && deletions.length > total * MASS_DELETE.share && !approved) {
      state = "held";
      report.held = { count: deletions.length, total };
      detail = { count: deletions.length, total, here: deletions.filter((d) => d.here).length, there: deletions.filter((d) => !d.here).length };
      if (link.state !== "held") ctx.log(`Sharing: ${deletions.length} of ${total} items deleted at once in "${share.root}" (shared with ${link.peerName}); held back until allowed on the Shares page`);
    } else {
      for (const d of deletions) {
        const done = d.here ? await folder.remove(d.path, d.version, source) : await peer.remove(d.path, d.version);
        if (!done.ok) {
          skip(d.path, done.error);
          continue;
        }
        sharing.deleteBase(link.id, d.path);
        (d.here ? report.deletedHere : report.deletedThere).push(d.path);
      }
      if (approved && deletions.length) ctx.log(`Sharing: ${deletions.length} deletions allowed and made in "${share.root}" (shared with ${link.peerName})`);
    }
    const approvalUsed = approved && state === "ok";
    if (approvalUsed && link.approveDeletes) sharing.update(link.id, { approveDeletes: false });
    await peer.done({ renames: theirRenames, status: { state, detail }, approvalUsed });
    return finish(state, detail);
  } catch (err) {
    const code = err instanceof PeerError ? err.code : "failed";
    if (!(err instanceof PeerError)) ctx.log(`Sharing: sync of "${share.root}" with ${link.peerName} failed: ${err instanceof Error ? err.message : String(err)}`);
    if (code === "ended") {
      ctx.log(`Sharing: ${link.peerName} refused this side's key for "${share.root}": the share was ended there`);
      return finish("ended", { by: "peer" }, code);
    }
    return finish("error", { code }, code);
  }
}

function byKey(entries: Entry[]): Map<string, Entry> {
  return new Map(entries.map((e) => [pathKey(e.path), e]));
}

/** Makes a shared folder that is not there yet (a share accepted into a new folder); false when the path is refused. */
export async function mkdirIn(store: NoteStore, root: string): Promise<boolean> {
  if (await new SharedFolder(store, root).exists()) return true;
  const target = await resolveWritablePath(store.notesDir, root);
  if (!target) return false;
  await mkdir(target, { recursive: true });
  return true;
}

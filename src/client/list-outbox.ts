/**
 * List changes waiting to be sent (Requirements: 49): every change made to a list block in view
 * mode, online or offline, is kept on this device first, then sent, so a tick in a shop with no
 * signal is kept and sent once the server can be reached again. See docs/decisions.md, "List
 * changes offline".
 *
 * Each change has an id of its own, made here: the server remembers the ids it has made
 * (list-op-log.ts), so a change sent again (its answer lost, or two tabs sending) is made once.
 * The changes say what the list should become (list-block.ts), so replaying the ones waiting over
 * a note that has them already (`withQueuedListOps`) changes nothing more.
 *
 * Kept in the device's IndexedDB (`helium-offline`, store `list-ops`, offline-notes.ts), in the
 * order made, with a copy in memory for drawing at once; in memory alone when IndexedDB cannot be
 * used. Cleared by the session wipe (wipe.ts), like unsaved edits. Sent by the page (not the service
 * worker), when a change is made, at start, back online or in the foreground (main.ts), and every
 * RETRY_MS while waiting; one tab at a time (Web Locks), oldest first, a note's changes together.
 */
import { api, ApiError, NetworkError } from "./api";
import { keepNote, keptNote, LIST_OPS, runOffline } from "./offline-notes";
import { applyListOp, type ListOp } from "../shared/list-block";
import type { Parser } from "../shared/markdown-parse";

export interface QueuedListOp {
  /** The store's key, in the order the changes were made; unset until stored. */
  seq?: number;
  /** Names the change for the server, which makes it once (list-op-log.ts). */
  id: string;
  path: string;
  block: number;
  /** The block's opening line's info, as drawn: finds it if blocks were added above. */
  fence: string;
  op: ListOp;
  /** When it was made, in ms. */
  queued: number;
}

/** A note as the server answered it. */
export interface SentNote {
  content: string;
  version: string;
  modified: number;
}

/** What became of a note's changes once sent. */
export interface ListSync {
  path: string;
  /** The note as the server has it after them; null when they were refused (`error`). */
  note: SentNote | null;
  /** Changes not made because their item was changed or removed elsewhere meanwhile. */
  notMade: QueuedListOp[];
  /** Why the server refused them all (no such note, too large…), else null. */
  error: unknown;
}

/** Where the changes are kept: IndexedDB in the app, a stand-in in tests. */
export interface OutboxStore {
  all(): Promise<QueuedListOp[]>;
  /** Stores a change, answering its key. */
  add(entry: QueuedListOp): Promise<number>;
  remove(seqs: number[]): Promise<void>;
}

/** How often the changes are tried again while the server cannot be reached. */
export const RETRY_MS = 30_000;
/** The most changes sent at once (the server takes 500). */
const BATCH = 200;

/** The changes waiting, in order: those stored, and any IndexedDB could not take. */
let queue: QueuedListOp[] = [];
/** Whether the last try could not reach the server: the changes are shown as waiting. */
let stalled = false;
let retry: ReturnType<typeof setTimeout> | null = null;
/** Names this page's changes for the history: a run of them makes one version (Requirements: 47). */
const editId = "list-" + randomId().slice(0, 10);
const synced = new Set<(sync: ListSync) => void>();
const waiting = new Set<() => void>();
const queued = new Set<() => void>();
let store: OutboxStore | null = null;
let loaded: Promise<void> | null = null;

/** A random id that works on plain HTTP too, where `crypto.randomUUID` is not offered. */
function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function outbox(): OutboxStore {
  store ??= typeof indexedDB === "undefined" ? memoryOutbox() : idbOutbox;
  return store;
}

/** Uses another store (tests), forgetting what is in memory. */
export function useOutboxStore(other: OutboxStore): void {
  store = other;
  queue = [];
  stalled = false;
  loaded = null;
}

/** Forgets the changes in memory: the session wipe (wipe.ts), which deletes the store too. */
export function clearListOutbox(): void {
  queue = [];
  stalled = false;
  loaded = null;
  if (retry) clearTimeout(retry);
  retry = null;
}

/** Reads the changes kept on this device (once), so notes are drawn with them. */
export function loadListOutbox(): Promise<void> {
  loaded ??= readStored();
  return loaded;
}

/** The stored changes, with those IndexedDB could not take (no `seq`), in order. */
async function readStored(): Promise<void> {
  const stored = await outbox().all().catch(() => [] as QueuedListOp[]);
  const ids = new Set(stored.map((e) => e.id));
  queue = [...stored.sort((a, b) => a.seq! - b.seq!), ...queue.filter((e) => !ids.has(e.id) && e.seq === undefined)];
}

/**
 * Keeps a change made to a list block of the note at `path` (already drawn), then sends what is
 * waiting. The change is in memory at once, for drawing the note again.
 */
export async function queueListOp(path: string, block: number, fence: string, op: ListOp, now = Date.now()): Promise<void> {
  const entry: QueuedListOp = { id: randomId(), path, block, fence, op, queued: now };
  queue.push(entry);
  queued.forEach((fn) => fn());
  try {
    entry.seq = await outbox().add(entry);
  } catch {
    // Not kept on the device (private mode, storage full): sent from memory while the page lasts.
  }
  void sendListOps();
}

/** How many changes to the note at `path` (to its block `block`, if given) are waiting. */
export function queuedListOps(path: string, block?: number): number {
  return queue.filter((e) => e.path === path && (block === undefined || e.block === block)).length;
}

/** Every change waiting, for asking before logging out. */
export function allQueuedListOps(): number {
  return queue.length;
}

/** The changes shown as waiting: those not sent because the server could not be reached. */
export function listOpsWaiting(path: string, block?: number): number {
  return stalled ? queuedListOps(path, block) : 0;
}

/**
 * A note's text with the changes waiting for it made, in order: the note as this device last
 * had it, or as the server just answered, drawn with what was changed here and not sent yet.
 * Changes it has already are made again to no effect (list-block.ts).
 */
export function withQueuedListOps(md: Parser, path: string, content: string): string {
  for (const e of queue) {
    if (e.path !== path) continue;
    const result = applyListOp(md, content, e.block, e.op, e.fence);
    if (result.ok) content = result.content;
  }
  return content;
}

/** Called with each note's changes once sent: the note as the server has it, what was not made. */
export function onListSync(listener: (sync: ListSync) => void): () => void {
  synced.add(listener);
  return () => synced.delete(listener);
}

/** Called when changes start or stop waiting for the server (listOpsWaiting changes). */
export function onListWaiting(listener: () => void): () => void {
  waiting.add(listener);
  return () => waiting.delete(listener);
}

/**
 * Called when a change is made, and when none is left (queuedListOps tells), whoever sent them:
 * for showing that a note's changes are being saved.
 */
export function onListQueue(listener: () => void): () => void {
  queued.add(listener);
  return () => queued.delete(listener);
}

function setStalled(value: boolean): void {
  if (retry) clearTimeout(retry);
  retry = value && queue.length ? setTimeout(() => void sendListOps(), RETRY_MS) : null;
  if (stalled === value) return;
  stalled = value;
  waiting.forEach((fn) => fn());
}

/** Resolves once the note's changes are sent, or could not be (offline): before editing it. */
export async function whenListOpsSent(path: string): Promise<void> {
  if (queuedListOps(path) > 0) await sendListOps();
}

let sending: Promise<void> | null = null;
let again = false;

/**
 * Sends the changes waiting, oldest first, a note's together; again when more were made while
 * sending. One run at a time in this page, and in one tab at a time where Web Locks exist.
 */
export function sendListOps(): Promise<void> {
  if (sending) {
    again = true;
    return sending;
  }
  const run = async () => {
    do {
      again = false;
      await (typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("helium-list-ops", drain) : drain());
      // Asked again meanwhile (a change made, back online): once more, even after a failure.
    } while (again);
  };
  sending = run().finally(() => (sending = null));
  return sending;
}

/** Sends until nothing is left, the server cannot be reached, or it is busy. */
async function drain(): Promise<void> {
  for (;;) {
    // As stored: another tab may have sent some, or added its own.
    await readStored();
    const first = queue[0];
    if (!first) {
      setStalled(false);
      return queued.forEach((fn) => fn());
    }
    const batch: QueuedListOp[] = [];
    for (const e of queue) {
      if (e.path !== first.path || batch.length === BATCH) break;
      batch.push(e);
    }
    let answer: SentNote & { results: { id: string; status: string }[] };
    try {
      answer = await api("POST", `/api/note/list?path=${encodeURIComponent(first.path)}`, {
        edit: editId,
        ops: batch.map((e) => ({ ...e.op, id: e.id, block: e.block, fence: e.fence })),
      });
    } catch (err) {
      // Not reached, busy, or the session ended (start() takes over): kept for later.
      if (err instanceof NetworkError || !(err instanceof ApiError) || err.status >= 500 || err.status === 401 || err.status === 429) return setStalled(true);
      // Refused (no such note, too large): not sent again, and said.
      await forget(batch);
      tell({ path: first.path, note: null, notMade: batch, error: err });
      continue;
    }
    await forget(batch);
    setStalled(false);
    const note = { content: answer.content, version: answer.version, modified: answer.modified };
    // The copy kept for reading offline, if there is one, as the server has it now.
    if (await keptNote(first.path)) await keepNote(first.path, note);
    const status = new Map(answer.results.map((r) => [r.id, r.status]));
    // A change whose item is gone is worth saying only when it was not a removal anyway.
    const notMade = batch.filter((e) => (status.get(e.id) === "gone" && e.op.op !== "remove") || status.get(e.id) === "not_found");
    tell({ path: first.path, note, notMade, error: null });
  }
}

async function forget(batch: QueuedListOp[]): Promise<void> {
  const ids = new Set(batch.map((e) => e.id));
  queue = queue.filter((e) => !ids.has(e.id));
  const seqs = batch.flatMap((e) => (e.seq === undefined ? [] : [e.seq]));
  if (seqs.length) await outbox().remove(seqs).catch(() => {});
}

function tell(sync: ListSync): void {
  for (const fn of synced) {
    try {
      fn(sync);
    } catch {
      // One listener's failure does not stop the others.
    }
  }
}

/** An in-memory store, for tests and browsers without IndexedDB. */
export function memoryOutbox(): OutboxStore {
  const entries = new Map<number, QueuedListOp>();
  let next = 1;
  return {
    all: async () => [...entries.values()].map((e) => ({ ...e })),
    add: async (entry) => {
      const seq = next++;
      entries.set(seq, { ...entry, seq });
      return seq;
    },
    remove: async (seqs) => seqs.forEach((s) => entries.delete(s)),
  };
}

const idbOutbox: OutboxStore = {
  all: () => runOffline<QueuedListOp[]>(LIST_OPS, "readonly", (s) => s.getAll()),
  add: (entry) => {
    const { seq: _, ...stored } = entry;
    return runOffline<number>(LIST_OPS, "readwrite", (s) => s.add(stored));
  },
  remove: (seqs) => runOffline<void>(LIST_OPS, "readwrite", (s) => seqs.forEach((seq) => s.delete(seq))),
};

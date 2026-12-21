/**
 * Every note kept on this device, for reading and editing offline (Requirements: 34). The sync
 * (note-sync.ts) keeps the copies as the server has them, comparing when each note last changed
 * against the notes list; each note opened or saved online is kept with its version at once too.
 * When the server cannot be reached, the kept copy is shown (offline-note-view.ts). The last list
 * of notes and files is kept too, so links in a kept note resolve as they did online.
 *
 * The store (IndexedDB here, in memory in tests) holds whatever it is given.
 *
 * Written by the page, never by the service worker, which keeps no `/api` answer (decisions.md,
 * Installable app). IndexedDB is cleared by the session wipe (wipe.ts, Requirements: 39).
 */

export interface KeptNote {
  path: string;
  content: string;
  version: string;
  /** When the file last changed, in ms, as the server said. */
  modified?: number;
  /** When this copy was last known to match the server (loaded, saved or synced), in ms. */
  kept: number;
}

/** The notes and files in the notes folder when last listed online, to resolve links offline. */
export interface KeptIndex {
  notes: string[];
  files: string[];
  kept: number;
}

/** A widget's last results, as the server answered them (widget-cache.ts). */
export interface KeptWidget {
  body: unknown;
  /** When they were fetched, in ms. */
  kept: number;
}

/** The last results of a note's widgets, by widget (its kind, settings and text). */
export interface KeptWidgets {
  path: string;
  widgets: Record<string, KeptWidget>;
}

export interface NoteStore {
  get(path: string): Promise<KeptNote | null>;
  all(): Promise<KeptNote[]>;
  put(note: KeptNote): Promise<void>;
  remove(paths: string[]): Promise<void>;
  getIndex(): Promise<KeptIndex | null>;
  putIndex(index: KeptIndex): Promise<void>;
  /** A note's widgets' last results; dropped with the note (`remove`). */
  getWidgets(path: string): Promise<KeptWidgets | null>;
  putWidgets(widgets: KeptWidgets): Promise<void>;
}

/**
 * The notes kept or read during this visit, and the last list, in memory: a note shown again is
 * drawn from them in the same frame (note-view.ts), without waiting for IndexedDB. Only what the
 * device's store also has; forgotten with it.
 */
const recent = new Map<string, KeptNote>();
let recentIndex: KeptIndex | null = null;

/** A note kept on this device, if this visit has already kept or read it (no waiting). */
export function keptNoteNow(path: string): KeptNote | null {
  return recent.get(path) ?? null;
}

/** The kept list of notes and files, if this visit has already kept or read it. */
export function keptIndexNow(): KeptIndex | null {
  return recentIndex;
}

/** Forgets what is in memory: the session wipe (wipe.ts), and tests. */
export function clearRecentNotes(): void {
  recent.clear();
  recentIndex = null;
  templatesNow = null;
}

/** Keeps `note` (just loaded or saved), as the server has it. */
export async function keepNote(
  path: string,
  note: { content: string; version: string; modified?: number },
  store: NoteStore = defaultStore(),
  now = Date.now(),
): Promise<void> {
  const kept = { path, content: note.content, version: note.version, modified: note.modified, kept: now };
  recent.set(path, kept);
  await store.put(kept);
}

/** A note as the notes list gives it: its path and when it last changed, in ms. */
export interface ListedNote {
  path: string;
  modified: number;
}

/** A note as the server answers it, to keep. */
export interface ServerNote {
  path: string;
  content: string;
  version: string;
  modified: number;
}

/**
 * What a sync does to the kept notes, given the notes list: the notes to fetch (not kept, or
 * changed since kept) and those to forget (no longer on the server).
 */
export function syncPlan(listed: readonly ListedNote[], kept: readonly Pick<KeptNote, "path" | "modified">[]): { fetch: string[]; forget: string[] } {
  const keptBy = new Map(kept.map((n) => [n.path, n.modified]));
  const listedPaths = new Set(listed.map((n) => n.path));
  return {
    fetch: listed.filter((n) => keptBy.get(n.path) !== n.modified).map((n) => n.path),
    forget: kept.filter((n) => !listedPaths.has(n.path)).map((n) => n.path),
  };
}

/** How many notes a sync asks for at once (the server takes at most 200). */
export const SYNC_BATCH = 100;

/**
 * Brings the kept notes in line with the server's (Requirements: 34): keeps the notes list, forgets
 * the notes no longer there and fetches those not kept or changed since (`fetchNotes`, a batch at
 * a time). A copy kept meanwhile by an open or a save (newer than the sync's start) is left as it
 * is. Answers how many notes were fetched.
 */
export async function syncKeptNotes(
  listed: readonly ListedNote[],
  files: string[],
  fetchNotes: (paths: string[]) => Promise<ServerNote[]>,
  store: NoteStore = defaultStore(),
  now = () => Date.now(),
): Promise<number> {
  const started = now();
  await keepIndex(listed.map((n) => n.path), files, store, started);
  const { fetch, forget } = syncPlan(listed, await store.all());
  if (forget.length) {
    forget.forEach((p) => recent.delete(p));
    await store.remove(forget);
  }
  let fetched = 0;
  for (let i = 0; i < fetch.length; i += SYNC_BATCH) {
    for (const note of await fetchNotes(fetch.slice(i, i + SYNC_BATCH))) {
      const current = await store.get(note.path);
      if (current && current.kept > started) continue;
      const kept: KeptNote = { path: note.path, content: note.content, version: note.version, modified: note.modified, kept: now() };
      if (recent.has(note.path)) recent.set(note.path, kept);
      await store.put(kept);
      fetched++;
    }
  }
  return fetched;
}

/** Forgets a note: deleted, discarded, or no longer on the server. */
export async function forgetNote(path: string, store: NoteStore = defaultStore()): Promise<void> {
  recent.delete(path);
  await store.remove([path]);
}

/** Moves a kept note to its new path after a rename (its widgets' results are fetched again there). */
export async function moveNote(from: string, to: string, store: NoteStore = defaultStore()): Promise<void> {
  const note = await store.get(from);
  recent.delete(from);
  if (!note) return;
  recent.set(to, { ...note, path: to });
  await store.put({ ...note, path: to });
  await store.remove([from]);
}

/** The last results of the widgets in the note at `path`, or null. */
export function keptWidgets(path: string, store: NoteStore = defaultStore()): Promise<KeptWidgets | null> {
  return store.getWidgets(path);
}

/** Keeps the last results of the widgets in a note. */
export function keepWidgets(widgets: KeptWidgets, store: NoteStore = defaultStore()): Promise<void> {
  return store.putWidgets(widgets);
}

export async function keepIndex(notes: string[], files: string[], store: NoteStore = defaultStore(), now = Date.now()): Promise<void> {
  recentIndex = { notes, files, kept: now };
  await store.putIndex(recentIndex);
}

export async function keptNote(path: string, store: NoteStore = defaultStore()): Promise<KeptNote | null> {
  const note = await store.get(path);
  if (note) recent.set(path, note);
  return note;
}

/** The kept notes, by path. */
export async function keptNotes(store: NoteStore = defaultStore()): Promise<KeptNote[]> {
  return (await store.all()).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The kept list of notes and files; without one, the kept notes alone. */
export async function keptIndex(store: NoteStore = defaultStore()): Promise<KeptIndex> {
  const index = await store.getIndex();
  if (index) return (recentIndex = index);
  return { notes: (await store.all()).map((n) => n.path), files: [], kept: 0 };
}

/**
 * The templates' text, unfilled, as last listed online (`GET /api/templates?content=1`), to create
 * notes offline (new-note.ts, Requirements: 34): each template's, and what a note starts as by
 * default, as a journal entry and from Blank.
 */
export interface KeptTemplates {
  names: string[];
  templates: Record<string, string>;
  default: string;
  journal: string;
  blank: string;
  kept: number;
}

let templatesNow: KeptTemplates | null = null;

/** Keeps the templates for offline use. */
export async function keepTemplates(templates: KeptTemplates): Promise<void> {
  templatesNow = templates;
  if (typeof indexedDB !== "undefined") await run<void>(META, "readwrite", (s) => void s.put(templates, TEMPLATES_KEY)).catch(() => {});
}

/** The templates kept on this device, or null when none were kept yet. */
export async function keptTemplates(): Promise<KeptTemplates | null> {
  if (templatesNow || typeof indexedDB === "undefined") return templatesNow;
  return (templatesNow = await run<KeptTemplates | undefined>(META, "readonly", (s) => s.get(TEMPLATES_KEY)).then((t) => t ?? null, () => null));
}

/** An in-memory store, for tests. */
export function memoryStore(): NoteStore {
  const notes = new Map<string, KeptNote>();
  const widgets = new Map<string, KeptWidgets>();
  let index: KeptIndex | null = null;
  return {
    get: async (path) => notes.get(path) ?? null,
    all: async () => [...notes.values()],
    put: async (note) => void notes.set(note.path, note),
    remove: async (paths) => paths.forEach((p) => (notes.delete(p), widgets.delete(p))),
    getIndex: async () => index,
    putIndex: async (i) => void (index = i),
    getWidgets: async (path) => widgets.get(path) ?? null,
    putWidgets: async (w) => void widgets.set(w.path, w),
  };
}

// --- IndexedDB ---

export const OFFLINE_DB = "markling-offline";
const NOTES = "notes";
const META = "meta";
const WIDGETS = "widgets";
const INDEX_KEY = "index";
const TEMPLATES_KEY = "templates";
/** List changes waiting to be sent (list-outbox.ts). */
export const LIST_OPS = "list-ops";

let connection: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    // Version 2 added the widgets' last results, 3 the list changes waiting.
    const req = indexedDB.open(OFFLINE_DB, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(NOTES)) db.createObjectStore(NOTES, { keyPath: "path" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      if (!db.objectStoreNames.contains(WIDGETS)) db.createObjectStore(WIDGETS, { keyPath: "path" });
      if (!db.objectStoreNames.contains(LIST_OPS)) db.createObjectStore(LIST_OPS, { keyPath: "seq", autoIncrement: true });
    };
    req.onsuccess = () => {
      const db = req.result;
      // The wipe deletes the database: let it, rather than block it.
      db.onversionchange = () => closeOfflineStore();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
  connection.catch(() => (connection = null));
  return connection;
}

/** Closes the connection, so the session wipe can delete the database (wipe.ts). */
export function closeOfflineStore(): void {
  const current = connection;
  connection = null;
  void current?.then((db) => db.close(), () => {});
}

/** A transaction on one store of the device's database, for the other modules keeping things in it. */
export async function runOffline<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  return run<T>(store, mode, work);
}

async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = work(tx.objectStore(store));
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * The device's store. Every failure (no IndexedDB, private mode, storage full) reads as nothing
 * kept and writes as nothing done: offline reading is a convenience, never in the way online.
 */
const idbStore: NoteStore = {
  get: (path) => run<KeptNote | undefined>(NOTES, "readonly", (s) => s.get(path)).then((n) => n ?? null, () => null),
  all: () => run<KeptNote[]>(NOTES, "readonly", (s) => s.getAll()).catch(() => []),
  put: (note) => run<void>(NOTES, "readwrite", (s) => void s.put(note)).catch(() => {}),
  remove: (paths) =>
    Promise.all([
      run<void>(NOTES, "readwrite", (s) => paths.forEach((p) => s.delete(p))).catch(() => {}),
      run<void>(WIDGETS, "readwrite", (s) => paths.forEach((p) => s.delete(p))).catch(() => {}),
    ]).then(() => {}),
  getIndex: () => run<KeptIndex | undefined>(META, "readonly", (s) => s.get(INDEX_KEY)).then((i) => i ?? null, () => null),
  putIndex: (index) => run<void>(META, "readwrite", (s) => void s.put(index, INDEX_KEY)).catch(() => {}),
  getWidgets: (path) => run<KeptWidgets | undefined>(WIDGETS, "readonly", (s) => s.get(path)).then((w) => w ?? null, () => null),
  putWidgets: (widgets) => run<void>(WIDGETS, "readwrite", (s) => void s.put(widgets)).catch(() => {}),
};

const noStore = memoryStore();

function defaultStore(): NoteStore {
  return typeof indexedDB === "undefined" ? noStore : idbStore;
}

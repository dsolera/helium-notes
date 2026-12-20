/**
 * Edits left unsaved on this device (drafts.ts), sent once the server is back (Requirements: 7,
 * 34): a note edited offline and left (Done offline, then Leave) is saved without opening it
 * again. Each draft is saved over the version it started from; when the note changed elsewhere
 * meanwhile, the draft is merged with it (merge.ts) and saved; where both changed the same lines,
 * it stays on the device, offered when the note is opened, where the editor asks which to keep.
 * See docs/decisions.md, "Editing notes offline".
 *
 * Drafts of notes not created yet (no base: created offline, or a link to a missing note) are
 * created; when the name was taken meanwhile by another note, under a numbered name ("Plan 2",
 * createNumbered), which a banner says (main.ts).
 *
 * Run by the page when start() finds a session (main.ts), one run at a time, skipping the notes
 * open in an editor, here or in another tab (edit-lock.ts): their saver sends them.
 */
import { api, ApiError, NetworkError } from "./api";
import { drafts as noteDrafts, type DraftStore } from "./drafts";
import { notesEdited } from "./edit-lock";
import { keepNote, keptNote } from "./offline-notes";
import { mergeTexts } from "../shared/merge";
import { defaultNoteName } from "../shared/values";

/** What became of the drafts sent. */
export interface DraftsSent {
  /** Saved as they were. */
  saved: string[];
  /** Saved merged with changes made elsewhere. */
  merged: string[];
  /** Left on the device: they change the same lines as a change made elsewhere. */
  overlapping: string[];
  /** Created offline, saved under another name: theirs was taken meanwhile. */
  renamed: { from: string; to: string }[];
}

/**
 * Saves a note over `base` (null: creates it): its new version and path (as the server spells
 * it), or throws (ApiError 409 with the note as it is).
 */
export type PutNote = (path: string, content: string, base: string | null) => Promise<{ version: string; modified?: number; path?: string }>;

/** The notes open in an editor in this page: their drafts are the saver's to send. */
export const editingNotes = new Set<string>();

const putNote: PutNote = (path, content, base) =>
  api("PUT", `/api/note?path=${encodeURIComponent(path)}`, { content, base, edit: editId });

/** Names this page's saves of drafts for the history (Requirements: 47). */
const editId = "offline-" + Math.random().toString(36).slice(2, 12);

const listeners = new Set<(sent: DraftsSent) => void>();

/** Called after each run that saved or left something. */
export function onDraftsSent(listener: (sent: DraftsSent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let running: Promise<DraftsSent> | null = null;

/** Sends the drafts waiting; one run at a time. Stops at the first network failure. */
export function sendDrafts(store: DraftStore = noteDrafts, put: PutNote = putNote, edited: () => Promise<Set<string>> = notesEdited): Promise<DraftsSent> {
  running ??= send(store, put, edited).finally(() => (running = null));
  return running;
}

async function send(store: DraftStore, put: PutNote, edited: () => Promise<Set<string>>): Promise<DraftsSent> {
  const sent: DraftsSent = { saved: [], merged: [], overlapping: [], renamed: [] };
  const elsewhere = await edited();
  for (const path of store.paths()) {
    const draft = store.get(path);
    if (!draft || editingNotes.has(path) || elsewhere.has(path)) continue;
    if (draft.base === null) {
      try {
        const to = await createNumbered(path, draft.content, put);
        if (store.get(path)?.content === draft.content) store.remove(path);
        if (to === path) sent.saved.push(path);
        else sent.renamed.push({ from: path, to });
      } catch (err) {
        if (err instanceof NetworkError || !(err instanceof ApiError)) break;
        // Refused (an invalid name): offered when the note is opened, as before.
      }
      continue;
    }
    try {
      const saved = await put(path, draft.content, draft.base);
      await done(store, path, draft.content, draft.content, saved);
      sent.saved.push(path);
    } catch (err) {
      if (err instanceof NetworkError || !(err instanceof ApiError)) break;
      if (err.status !== 409) continue; // Refused: offered when the note is opened, as before.
      const current = err.data as { version?: string | null; content?: string | null };
      if (typeof current.version !== "string" || typeof current.content !== "string") continue; // Deleted elsewhere: offered.
      // Saved already (an answer lost): nothing to do.
      if (current.content === draft.content) {
        store.remove(path);
        sent.saved.push(path);
        continue;
      }
      const base = store.getBase(path);
      if (!base || base.version !== draft.base) continue;
      const merged = mergeTexts(base.content, draft.content, current.content);
      if (merged.overlaps) {
        sent.overlapping.push(path);
        continue;
      }
      try {
        const saved = await put(path, merged.text, current.version);
        await done(store, path, draft.content, merged.text, saved);
        sent.merged.push(path);
      } catch (again) {
        if (again instanceof NetworkError || !(again instanceof ApiError)) break;
        // Changed again meanwhile: tried at the next run.
      }
    }
  }
  if (sent.saved.length || sent.merged.length || sent.overlapping.length || sent.renamed.length) listeners.forEach((fn) => fn(sent));
  return sent;
}

/**
 * Creates a note at `path`, or, when a note is there already with other text, at the first free
 * numbered name ("Plan 2", "Plan 3"…; in the same folder): the path it was created at. One there
 * with exactly this text is this note, created by a try whose answer was lost.
 */
export async function createNumbered(path: string, content: string, put: PutNote = putNote): Promise<string> {
  for (let n = 1; n <= 100; n++) {
    const at = n === 1 ? path : `${path} ${n}`;
    try {
      return (await put(at, content, null)).path ?? at;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      const there = err.data as { content?: string | null; path?: string };
      if (there.content === content) return there.path ?? at;
    }
  }
  throw new ApiError(409, "conflict", {});
}

/**
 * Quick notes written offline by an earlier version (until 0.121.0), still waiting on this device:
 * each becomes a note created offline (a draft without a base, named by when it was written, as
 * New note names one), sent with the other drafts. The text left in a quick-note box too. Run once
 * at start (main.ts); then the old keys are gone.
 */
export function adoptQuickNotes(store: DraftStore = noteDrafts, storage: Pick<Storage, "getItem" | "removeItem"> = localStorage): void {
  const read = (key: string): unknown => {
    try {
      return JSON.parse(storage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  };
  const queue = read("markling:quick-notes");
  const draft = read("markling:quick-draft");
  const notes = [...(Array.isArray(queue) ? queue : []), ...(draft ? [draft] : [])].filter(
    (n): n is { text: string; written: number } => typeof n?.text === "string" && n.text.trim() !== "" && typeof n.written === "number",
  );
  for (const note of notes) {
    const base = defaultNoteName(new Date(note.written));
    let path = base;
    for (let n = 2; store.get(path); n++) path = `${base} ${n}`;
    store.set(path, { content: note.text.endsWith("\n") ? note.text : `${note.text}\n`, base: null, updated: note.written });
  }
  storage.removeItem("markling:quick-notes");
  storage.removeItem("markling:quick-draft");
}

/**
 * A draft (`sent`) saved as `content`: removed, and the copy kept for reading offline updated, if
 * there is one.
 */
async function done(store: DraftStore, path: string, sent: string, content: string, saved: { version: string; modified?: number }): Promise<void> {
  // Edited again meanwhile in an editor opened here: its saver takes over.
  if (store.get(path)?.content === sent) store.remove(path);
  if (await keptNote(path)) await keepNote(path, { content, version: saved.version, modified: saved.modified }, false);
}

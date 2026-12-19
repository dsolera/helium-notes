/**
 * Edits left unsaved on this device (drafts.ts), sent once the server is back (Requirements: 7,
 * 34): a note edited offline and left (Done offline, then Leave) is saved without opening it
 * again. Each draft is saved over the version it started from; when the note changed elsewhere
 * meanwhile, the draft is merged with it (merge.ts) and saved; where both changed the same lines,
 * it stays on the device, offered when the note is opened, where the editor asks which to keep.
 * See docs/decisions.md, "Editing notes offline".
 *
 * Run by the page when start() finds a session (main.ts), one run at a time, skipping the notes
 * open in an editor here (their saver sends them). Drafts of notes not created yet (no base) are
 * left to be offered, as before.
 */
import { api, ApiError, NetworkError } from "./api";
import { drafts as noteDrafts, type DraftStore } from "./drafts";
import { keepNote, keptNote } from "./offline-notes";
import { mergeTexts } from "../shared/merge";

/** What became of the drafts sent. */
export interface DraftsSent {
  /** Saved as they were. */
  saved: string[];
  /** Saved merged with changes made elsewhere. */
  merged: string[];
  /** Left on the device: they change the same lines as a change made elsewhere. */
  overlapping: string[];
}

/** Saves a note over `base`: its new version, or throws (ApiError 409 with the note as it is). */
export type PutNote = (path: string, content: string, base: string) => Promise<{ version: string; modified?: number }>;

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
export function sendDrafts(store: DraftStore = noteDrafts, put: PutNote = putNote): Promise<DraftsSent> {
  running ??= send(store, put).finally(() => (running = null));
  return running;
}

async function send(store: DraftStore, put: PutNote): Promise<DraftsSent> {
  const sent: DraftsSent = { saved: [], merged: [], overlapping: [] };
  for (const path of store.paths()) {
    const draft = store.get(path);
    if (!draft || draft.base === null || editingNotes.has(path)) continue;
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
  if (sent.saved.length || sent.merged.length || sent.overlapping.length) listeners.forEach((fn) => fn(sent));
  return sent;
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

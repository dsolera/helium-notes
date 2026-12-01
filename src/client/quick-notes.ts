/**
 * Quick notes written offline (Requirements: 34): kept on the device, then each saved as a note of
 * its own, at the top of the notes folder, named by when it was written ("2026-12-01 14.05", as
 * New note names one), once the server is back. See docs/decisions.md, "Quick notes offline".
 *
 * Stored in localStorage, which the session wipe clears (wipe.ts, Requirements: 39): a device whose
 * session ended loses the notes not sent yet, as it loses unsaved edits.
 */
import { api, ApiError } from "./api";
import { defaultNoteName } from "./new-note";

export interface QuickNote {
  /** Unique on this device, so a note sent is removed even if others were added meanwhile. */
  id: string;
  text: string;
  /** When writing started, in ms: the note's name. */
  written: number;
}

/** The text being typed in a quick-note box, kept at every change so a killed app loses nothing. */
export interface QuickDraft {
  text: string;
  written: number;
}

/** Where quick notes are kept: localStorage in the app, a stand-in in tests. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const QUEUE_KEY = "markling:quick-notes";
const DRAFT_KEY = "markling:quick-draft";
/** Set while this device has a session, so the offline screen knows a quick note can be sent later. */
const SIGNED_IN_KEY = "markling:signed-in";

function storage(): KeyValue | null {
  try {
    return localStorage;
  } catch {
    return null; // Unavailable (private mode): no quick notes.
  }
}

function read<T>(store: KeyValue | null, key: string): T | null {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(store: KeyValue | null, key: string, value: unknown): boolean {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, JSON.stringify(value));
    return store !== null;
  } catch {
    return false; // Storage full.
  }
}

export function pendingQuickNotes(store = storage()): QuickNote[] {
  const list = read<QuickNote[]>(store, QUEUE_KEY);
  return Array.isArray(list) ? list.filter((n) => typeof n?.text === "string" && typeof n.written === "number") : [];
}

/** Adds a quick note to those waiting to be sent; false when it could not be kept (storage full). */
export function keepQuickNote(text: string, written: number, store = storage()): boolean {
  if (!text.trim()) return true;
  const id = `${written}-${Math.random().toString(36).slice(2, 10)}`;
  return write(store, QUEUE_KEY, [...pendingQuickNotes(store), { id, text, written }]);
}

function removeQuickNote(id: string, store: KeyValue | null): void {
  write(
    store,
    QUEUE_KEY,
    pendingQuickNotes(store).filter((n) => n.id !== id),
  );
}

export function quickDraft(store = storage()): QuickDraft | null {
  const d = read<QuickDraft>(store, DRAFT_KEY);
  return d && typeof d.text === "string" && typeof d.written === "number" ? d : null;
}

export function setQuickDraft(draft: QuickDraft | null, store = storage()): void {
  write(store, DRAFT_KEY, draft?.text.trim() ? draft : null);
}

/**
 * Moves the text left in a quick-note box into the notes to send: when the box goes away (the
 * server is back, the dialog is closed) and at start-up, after the app was closed or killed while
 * typing. Typed text is never dropped, as the editor never drops edits.
 */
export function keepQuickDraft(store = storage()): void {
  const draft = quickDraft(store);
  if (draft && keepQuickNote(draft.text, draft.written, store)) setQuickDraft(null, store);
}

export function markSignedIn(store = storage()): void {
  write(store, SIGNED_IN_KEY, true);
}

/** Whether this device had a session when it last reached the server (the wipe clears the mark). */
export function wasSignedIn(store = storage()): boolean {
  return read<boolean>(store, SIGNED_IN_KEY) === true;
}

/** Saves a new note; answers the content already there when the name is taken (409 conflict). */
export type CreateNote = (path: string, content: string) => Promise<{ taken: string } | null>;

const createNote: CreateNote = async (path, content) => {
  try {
    await api("PUT", `/api/note?path=${encodeURIComponent(path)}`, { content, base: null });
    return null;
  } catch (err) {
    if (err instanceof ApiError && err.code === "conflict") return { taken: String(err.data.content ?? "") };
    throw err;
  }
};

/** A note's content: the text as written, ending with a line break as files usually do. */
export function quickNoteContent(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** How many names are tried for one quick note ("… 2", "… 3"…) before giving up for now. */
const MAX_NAMES = 50;

/**
 * Saves one quick note as a new note named by when it was written; when that name is taken,
 * "name 2", "name 3"… A name already holding exactly this text is taken as this note, saved by an
 * earlier try whose answer was lost (timed out after the server wrote it). Answers the path.
 */
export async function sendQuickNote(note: QuickNote, create: CreateNote = createNote): Promise<string> {
  return createNumberedNote(defaultNoteName(new Date(note.written)), quickNoteContent(note.text), create);
}

/**
 * Creates a new note at `base`, or "base 2", "base 3"… when the name is taken. A name already
 * holding exactly this content is taken as this note (an earlier try whose answer was lost).
 * Answers the path. Used for quick notes and shared items (share.ts).
 */
export async function createNumberedNote(base: string, content: string, create: CreateNote = createNote): Promise<string> {
  for (let n = 1; n <= MAX_NAMES; n++) {
    const path = n === 1 ? base : `${base} ${n}`;
    const answer = await create(path, content);
    if (!answer || answer.taken === content) return path;
  }
  throw new Error(`No free name for the note "${base}"`);
}

let sending: Promise<string[]> | null = null;

/**
 * Sends the quick notes waiting on this device, oldest first, each removed once saved. Answers the
 * paths of the notes saved. Stops at the first failure (offline again, or refused): the rest wait
 * for the next try. One run at a time; a call during a run joins it.
 */
export function sendQuickNotes(create: CreateNote = createNote, store = storage()): Promise<string[]> {
  if (sending) return sending;
  const run = (async () => {
    const sent: string[] = [];
    try {
      for (const note of [...pendingQuickNotes(store)].sort((a, b) => a.written - b.written)) {
        sent.push(await sendQuickNote(note, create));
        removeQuickNote(note.id, store);
      }
    } catch {
      // Tried again when the app next reaches the server.
    }
    return sent;
  })();
  sending = run;
  void run.finally(() => {
    if (sending === run) sending = null;
  });
  return run;
}

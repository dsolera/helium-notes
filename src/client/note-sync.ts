/**
 * Keeps every note on this device, as the server has it (Requirements: 34): at an online start
 * (main.ts) at most every SYNC_EVERY_MS, at once when back online, the notes list is compared with
 * the copies kept (offline-notes.ts) and the notes changed since are fetched a batch at a time
 * (`POST /api/notes/contents`). One tab at a time (Web Locks, where there are any).
 */
import { api } from "./api";
import { syncKeptNotes, type ListedNote, type ServerNote } from "./offline-notes";

/** How often starts sync again: every navigation is a start. */
const SYNC_EVERY_MS = 2 * 60_000;
const LOCK = "markling-note-sync";

/** When the last sync started, in ms; 0 when it failed. */
let synced = 0;
let running = false;

async function sync(): Promise<void> {
  const list = await api<{ notes: ListedNote[]; files: string[] }>("GET", "/api/notes");
  await syncKeptNotes(list.notes, list.files ?? [], async (paths) => (await api<{ notes: ServerNote[] }>("POST", "/api/notes/contents", { paths })).notes);
}

/** Syncs the kept notes with the server's, unless done less than SYNC_EVERY_MS ago (`fresh`: always). */
export function syncNotesOffline(fresh = false): void {
  if (running || (!fresh && Date.now() - synced < SYNC_EVERY_MS)) return;
  running = true;
  synced = Date.now();
  const done = () => (running = false);
  const failed = () => ((synced = 0), done());
  if (typeof navigator !== "undefined" && navigator.locks) {
    navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? sync() : undefined)).then(done, failed);
  } else sync().then(done, failed);
}

/** Forgets when it last synced: the session wipe (wipe.ts). */
export function resetNoteSync(): void {
  synced = 0;
}

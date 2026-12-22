import { clearRecentNotes, closeOfflineStore, OFFLINE_DB } from "./offline-notes";
import { clearWidgetMemory } from "./widget-cache";
import { clearListOutbox } from "./list-outbox";
import { resetNoteSync } from "./note-sync";

/**
 * Wipes everything Helium Notes keeps on this device: storage (unsaved edits, notes created offline),
 * list changes not sent yet (list-outbox.ts), the notes kept for offline (offline-notes.ts)
 * and widgets' last results (widget-cache.ts),
 * IndexedDB, caches and service workers. Called whenever the server says this device has no
 * valid session. Over HTTPS the server's Clear-Site-Data header does the same; this covers
 * plain HTTP and browsers that ignore the header.
 */
export async function wipeLocalData(): Promise<void> {
  clearWidgetMemory();
  clearRecentNotes();
  resetNoteSync();
  clearListOutbox();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage may be unavailable (private mode); nothing to wipe then.
  }

  const tasks: Promise<unknown>[] = [];
  if ("caches" in window) {
    tasks.push(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
  }
  if ("indexedDB" in window) {
    // By name too: not every browser lists its databases.
    closeOfflineStore();
    tasks.push(
      new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(OFFLINE_DB);
        req.onsuccess = req.onerror = () => resolve(undefined);
      }),
    );
  }
  if ("indexedDB" in window && typeof indexedDB.databases === "function") {
    tasks.push(
      indexedDB.databases().then((dbs) => {
        for (const db of dbs) if (db.name) indexedDB.deleteDatabase(db.name);
      }),
    );
  }
  if ("serviceWorker" in navigator) {
    tasks.push(
      navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister()))),
    );
  }
  await Promise.allSettled(tasks);
}

/**
 * Wipes everything Markling keeps on this device: storage (unsaved edits, offline quick notes),
 * IndexedDB, caches and service workers. Called whenever the server says this device has no
 * valid session. Over HTTPS the server's Clear-Site-Data header does the same; this covers
 * plain HTTP and browsers that ignore the header.
 */
export async function wipeLocalData(): Promise<void> {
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

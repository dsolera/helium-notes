/**
 * One editor per note on this device (decisions.md, "Editing and saving"): tabs and the installed
 * app share the drafts kept in localStorage, by the note's path (drafts.ts), so two editors of one
 * note would delete or overwrite each other's unsaved edits. Opening the editor takes a Web Lock
 * named after the note, held until the editor is closed (and its last save landed); a second tab
 * asking for it is refused (note-view.ts says so), and the drafts sent by themselves
 * (draft-sync.ts) leave alone a note held anywhere. Where Web Locks do not exist, nothing is held
 * and nothing refused, as before.
 */

const PREFIX = "markling-edit:";

/** The locks this page holds, by path: settled once released. */
const held = new Map<string, Promise<void>>();

function locks(): LockManager | null {
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks : null;
}

/**
 * Takes the note's lock: the function that releases it (settling once other tabs can take it),
 * or null when another tab or window holds it. A lock this page still holds (a view left, its last
 * save on its way) is waited for.
 */
export async function lockNote(path: string): Promise<(() => Promise<void>) | null> {
  const manager = locks();
  if (!manager) return async () => {};
  while (held.has(path)) await held.get(path);
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let requested: Promise<unknown> = Promise.resolve();
  const granted = await new Promise<boolean>((answer) => {
    requested = manager
      .request(PREFIX + path, { ifAvailable: true }, (lock) => {
        answer(lock !== null);
        // Held until released; not taken, at once.
        return lock ? released : undefined;
      })
      .catch(() => answer(false));
  });
  if (!granted) return null;
  // Settles once the lock manager has let it go.
  const gone = requested.then(() => {}, () => {});
  held.set(path, gone);
  let done = false;
  return () => {
    if (!done) {
      done = true;
      release();
      void gone.then(() => held.delete(path));
    }
    return gone;
  };
}

/** The notes held by an editor anywhere on this device (this page too), by path. */
export async function notesEdited(): Promise<Set<string>> {
  const manager = locks();
  if (!manager) return new Set();
  const state = await manager.query().catch(() => null);
  const names = state?.held?.map((l) => l.name ?? "") ?? [];
  return new Set(names.filter((n) => n.startsWith(PREFIX)).map((n) => n.slice(PREFIX.length)));
}

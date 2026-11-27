/**
 * The journal (Requirements: 25–26): one note per day, named by its date (`2026-11-27`), in the
 * journal folder of the notes (`Journal` unless config.yaml says otherwise). Days without an entry
 * simply have no file: nothing is created until something is written.
 */

/** The journal folder when config.yaml names none. */
export const DEFAULT_JOURNAL_FOLDER = "Journal";

/** An entry's name: a real date, `YYYY-MM-DD`. */
const ENTRY_NAME = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `name` is a journal entry's name: a date that exists (`2026-02-30` is not one). */
export function isEntryName(name: string): boolean {
  const m = ENTRY_NAME.exec(name);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

/** The entry's date when `path` is a journal entry (directly in `folder`, named by a date), else null. */
export function entryDate(path: string, folder: string): string | null {
  if (!path.startsWith(folder + "/")) return null;
  const name = path.slice(folder.length + 1);
  return isEntryName(name) ? name : null;
}

/**
 * The entries before and after `date` that exist, among `paths` (every note): days without an
 * entry are skipped. Null on a side with none.
 */
export function neighbourEntries(paths: string[], folder: string, date: string): { previous: string | null; next: string | null } {
  let previous: string | null = null;
  let next: string | null = null;
  for (const path of paths) {
    const d = entryDate(path, folder);
    if (d === null) continue;
    // ISO dates sort as text.
    if (d < date && (previous === null || d > previous)) previous = d;
    if (d > date && (next === null || d < next)) next = d;
  }
  return { previous, next };
}

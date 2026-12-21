/**
 * The notes folder on disk: checking paths sent from outside, reading, writing and moving files
 * safely, and walking the folder. No HTTP and no queue here: note-store.ts builds on these.
 */
import { constants as fsConstants, type Dirent } from "node:fs";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, open, readdir, realpath, rename, rm, rmdir, stat, utimes } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { matchFolders, matchPath } from "./folders";
import { attachmentsFolderOf, isAttachmentsFolder } from "../shared/links";
import { ignoreTest, readIgnoreTest, type IgnoreTest } from "./settings";

export const NOTE_EXT = ".md";

/** Largest note accepted on save. Notes are text; anything bigger is a mistake. */
export const MAX_NOTE_BYTES = 5 * 1024 * 1024;

/** A note's version: a hash of its bytes. Saves send the version they started from. */
export function noteVersion(content: string): string {
  return new Bun.CryptoHasher("sha256").update(content).digest("hex").slice(0, 32);
}

/** A file's version, as noteVersion is a note's: of its bytes (an attachment's, for sharing/). */
export function fileVersion(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 32);
}

/**
 * Whether every segment of a client path is acceptable (see resolveNotePath): none empty, and
 * none skipped (a dot name, or one matching `ignore` in config.yaml, read from the data folder
 * holding `notesDir`), so an ignored file can be neither opened nor created.
 */
async function validSegments(notesDir: string, relative: string): Promise<string[] | null> {
  if (!relative || relative.length > 4096 || /[\\\0]/.test(relative)) return null;
  const segments = relative.split("/");
  if (segments.some((s) => s === "" || s.startsWith("."))) return null;
  const ignored = await readIgnoreTest(dirname(notesDir));
  return segments.some(ignored) ? null : segments;
}

/**
 * A note's path (without `.md`) spelt as the note and folders already there in another case
 * (matchPath): `shared/plan` is `Shared/Plan` when `Shared/Plan.md` exists, so no two notes
 * ever differ only in case. Only its folders when no such note is there.
 */
export async function matchNote(notesDir: string, path: string): Promise<string> {
  const matched = await matchPath(notesDir, path + NOTE_EXT);
  return matched.endsWith(NOTE_EXT) ? matched.slice(0, -NOTE_EXT.length) : matchFolders(notesDir, path);
}

/**
 * Checks a path sent by the client and returns its absolute location inside the notes folder,
 * or null. Refuses anything that could leave the folder or reach a hidden file: absolute paths,
 * empty, `.` or `..` segments, names starting with a dot or ignored (config.yaml), backslashes and NUL. Symbolic links
 * are followed only when they stay inside the notes folder. A path not there as written is
 * looked for with its folders and name in the case they have (matchPath): where a write put it.
 */
export async function resolveNotePath(notesDir: string, relative: string): Promise<string | null> {
  const segments = await validSegments(notesDir, relative);
  if (!segments) return null;
  try {
    const root = await realpath(notesDir);
    // Not there as written: its folders and name in the case they have (matchPath), as saved.
    const real = await realpath(join(root, ...segments)).catch(async () => {
      const matched = await matchPath(root, relative);
      if (matched === relative) throw new Error("not found");
      return realpath(join(root, ...matched.split("/")));
    });
    if (!real.startsWith(root + sep)) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * Where a note that may not exist yet is written: the existing file (inside the notes folder),
 * or a new path whose nearest existing folder is inside it. Null when the path is refused.
 */
export async function resolveWritablePath(notesDir: string, relative: string): Promise<string | null> {
  const segments = await validSegments(notesDir, relative);
  if (!segments) return null;
  try {
    const root = await realpath(notesDir);
    const target = join(root, ...segments);
    const existing = await stat(target).catch(() => null);
    if (existing) return resolveNotePath(notesDir, relative);
    // Walk up to the nearest existing folder and check it has not left the notes folder.
    let dir = dirname(target);
    while (!(await stat(dir).catch(() => null))) dir = dirname(dir);
    const real = await realpath(dir);
    if (real !== root && !real.startsWith(root + sep)) return null;
    if (!(await stat(real)).isDirectory()) return null;
    return join(real, target.slice(dir.length + 1));
  } catch {
    return null;
  }
}

/**
 * A file's text as notes are read (UTF-8, a byte order mark dropped, as `Bun.file().text()`
 * does, so versions are the same), and its bytes as well when they are not valid UTF-8: the text
 * then has U+FFFD in their place, and writing it back would lose them for good, so whatever keeps
 * the note as it was (History.keep) keeps the bytes instead.
 */
export async function readNoteBytes(file: string): Promise<{ text: string; bytes?: Uint8Array }> {
  const bytes = await Bun.file(file).bytes();
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { text: new TextDecoder("utf-8").decode(bytes), bytes };
  }
}

/** Flushes a file, or a folder (the names in it), to the disk. A file system that cannot flush a folder is left as it is. */
async function syncPath(path: string, folder = false): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } catch (err) {
    if (!folder) throw err;
  } finally {
    await handle.close();
  }
}

/**
 * Replaces a file's content atomically: written to a hidden temporary file next to it, flushed
 * to the disk, renamed over it, and the folder flushed too, so neither a crash nor a power cut
 * leaves a half-written or empty note, and the new name is there after one. Keeps the file's
 * permissions.
 */
export async function writeAtomically(file: string, content: string | Uint8Array): Promise<void> {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.markling-${randomBytes(6).toString("hex")}.tmp`);
  try {
    const handle = await open(tmp, "wx");
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const mode = (await stat(file).catch(() => null))?.mode;
    if (mode !== undefined) await chmod(tmp, mode & 0o7777);
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await syncPath(dir, true).catch(() => {});
}

/**
 * Moves or renames a file in the notes folder: the one way notes and attachments are moved,
 * whatever folders they are in. The caller has checked that nothing else is at `target`.
 * * A change of case only, which a file system that ignores case sees as the same file, goes
 *   through a temporary name, which every file system accepts.
 * * Otherwise a rename, which keeps everything about the file. A folder on another mount (a
 *   `Shared` folder mounted into several containers) refuses it (EXDEV): the file is then copied
 *   to a hidden temporary file in the target's folder, given the source's modification time and
 *   permissions, renamed into place (so a half-copied file is never seen under its name), and
 *   only then removed from where it was.
 */
export async function moveFile(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  if ((await realpath(target).catch(() => null)) === source) {
    const tmp = join(dirname(source), `.markling-${randomBytes(6).toString("hex")}.tmp`);
    await rename(source, tmp);
    await rename(tmp, target);
    return;
  }
  try {
    await rename(source, target);
    return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
  }
  const info = await stat(source);
  const tmp = join(dirname(target), `.markling-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await copyFile(source, tmp, fsConstants.COPYFILE_EXCL);
    await chmod(tmp, info.mode & 0o7777);
    await utimes(tmp, info.atime, info.mtime);
    await syncPath(tmp);
    await rename(tmp, target);
    await syncPath(dirname(target), true).catch(() => {});
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await rm(source);
}

/**
 * Folders that stay even when left empty, by notes folder: the roots of shared folders
 * (sharing/), so deleting or moving their last note does not end the share as "folder missing".
 * A test of a folder's path in the notes folder (`Family/Garden`).
 */
const keptFolders = new Map<string, (folder: string) => boolean>();

/** Keeps the folders `keep` names from being removed when left empty (removeEmptyFolders); null stops it. */
export function keepFolders(notesDir: string, keep: ((folder: string) => boolean) | null): void {
  if (keep) keptFolders.set(notesDir, keep);
  else keptFolders.delete(notesDir);
}

/**
 * Removes the folders a deletion left empty: `file`'s folder, then its parents, up to the notes
 * folder, which always stays. Stops at the first folder that is not empty, hidden files included
 * (a `.git` or `.DS_Store` keeps its folder: Markling ignores those files, but never deletes
 * them). For notes now, and for attachments when the attachment manager deletes them; also after a note is moved.
 * Never a folder kept by keepFolders.
 */
export async function removeEmptyFolders(notesDir: string, file: string): Promise<void> {
  const root = await realpath(notesDir);
  const kept = keptFolders.get(notesDir);
  let dir = dirname(file);
  while (dir.startsWith(root + sep)) {
    if (kept?.(dir.slice(root.length + 1).split(sep).join("/"))) return;
    try {
      await rmdir(dir); // Refuses a folder that is not empty.
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

/**
 * Where an attachment of a note moved from `oldFolder` to `newFolder` goes with it: the
 * attachments folder of the new folder, named `dir` (decisions.md, "Attaching files"), keeping
 * any subfolder it had inside the old one's (`Attachments/2026/x.png`, the old one's name in any
 * case); a file anywhere else goes there by its name alone.
 */
export function moveTarget(file: string, oldFolder: string, newFolder: string, dir?: string): string {
  const parts = file.split("/");
  const depth = oldFolder ? oldFolder.split("/").length : 0;
  const inOld = parts.length > depth + 1 && isAttachmentsFolder(parts.slice(0, depth + 1).join("/"), oldFolder);
  const rest = inOld ? parts.slice(depth + 1).join("/") : parts[parts.length - 1]!;
  return `${attachmentsFolderOf(newFolder, dir)}/${rest}`;
}

/** A note file found in the notes folder, with what the index compares to notice changes. */
export interface NoteFile {
  path: string;
  /** Modification time, in milliseconds. */
  mtime: number;
  size: number;
}

/** Everything in the notes folder: the notes, and every other file (attachments). */
export interface NotesFolder {
  notes: NoteFile[];
  /** Files that are not notes; `path` is the full path inside the notes folder, with its extension. */
  files: NoteFile[];
}

/**
 * Every file under the notes folder, skipping dot files and folders, the names `ignored` skips
 * (`ignore` in config.yaml) and symbolic links: the one walk used by the listing and by the
 * index, so both see the same notes. Notes are the `.md`
 * files (`path` without `.md`); every other file is an attachment (Requirements: 2).
 */
export async function walkNotesFolder(notesDir: string, ignored: IgnoreTest = ignoreTest([])): Promise<NotesFolder> {
  const notes: NoteFile[] = [];
  const files: NoteFile[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // The files of a folder are checked in parallel, and its subfolders walked in parallel:
    // one at a time, a folder of thousands of files took over a second.
    await Promise.all(
      entries.map(async (entry) => {
        if (ignored(entry.name)) return;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) return walk(full, `${prefix}${entry.name}/`);
        if (!entry.isFile()) return;
        const info = await stat(full).catch(() => null);
        if (!info) return;
        const note = entry.name.endsWith(NOTE_EXT) && entry.name.length > NOTE_EXT.length;
        const path = prefix + (note ? entry.name.slice(0, -NOTE_EXT.length) : entry.name);
        (note ? notes : files).push({ path, mtime: info.mtimeMs, size: info.size });
      }),
    );
  }
  await walk(notesDir, "");
  const byPath = (a: NoteFile, b: NoteFile) => a.path.localeCompare(b.path);
  return { notes: notes.sort(byPath), files: files.sort(byPath) };
}

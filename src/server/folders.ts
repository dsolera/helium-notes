import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { nameAllowed } from "../shared/links";

/**
 * The path with each of its folders (every segment but the last) spelt as a folder already
 * there, when one has that name in another case: `shared/Groceries` is `Shared/Groceries` when
 * `Shared` exists, so no second folder differing only in case is ever made (on a file system
 * that tells case apart; one that does not finds the same folder anyway). A folder of that exact
 * name wins, else the first in sorted order. From the first folder that does not exist, the rest
 * is kept as written. The last segment, a note's or file's own name, is never changed here
 * (matchPath matches it too).
 */
export async function matchFolders(notesDir: string, relative: string): Promise<string> {
  const segments = relative.split("/");
  let dir = notesDir;
  for (let i = 0; i < segments.length - 1; i++) {
    const entries: Dirent[] = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const names = entries.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
    const segment = segments[i]!;
    if (!names.includes(segment)) {
      const same = names.filter((n) => n.toLowerCase() === segment.toLowerCase()).sort();
      if (!same.length) break;
      segments[i] = same[0]!;
    }
    dir = join(dir, segments[i]!);
  }
  return segments.join("/");
}

/**
 * The path with its folders matched as matchFolders does, and its last segment, a file's name,
 * spelt as a file already there in that folder with that name in another case (`Shared/plan.md`
 * is `Shared/Plan.md` when that file exists): the exact name wins, else the first in sorted
 * order. Kept as written when no such file is there.
 */
export async function matchPath(notesDir: string, relative: string): Promise<string> {
  const matched = await matchFolders(notesDir, relative);
  const slash = matched.lastIndexOf("/");
  const folder = matched.slice(0, slash + 1);
  const name = matched.slice(slash + 1);
  const entries: Dirent[] = await readdir(join(notesDir, folder), { withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => !e.isDirectory()).map((e) => e.name);
  if (files.includes(name)) return matched;
  const same = files.filter((n) => n.toLowerCase() === name.toLowerCase()).sort();
  return same.length ? folder + same[0] : matched;
}

/**
 * Whether writing to `relative` (its folders matched, matchFolders) would make a folder with a name
 * Helium Notes gives to none (nameAllowed, Requirements: 1). Folders already there may have any.
 */
export async function newFolderRefused(notesDir: string, relative: string): Promise<boolean> {
  const folders = relative.split("/").slice(0, -1);
  // Nothing to look for on the disk, as nearly always.
  if (folders.every(nameAllowed)) return false;
  for (let i = 0; i < folders.length; i++) {
    const there = await stat(join(notesDir, ...folders.slice(0, i + 1))).catch(() => null);
    if (!there) return !folders.slice(i).every(nameAllowed);
  }
  return false;
}

/**
 * The space used in the data folder (Requirements: 39), shown on the Account page.
 */
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import type { AuthEnv } from "./auth/routes";
import { NOTE_EXT } from "./note-files";
import { readIgnoreTest, type IgnoreTest } from "./settings";
import { NOTES_DIR } from "./storage";

/** Bytes and files in one part of the data folder. */
export interface StoragePart {
  bytes: number;
  files: number;
}

/** Space used in the data folder, split the way the Account page shows it. */
export interface StorageUsage {
  /** The notes: the `.md` files of the notes folder that Markling lists. */
  notes: StoragePart;
  /** Every other file of the notes folder that Markling lists. */
  attachments: StoragePart;
  /**
   * Everything else: the index, templates, config.yaml, the icons, `.auth`, and the files of the
   * notes folder Markling skips (dot files and folders, the names `ignore` skips).
   */
  other: StoragePart;
}

/**
 * Walks the whole data folder (Account page, Storage): file sizes, not disk blocks; symbolic
 * links are not followed nor counted. Notes and attachments are told apart as in
 * walkNotesFolder (notes.ts), so the counts match what Markling lists.
 */
export async function storageUsage(dataDir: string, ignored: IgnoreTest): Promise<StorageUsage> {
  const usage: StorageUsage = { notes: { bytes: 0, files: 0 }, attachments: { bytes: 0, files: 0 }, other: { bytes: 0, files: 0 } };
  const add = (part: StoragePart, bytes: number) => {
    part.bytes += bytes;
    part.files++;
  };
  /** `listed`: a folder of the notes folder whose files Markling lists; false for any other. */
  async function walk(dir: string, listed: boolean): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    await Promise.all(
      entries.map(async (entry) => {
        const full = join(dir, entry.name);
        const shown = listed && !ignored(entry.name);
        if (entry.isDirectory()) return walk(full, shown || (dir === dataDir && entry.name === NOTES_DIR));
        if (!entry.isFile()) return;
        const info = await stat(full).catch(() => null);
        if (!info) return;
        const note = entry.name.endsWith(NOTE_EXT) && entry.name.length > NOTE_EXT.length;
        add(!shown ? usage.other : note ? usage.notes : usage.attachments, info.size);
      }),
    );
  }
  await walk(dataDir, false);
  return usage;
}

/** `GET /api/storage`: the space used in the data folder, for the Account page. */
export function storageRoutes(dataDir: string) {
  const r = new Hono<AuthEnv>();
  r.get("/storage", async (c) => c.json(await storageUsage(dataDir, await readIgnoreTest(dataDir))));
  return r;
}

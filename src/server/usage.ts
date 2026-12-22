/**
 * The space used in the data folder (Requirements: 39), shown on the Storage page (and its total on the Account page).
 */
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import type { AuthEnv } from "./auth/routes";
import { NOTE_EXT } from "./note-files";
import { ignoreTest, readSettings, type IgnoreTest } from "./settings";
import { NOTES_DIR } from "./storage";
import { HISTORY_DIR } from "./history";
import { BIN_DIR } from "./bin";

/** Bytes and files in one part of the data folder. */
export interface StoragePart {
  bytes: number;
  files: number;
}

/** Space used in the data folder, split the way the Storage page shows it. */
export interface StorageUsage {
  /** The notes: the `.md` files of the notes folder that Helium Notes lists. */
  notes: StoragePart;
  /** Every other file of the notes folder that Helium Notes lists. */
  attachments: StoragePart;
  /** Earlier versions of notes (Requirements: 47): `history/`. */
  history: StoragePart;
  /** Deleted notes and files (Requirements: 47): `bin/`. */
  bin: StoragePart;
  /**
   * Everything else: the index, templates, config.yaml, the icons, `.auth`, and the files of the
   * notes folder Helium Notes skips (dot files and folders, the names `ignore` skips).
   */
  other: StoragePart;
}

/**
 * Walks the whole data folder (the Storage page): file sizes, not disk blocks; symbolic
 * links are not followed nor counted. Notes and attachments are told apart as in
 * walkNotesFolder (notes.ts), so the counts match what Helium Notes lists.
 */
export async function storageUsage(dataDir: string, ignored: IgnoreTest): Promise<StorageUsage> {
  const usage: StorageUsage = {
    notes: { bytes: 0, files: 0 },
    attachments: { bytes: 0, files: 0 },
    history: { bytes: 0, files: 0 },
    bin: { bytes: 0, files: 0 },
    other: { bytes: 0, files: 0 },
  };
  const add = (part: StoragePart, bytes: number) => {
    part.bytes += bytes;
    part.files++;
  };
  /**
   * `listed`: a folder of the notes folder whose files Helium Notes lists; false for any other.
   * `kept`: the part of a folder of the history or the bin.
   */
  async function walk(dir: string, listed: boolean, kept: StoragePart | null = null): Promise<void> {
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
        const top = dir === dataDir;
        if (entry.isDirectory()) {
          const part = top && entry.name === HISTORY_DIR ? usage.history : top && entry.name === BIN_DIR ? usage.bin : kept;
          return walk(full, shown || (top && entry.name === NOTES_DIR), part);
        }
        if (!entry.isFile()) return;
        const info = await stat(full).catch(() => null);
        if (!info) return;
        const note = entry.name.endsWith(NOTE_EXT) && entry.name.length > NOTE_EXT.length;
        add(kept ? kept : !shown ? usage.other : note ? usage.notes : usage.attachments, info.size);
      }),
    );
  }
  await walk(dataDir, false);
  return usage;
}

/** The whole data folder's size, in bytes: what `storage.limit` is checked against. */
export function totalUsage(usage: StorageUsage): number {
  return Object.values(usage).reduce((sum, part: StoragePart) => sum + part.bytes, 0);
}

/**
 * `GET /api/storage`: the space used in the data folder, for the Storage and Account pages, and
 * `limit`, `storage.limit` in bytes (null when off), which the Storage page shows.
 */
export function storageRoutes(dataDir: string) {
  const r = new Hono<AuthEnv>();
  r.get("/storage", async (c) => {
    const { ignore, storageLimit } = await readSettings(dataDir);
    return c.json({ ...(await storageUsage(dataDir, ignoreTest(ignore))), limit: storageLimit });
  });
  return r;
}

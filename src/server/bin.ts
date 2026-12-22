/**
 * The bin (Requirements: 47; decisions.md, "Note history and the bin"): deleted notes and files,
 * kept in `/data/bin` for `bin.keep-days`, one folder per delete, named by its time and who
 * deleted, as versions are (history.ts):
 *
 * ```
 * bin/2026-12-12T10-30-05Z_Chrome on Android/
 *   notes/Projects/Garden plan.md/…versions…     the note's history, its last content included
 *   files/Projects/Attachments/photo.jpg         the files deleted with it
 * ```
 *
 * A note deleted outside Helium Notes is not here: its history stays in `/data/history`, and the bin
 * page lists it as removed outside Helium Notes (`NoteStore.binList`).
 */
import type { Dirent } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { NOTE_EXT } from "./note-files";
import { listVersions, parseVersionName, safeSourceName, stamp, stampTime, type Version } from "./history";

/** The folder of the data volume holding the bin. */
export const BIN_DIR = "bin";

const ENTRY_NAME = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ)(?:-(\d+))?_(.+)$/;

/** One delete, as the bin page lists it. */
export interface BinEntry {
  id: string;
  /** When it was deleted, in ms. */
  time: number;
  /** Who deleted it: a device, an agent's token name. */
  source: string;
  /** The notes deleted (one at most, from Helium Notes), each with its latest version's time. */
  notes: { path: string; modified: number; versions: number }[];
  /** The files deleted, paths in the notes folder with their extensions. */
  files: { path: string; size: number }[];
}

/** An entry's folder name read, or null when it is not one. */
export function parseEntryId(id: string): { time: number; n: number; source: string } | null {
  if (id.includes("/") || id.includes("\\")) return null;
  const m = ENTRY_NAME.exec(id);
  if (!m) return null;
  const time = stampTime(m[1]!);
  return Number.isNaN(time) ? null : { time, n: m[2] ? Number(m[2]) : 1, source: m[3]! };
}

/** A path inside an entry (a note's, without `.md`, or a file's): relative, no `.` or `..`, no empty segment. */
function safeRelative(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") && path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

export class Bin {
  readonly root: string;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.root = join(dataDir, BIN_DIR);
  }

  /**
   * A new, empty entry for a delete by `source`, at `time` (now, or an entry's own time brought
   * by an import); answers its id.
   */
  async create(source: string, time = this.now()): Promise<string> {
    const s = stamp(time);
    const name = safeSourceName(source);
    for (let n = 1; ; n++) {
      const id = `${n < 2 ? s : `${s}-${n}`}_${name}`;
      const made = await mkdir(join(this.root, id), { recursive: true });
      // mkdir answers the first folder it created: undefined when the entry was there already.
      if (made !== undefined) return id;
    }
  }

  /** The entry's folder, or null for an id that is not one. */
  entry(id: string): string | null {
    return parseEntryId(id) ? join(this.root, id) : null;
  }

  /** Where a note's history goes in an entry (or is, once there). */
  noteFolder(id: string, path: string): string | null {
    const entry = this.entry(id);
    return entry && safeRelative(path) ? join(entry, "notes", ...path.split("/")) + NOTE_EXT : null;
  }

  /** Where a file goes in an entry (or is, once there). */
  file(id: string, path: string): string | null {
    const entry = this.entry(id);
    return entry && safeRelative(path) ? join(entry, "files", ...path.split("/")) : null;
  }

  /** An entry's notes and files, or null when there is no such entry. */
  async read(id: string): Promise<BinEntry | null> {
    const parsed = parseEntryId(id);
    const dir = this.entry(id);
    if (!parsed || !dir || !(await stat(dir).catch(() => null))) return null;
    const notes: BinEntry["notes"] = [];
    const files: BinEntry["files"] = [];
    const walkNotes = async (folder: string, prefix: string): Promise<void> => {
      const entries: Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const full = join(folder, e.name);
        const names = await readdir(full).catch(() => [] as string[]);
        if (e.name.endsWith(NOTE_EXT) && names.some((n) => parseVersionName(n))) {
          const versions = await listVersions(full);
          notes.push({ path: prefix + e.name.slice(0, -NOTE_EXT.length), modified: versions[0]?.time ?? parsed.time, versions: versions.length });
        } else {
          await walkNotes(full, `${prefix}${e.name}/`);
        }
      }
    };
    const walkFiles = async (folder: string, prefix: string): Promise<void> => {
      const entries: Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const full = join(folder, e.name);
        if (e.isDirectory()) await walkFiles(full, `${prefix}${e.name}/`);
        else if (e.isFile()) files.push({ path: prefix + e.name, size: (await stat(full).catch(() => null))?.size ?? 0 });
      }
    };
    await walkNotes(join(dir, "notes"), "");
    await walkFiles(join(dir, "files"), "");
    notes.sort((a, b) => a.path.localeCompare(b.path));
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { id, time: parsed.time, source: parsed.source, notes, files };
  }

  /** Every entry, newest first. Empty entries (everything restored) are removed on the way. */
  async list(): Promise<BinEntry[]> {
    const names = await readdir(this.root).catch(() => [] as string[]);
    const entries: (BinEntry & { n: number })[] = [];
    for (const id of names) {
      const parsed = parseEntryId(id);
      if (!parsed) continue;
      const entry = await this.read(id);
      if (!entry) continue;
      if (!entry.notes.length && !entry.files.length) {
        await this.remove(id);
        continue;
      }
      entries.push({ ...entry, n: parsed.n });
    }
    entries.sort((a, b) => b.time - a.time || b.n - a.n);
    return entries.map(({ n: _, ...e }) => e);
  }

  /** The versions of a note in an entry, newest first. */
  async versions(id: string, path: string): Promise<Version[]> {
    const folder = this.noteFolder(id, path);
    return folder ? listVersions(folder) : [];
  }

  /** Deletes an entry for good. False when there is no such entry. */
  async remove(id: string): Promise<boolean> {
    const dir = this.entry(id);
    if (!dir || !(await stat(dir).catch(() => null))) return false;
    await rm(dir, { recursive: true, force: true });
    return true;
  }

  /** Removes an entry when nothing is left in it (all restored). */
  async removeIfEmpty(id: string): Promise<void> {
    const entry = await this.read(id);
    if (entry && !entry.notes.length && !entry.files.length) await this.remove(id);
  }

  /** Deletes the entries older than `keepMs`; answers what they held (read just before). */
  async expire(keepMs: number): Promise<BinEntry[]> {
    const now = this.now();
    const removed: BinEntry[] = [];
    for (const id of await readdir(this.root).catch(() => [] as string[])) {
      const parsed = parseEntryId(id);
      if (!parsed || now - parsed.time < keepMs) continue;
      const entry = await this.read(id);
      if (entry && (await this.remove(id))) removed.push(entry);
    }
    return removed;
  }
}

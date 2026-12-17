/**
 * Importing notes and attachments from a ZIP file (Requirements: 39), from the Account page.
 * Everything in it is taken as notes (`.md`) and attachments, and merged into the notes folder:
 * `Work/Ideas.md` in the archive becomes `notes/Work/Ideas.md`. An archive holding a single
 * folder (what zipping a folder makes) is taken from inside that folder.
 *
 * A Markling download (export.ts: `notes/` with `config.yaml` or `.auth/` beside it) is taken
 * apart instead: its `notes` folder goes into the notes folder, its `templates` into the
 * templates folder (`.md` files directly in it, at most MAX_TEMPLATE_BYTES, named as the
 * templates there in another case), and the rest (settings, password, icons) is left out. Its
 * history and bin, when it has them (export.ts, ticked there), are merged into those here unless
 * unticked in the dialog, never asking about a file: a version is added to the note's history
 * (spelt as the note here), numbered in its second when that name holds other content, and an
 * entry of the bin is added whole, numbered when its name is taken by another one; versions and
 * entries here already are left as they are, and entries older than `bin.keep-days` are skipped.
 * The note here keeps being its history's latest version: when it is not, after the merge, it is
 * kept again as `existing` ("Already there").
 *
 * A note here with other content that the user chose to keep: the imported text goes to the bin
 * (one entry, from `import`) unless its history holds it already, so choosing never loses it.
 *
 * Two steps, so the user can choose for every file that is there already with other content:
 *
 * 1. `POST /api/import` with the ZIP file's bytes. It is kept in `.import/` in the data folder
 *    (hidden, left out of the download) and checked: which files are new, which are there with
 *    the same content (left as they are), which are there with other content (conflicts), and
 *    which cannot be imported, with why. Without conflicts it is imported at once (`result`);
 *    with some, the answer lists them (`{id, area, path}`) with the upload's `id`.
 * 2. `POST /api/import/:id` with `{replace}`, the ids of the conflicts to replace with the
 *    imported file; the others keep the file there. `DELETE /api/import/:id` cancels.
 *
 * Writing goes through the notes' write queue, one file at a time: each is extracted to a hidden
 * temporary file in its folder, checked against the archive's CRC, given its modification time
 * from the archive, then renamed into place, so a half-written file is never seen. Folders and
 * names already there in another case are used (folders.ts), as for every write. Folders the
 * import creates get their time from the archive too, when it has an entry for them.
 *
 * Ownership: the server runs as the data folder's user (PUID:PGID, or `--user`), so what it
 * creates belongs to that user, as every note it saves. The owner recorded in the archive (the
 * user of the machine that made it) is never used, nor its permissions: new files and folders
 * get the usual ones (the umask). A replaced file keeps the owner, group and permissions of the
 * one it replaces, as far as the server may set them (its own user, a group it is in).
 *
 * Skipped silently: folders themselves, dot files and folders (`.DS_Store`, `.obsidian`: Markling
 * ignores them anyway) and the `__MACOSX` folder macOS adds. Skipped with a reason: symbolic
 * links, names that leave the archive's folder (`..`) or that Markling refuses, names that the
 * `ignore` list of config.yaml skips, encrypted entries, other compression methods, and a second
 * file with the same name as another in another case.
 */
import type { Dirent } from "node:fs";
import { createWriteStream } from "node:fs";
import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { chmod, chown, lstat, mkdir, open, readdir, realpath, rename, rm, stat, statfs, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { Hono } from "hono";
import { attachmentName, isNoteName, validAttachmentPath } from "./attachments";
import { AUTH_DIR } from "./auth/auth";
import { requester, type AuthEnv } from "./auth/routes";
import { matchFolders, matchPath } from "./folders";
import { NOTE_EXT, resolveWritablePath } from "./note-files";
import { validNotePath } from "./rename";
import type { NoteIndex } from "./search-index";
import { CONFIG_FILE, readIgnoreTest, type IgnoreTest } from "./settings";
import { NOTES_DIR } from "./storage";
import { fixedNameLike, listTemplates, MAX_TEMPLATE_BYTES, templateFile, TEMPLATES_DIR, validName } from "./templates";
import { entryStream, readable, readZipEntries, ZipError, type ZipEntry } from "./unzip";
import { WriteQueue } from "./write-queue";
import { EXISTING, HISTORY_DIR, parseVersionName, safeSourceName, stamp, type History, type Source } from "./history";
import { BIN_DIR, parseEntryId, type Bin } from "./bin";
import { readSettings } from "./settings";

/** Folder of the data folder holding uploaded ZIP files until they are imported or cancelled. */
export const IMPORT_DIR = ".import";

/** Largest ZIP file accepted (a download with the history can be large; it is streamed to disk). */
export const MAX_IMPORT_BYTES = 1024 * 1024 * 1024;

/** An upload not imported nor cancelled within this time is deleted at the next upload. */
const STALE_MS = 24 * 60 * 60 * 1000;

const ID = /^[0-9a-f]{24}$/;

/** Where an imported file goes: the notes folder, or (from a Markling download) the templates folder. */
export type ImportArea = "notes" | "templates";

/** A file of the archive to import, and where it goes. */
export interface ImportItem {
  entry: ZipEntry;
  area: ImportArea;
  /** Path in its folder, with `/`, spelt as the folders and file already there. */
  path: string;
  /** What the choices name it by: `notes:Work/Ideas.md`, `templates:Meeting.md`. */
  id: string;
  /** The file it is written to. */
  target: string;
  /** Not there yet; there with the same content; there with other content. */
  state: "new" | "same" | "conflict";
}

/** A version of a note's history, from a Markling download. */
export interface HistoryItem {
  entry: ZipEntry;
  /** The note's path without `.md`, spelt as the note here (or in the archive). */
  note: string;
  /** The version's file name. */
  id: string;
  /** Not here; here with the same content; here under that name with other content (numbered). */
  state: "new" | "same" | "renumbered";
}

/** An entry of the bin, from a Markling download, with its files at their paths in it. */
export interface BinItem {
  /** Its folder's name in the archive. */
  id: string;
  time: number;
  source: string;
  /** `notes/<path>.md/<version>` and `files/<path>`. */
  files: { entry: ZipEntry; path: string }[];
  /** Not here; here with every file the same (left as it is). */
  state: "new" | "same";
}

/** What importing the history and the bin would add. */
export interface HistorySummary {
  /** Notes with versions to add. */
  notes: number;
  /** Versions to add. */
  versions: number;
  /** Versions here already. */
  unchanged: number;
}

export interface BinSummary {
  /** Entries to add. */
  entries: number;
  /** Entries here already. */
  unchanged: number;
  /** Entries older than `bin.keep-days`, skipped. */
  expired: number;
}

/** What the import of the history and the bin may add, chosen in the dialog (both by default). */
export interface ImportOptions {
  history?: boolean;
  bin?: boolean;
}

/** An entry of the archive left out, with why. */
export interface SkippedEntry {
  name: string;
  reason: string;
}

export interface ImportPlan {
  items: ImportItem[];
  /** The archive's folder entries, where they go in the notes folder, with their times. */
  folders: { path: string; mtime: number }[];
  skipped: SkippedEntry[];
  /** The folder the whole archive was in, taken away from every path; null when there was none. */
  root: string | null;
  /** A Markling download: only its `notes` and `templates` folders were taken (and its history and bin). */
  markling: boolean;
  /** Versions of its history (a Markling download's). */
  history: HistoryItem[];
  /** Entries of its bin (a Markling download's), not expired. */
  bin: BinItem[];
  /** Entries of its bin skipped as older than `bin.keep-days`. */
  expired: number;
}

export interface ImportResult {
  added: number;
  replaced: number;
  /** Conflicts left as they were here. */
  kept: number;
  /** There already with the same content. */
  unchanged: number;
  /** Versions added to histories. */
  versions: number;
  /** Entries added to the bin. */
  binEntries: number;
  /** Notes kept as they were here whose imported text went to the bin. */
  binned: number;
  skipped: SkippedEntry[];
}

/** Junk that tools add to archives, never wanted as notes or attachments. */
function junk(segments: string[]): boolean {
  return segments.some((s) => (s.startsWith(".") && s !== "." && s !== "..") || s === "__MACOSX") || /^(thumbs\.db|desktop\.ini)$/i.test(segments.at(-1)!);
}

/** The CRC-32 of a file, to tell whether a file there is the one in the archive. */
async function fileCrc(file: string): Promise<number> {
  const handle = await open(file, "r");
  try {
    let crc = 0;
    const buffer = Buffer.allocUnsafe(256 * 1024);
    for (let position = 0; ; ) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) return crc >>> 0;
      crc = crc32(buffer.subarray(0, bytesRead), crc);
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

/** Why a path inside the archive cannot become a note or an attachment; null when it can. */
function refusal(path: string, ignored: IgnoreTest): string | null {
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..") || /[\0]/.test(path)) return "Its path leaves the ZIP file's folder.";
  if (segments.some(ignored)) return "Skipped by the ignore list in config.yaml.";
  if (isNoteName(path)) {
    if (!validNotePath(path.slice(0, -NOTE_EXT.length)) || path.length > 1000) return "Markling does not accept this note's name.";
  } else if (!validAttachmentPath(path)) {
    const name = segments.at(-1)!;
    return attachmentName(name) === name ? "Markling does not accept a folder's name in its path." : "Markling does not accept this file's name.";
  }
  return null;
}

/** Why an entry cannot be read at all; null when it can. */
function unusable(entry: ZipEntry): string | null {
  if (entry.symlink) return "A symbolic link.";
  if (entry.encrypted) return "Encrypted in the ZIP file.";
  if (!readable(entry)) return "Compressed in a way Markling cannot read (only stored and deflated files).";
  return null;
}

/** Whether a file there is the archive's entry: the same size and CRC-32. */
async function same(file: string, there: Stats, entry: ZipEntry): Promise<boolean> {
  return there.size === entry.size && (await fileCrc(file).catch(() => -1)) === entry.crc >>> 0;
}

/**
 * Whether the archive's paths (from its top, its single folder taken away) are those of a
 * Markling download (export.ts): a `notes` folder with `config.yaml` or the `.auth` folder beside
 * it. A `notes` folder beside a `templates` one alone is not enough: other tools' vaults have both.
 */
function isMarklingDownload(paths: string[]): boolean {
  return paths.some((p) => p.startsWith(`${NOTES_DIR}/`)) && paths.some((p) => p === CONFIG_FILE || p.startsWith(`${AUTH_DIR}/`));
}

/**
 * What importing the archive's `entries` would do: each file's path in the notes folder (or the
 * templates folder, from a Markling download) and whether it is new, the same or a conflict, and
 * what is skipped. Reads the data folder only; applyImport plans again, so changes made meanwhile
 * count.
 */
export async function planImport(dataDir: string, entries: ZipEntry[], now = Date.now()): Promise<ImportPlan> {
  const notesDir = join(dataDir, NOTES_DIR);
  const ignored = await readIgnoreTest(dataDir);
  const skipped: SkippedEntry[] = [];

  const all = entries
    .map((entry) => ({ entry, path: entry.name.normalize("NFC").replace(/^(\.\/|\/)+/, "").replace(/\/+$/, "") }))
    .filter((e) => e.path);

  // The whole archive in one folder (a zipped folder): its content goes to the top. Junk
  // (`__MACOSX`, dot files) does not count as a second folder. Not for a Markling download at
  // the top, whose `notes` may be its only folder that is not hidden.
  const useful = all.filter((e) => !e.entry.directory && !junk(e.path.split("/")));
  const firsts = new Set(useful.map((f) => f.path.split("/")[0]));
  const root =
    !isMarklingDownload(all.map((e) => e.path)) && useful.length > 0 && firsts.size === 1 && useful.every((f) => f.path.includes("/"))
      ? [...firsts][0]!
      : null;
  if (root !== null) {
    for (const e of all) e.path = e.path === root ? "" : e.path.startsWith(`${root}/`) ? e.path.slice(root.length + 1) : e.path;
  }

  // A Markling download: its notes into the notes folder, its templates into the templates
  // folder, and nothing else (settings, password, icons) without a word.
  const markling = isMarklingDownload(all.map((e) => e.path));
  const files: { entry: ZipEntry; path: string }[] = [];
  const templates: { entry: ZipEntry; path: string }[] = [];
  const dirs: { entry: ZipEntry; path: string }[] = [];
  const versions: { entry: ZipEntry; path: string }[] = [];
  const binFiles: { entry: ZipEntry; path: string }[] = [];
  for (const e of all) {
    let { path } = e;
    let area: ImportArea = "notes";
    if (markling) {
      if (path.startsWith(`${NOTES_DIR}/`)) path = path.slice(NOTES_DIR.length + 1);
      else if ((path.startsWith(`${HISTORY_DIR}/`) || path.startsWith(`${BIN_DIR}/`)) && !e.entry.directory) {
        const inHistory = path.startsWith(`${HISTORY_DIR}/`);
        const rest = path.slice((inHistory ? HISTORY_DIR : BIN_DIR).length + 1);
        if (rest && !junk(rest.split("/"))) (inHistory ? versions : binFiles).push({ entry: e.entry, path: rest });
        continue;
      } else if (path.startsWith(`${TEMPLATES_DIR}/`) && !e.entry.directory) {
        path = path.slice(TEMPLATES_DIR.length + 1);
        area = "templates";
      } else continue;
    }
    if (!path || junk(path.split("/"))) continue;
    (e.entry.directory ? dirs : area === "templates" ? templates : files).push({ entry: e.entry, path });
  }

  const items: ImportItem[] = [];
  const add = (entry: ZipEntry, area: ImportArea, path: string, target: string, state: ImportItem["state"]) =>
    items.push({ entry, area, path, id: `${area}:${path}`, target, state });
  // Folders and files of the archive by their name in lower case: the first spelling is kept
  // (`Work/a.md` and `work/b.md` both go to `Work`), and a second file differing only in case is
  // skipped, as Markling never makes two names differing only in case.
  const folders = new Map<string, string>();
  const taken = new Set<string>();
  for (const { entry, path: raw } of files) {
    const skip = (reason: string) => skipped.push({ name: entry.name, reason });
    const refused = entry.symlink ? unusable(entry) : (refusal(raw, ignored) ?? unusable(entry));
    if (refused) {
      skip(refused);
      continue;
    }
    // The folders and name already there in another case, then the archive's own first spelling.
    const segments = (await matchPath(notesDir, raw)).split("/");
    for (let i = 0; i < segments.length - 1; i++) {
      const key = segments.slice(0, i + 1).join("/").toLowerCase();
      const spelt = folders.get(key);
      if (spelt) segments[i] = spelt.slice(spelt.lastIndexOf("/") + 1);
      else folders.set(key, segments.slice(0, i + 1).join("/"));
    }
    const path = segments.join("/");
    if (taken.has(path.toLowerCase())) {
      skip("Another file in the ZIP file has the same name in another case.");
      continue;
    }
    taken.add(path.toLowerCase());

    const target = await resolveWritablePath(notesDir, path);
    if (!target) {
      skip("Its folder is not a folder here, or is outside the notes folder.");
      continue;
    }
    const there = await stat(target).catch(() => null);
    if (!there) add(entry, "notes", path, target, "new");
    else if (!there.isFile()) skip("A folder here has that name.");
    else add(entry, "notes", path, target, (await same(target, there, entry)) ? "same" : "conflict");
  }

  // Templates: `.md` files directly in the templates folder, named as the templates there in
  // another case (Default and Journal always so spelt), as the Templates page names them.
  const existing = await listTemplates(dataDir);
  const takenTemplates = new Set<string>();
  for (const { entry, path } of templates) {
    const skip = (reason: string) => skipped.push({ name: entry.name, reason });
    const name = isNoteName(path) ? path.slice(0, -NOTE_EXT.length) : null;
    const refused = entry.symlink
      ? unusable(entry)
      : path.includes("/") || !name
        ? "Not a template: templates are .md files directly in the templates folder."
        : !validName(name)
          ? "Markling does not accept this template's name."
          : entry.size > MAX_TEMPLATE_BYTES
            ? `Too large for a template (${MAX_TEMPLATE_BYTES / 1024} KB at most).`
            : unusable(entry);
    if (refused) {
      skip(refused);
      continue;
    }
    const spelt = fixedNameLike(name!) ?? existing.find((t) => t.toLowerCase() === name!.toLowerCase()) ?? name!;
    if (takenTemplates.has(spelt.toLowerCase())) {
      skip("Another template in the ZIP file has the same name in another case.");
      continue;
    }
    takenTemplates.add(spelt.toLowerCase());
    const file = spelt + NOTE_EXT;
    const current = await templateFile(dataDir, spelt);
    if (current) {
      const there = await stat(current);
      add(entry, "templates", file, current, (await same(current, there, entry)) ? "same" : "conflict");
      continue;
    }
    const target = join(dataDir, TEMPLATES_DIR, file);
    if (await lstat(target).catch(() => null)) skip("Something here that is not a template has that name.");
    else add(entry, "templates", file, target, "new");
  }

  // Folder entries, spelt as the files' folders are (the folder there, else the archive's first spelling).
  const spelt: ImportPlan["folders"] = [];
  for (const { entry, path } of dirs) {
    if (!path || refusal(`${path}/x`, ignored)) continue;
    const segments = (await matchFolders(notesDir, `${path}/x`)).split("/").slice(0, -1);
    for (let i = 0; i < segments.length; i++) {
      const known = folders.get(segments.slice(0, i + 1).join("/").toLowerCase());
      if (known) segments[i] = known.slice(known.lastIndexOf("/") + 1);
    }
    spelt.push({ path: segments.join("/"), mtime: entry.mtime });
  }

  // The history: each version to its note's history, the note spelt as here (folders and name in
  // another case), else as the archive's notes spell their folders.
  const history: HistoryItem[] = [];
  for (const { entry, path } of versions) {
    const skip = (reason: string) => skipped.push({ name: entry.name, reason });
    const read = versionPath(path, ignored);
    if (typeof read === "string") {
      skip(read);
      continue;
    }
    const refused = unusable(entry);
    if (refused) {
      skip(refused);
      continue;
    }
    const segments = (await matchPath(notesDir, `${read.note}${NOTE_EXT}`)).split("/");
    for (let i = 0; i < segments.length - 1; i++) {
      const known = folders.get(segments.slice(0, i + 1).join("/").toLowerCase());
      if (known) segments[i] = known.slice(known.lastIndexOf("/") + 1);
    }
    const note = segments.join("/").slice(0, -NOTE_EXT.length);
    const file = join(dataDir, HISTORY_DIR, ...note.split("/")) + NOTE_EXT;
    const there = await stat(join(file, read.id)).catch(() => null);
    const state = !there ? "new" : there.isFile() && (await same(join(file, read.id), there, entry)) ? "same" : "renumbered";
    history.push({ entry, note, id: read.id, state });
  }

  // The bin: whole entries, by their folder's name; those past `bin.keep-days` skipped.
  const keepMs = (await readSettings(dataDir, () => {})).binKeepMs;
  const bins = new Map<string, BinItem>();
  const expiredIds = new Set<string>();
  for (const { entry, path } of binFiles) {
    const skip = (reason: string) => skipped.push({ name: entry.name, reason });
    const slash = path.indexOf("/");
    const id = slash < 0 ? path : path.slice(0, slash);
    const parsed = parseEntryId(id);
    if (!parsed || safeSourceName(parsed.source) !== parsed.source) {
      skip("Not an entry of the bin.");
      continue;
    }
    if (now - parsed.time >= keepMs) {
      expiredIds.add(id);
      continue;
    }
    const inside = path.slice(slash + 1);
    const reason =
      slash < 0
        ? "Not an entry of the bin."
        : inside.startsWith("notes/")
          ? (() => {
              const read = versionPath(inside.slice("notes/".length), ignored);
              return typeof read === "string" ? read : null;
            })()
          : inside.startsWith("files/")
            ? refusal(inside.slice("files/".length), ignored)
            : "Not an entry of the bin.";
    const refused = reason ?? unusable(entry);
    if (refused) {
      skip(refused);
      continue;
    }
    let item = bins.get(id);
    if (!item) bins.set(id, (item = { id, time: parsed.time, source: parsed.source, files: [], state: "new" }));
    item.files.push({ entry, path: inside });
  }
  for (const item of bins.values()) {
    const dir = join(dataDir, BIN_DIR, item.id);
    let allSame = !!(await stat(dir).catch(() => null));
    for (const f of item.files) {
      if (!allSame) break;
      const file = join(dir, ...f.path.split("/"));
      const there = await stat(file).catch(() => null);
      allSame = !!there && there.isFile() && (await same(file, there, f.entry));
    }
    if (allSame) item.state = "same";
  }
  return { items, folders: spelt, skipped, root, markling, history, bin: [...bins.values()], expired: expiredIds.size };
}

/**
 * A version's path in a history folder (`Work/Ideas.md/2026-12-12T10-30-05Z_Phone.md`) read: the
 * note's path and the version's file name, or why it is not one.
 */
function versionPath(path: string, ignored: IgnoreTest): { note: string; id: string } | string {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, Math.max(slash, 0));
  const id = path.slice(slash + 1);
  const parsed = parseVersionName(id);
  if (slash < 0 || !folder.endsWith(NOTE_EXT) || folder.endsWith(`/${NOTE_EXT}`) || folder === NOTE_EXT || !parsed || safeSourceName(parsed.source) !== parsed.source) return "Not a version of a note.";
  return refusal(folder, ignored) ?? { note: folder.slice(0, -NOTE_EXT.length), id };
}

/**
 * Extracts one entry to `target` through a hidden temporary file beside it, with the entry's
 * modification time (also as its access time: the archive rarely has one). Replacing `previous`,
 * it takes that file's owner, group and permissions first, as far as allowed (an owner the server
 * may not give leaves the file the server's, as any note it writes). Answers the first folder it
 * had to create, if any.
 */
async function extract(zip: string, entry: ZipEntry, target: string, previous: Stats | null): Promise<string | undefined> {
  const created = await mkdir(dirname(target), { recursive: true });
  const tmp = join(dirname(target), `.markling-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await pipeline(await entryStream(zip, entry), createWriteStream(tmp, { flags: "wx" }));
    if (previous) {
      await chown(tmp, previous.uid, previous.gid).catch(() => chown(tmp, -1, previous.gid).catch(() => {}));
      await chmod(tmp, previous.mode & 0o7777).catch(() => {});
    }
    const time = new Date(entry.mtime);
    await utimes(tmp, time, time).catch(() => {});
    await rename(tmp, target);
    return created;
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** The entry's bytes as text (a note's, to compare or put in the bin). */
async function entryText(zip: string, entry: ZipEntry): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await entryStream(zip, entry)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Where the history, the bin and the import's own bin entry are, when the server has them. */
export interface ImportStores {
  history?: History;
  bin?: Bin;
}

/**
 * Imports the archive at `zip`: plans again (the notes folder may have changed since the check),
 * writes the new files, replaces the conflicting ones listed in `replace` (their `id`), and
 * keeps the others; merges the history and the bin as `options` say. Run inside the write queue.
 */
export async function applyImport(
  dataDir: string,
  zip: string,
  replace: Set<string>,
  stores: ImportStores = {},
  options: ImportOptions = { history: true, bin: true },
): Promise<ImportResult> {
  const { history, bin } = stores;
  // One import's notes each get a version of their own, never merged with another change (Requirements: 47).
  const source: Source = { name: "import", key: `import:${Date.now()}` };
  const notesDir = join(dataDir, NOTES_DIR);
  const plan = await planImport(dataDir, await readZipEntries(zip));
  const result: ImportResult = { added: 0, replaced: 0, kept: 0, unchanged: 0, versions: 0, binEntries: 0, binned: 0, skipped: plan.skipped };
  const created = new Set<string>();

  // The history's versions, by note, merged into a note's history when that note is reached.
  const versionsOf = new Map<string, HistoryItem[]>();
  if (history && options.history) {
    for (const item of plan.history) {
      if (item.state === "same") continue;
      const list = versionsOf.get(item.note);
      if (list) list.push(item);
      else versionsOf.set(item.note, [item]);
    }
  }
  const merge = async (note: string) => {
    const items = versionsOf.get(note);
    if (!items) return;
    versionsOf.delete(note);
    for (const item of items) {
      try {
        const target = await history!.importTarget(note, item.id, async (file) => {
          const there = await stat(file).catch(() => null);
          return !!there && there.isFile() && (await same(file, there, item.entry));
        });
        if (!target) continue;
        await extract(zip, item.entry, target, null);
        result.versions++;
      } catch (err) {
        result.skipped.push({ name: item.entry.name, reason: err instanceof ZipError ? err.message : "It could not be written." });
      }
    }
    history!.imported(note);
  };
  /** After a merge, the note as it is here stays its history's latest version (as `existing`). */
  const keepHere = async (note: string, file: string) => {
    const there = await stat(file).catch(() => null);
    if (there?.isFile()) await history!.keep(note, await Bun.file(file).text(), there.mtimeMs, EXISTING).catch(() => {});
  };

  // One bin entry for the imported text of the notes kept as they were here, made when needed.
  let keptEntry: string | null = null;
  const toBin = async (note: string, item: ImportItem) => {
    if (!bin) return;
    const text = await entryText(zip, item.entry);
    if (history && (await history.holds(note, text))) return;
    keptEntry ??= await bin.create(source.name);
    const folder = bin.noteFolder(keptEntry, note)!;
    await mkdir(folder, { recursive: true });
    const file = join(folder, `${stamp(Math.min(item.entry.mtime, Date.now()))}_${source.name}${NOTE_EXT}`);
    await Bun.write(file, text);
    result.binned++;
  };

  for (const item of plan.items) {
    const { target } = item;
    const note = item.area === "notes" && isNoteName(item.path) ? item.path.slice(0, -NOTE_EXT.length) : null;
    const merging = note !== null && versionsOf.has(note);
    try {
      if (item.state === "same" || (item.state === "conflict" && !replace.has(item.id))) {
        if (item.state === "same") result.unchanged++;
        else result.kept++;
        if (merging) {
          await merge(note);
          await keepHere(note, target);
        }
        if (item.state === "conflict" && note) await toBin(note, item);
        continue;
      }
      const previous = item.state === "conflict" ? await stat(target).catch(() => null) : null;
      // A note replaced keeps what it was in its history.
      if (note && history && previous) await history.keep(note, await Bun.file(target).text(), previous.mtimeMs).catch(() => {});
      if (merging) await merge(note);
      const made = await extract(zip, item.entry, target, previous);
      if (note && history) await history.record(note, await Bun.file(target).text(), source).catch(() => {});
      // Every folder created for it, from the first one down to the file's.
      if (made) for (let d = dirname(target); d.length >= made.length; d = dirname(d)) created.add(d);
      if (item.state === "new") result.added++;
      else result.replaced++;
    } catch (err) {
      result.skipped.push({ name: item.entry.name, reason: err instanceof ZipError ? err.message : "It could not be written." });
    }
  }
  // Histories of notes not in the archive (deleted there, or skipped): merged, the note here, if
  // any, kept as their latest version.
  for (const note of [...versionsOf.keys()]) {
    await merge(note);
    await keepHere(note, join(notesDir, ...note.split("/")) + NOTE_EXT);
  }

  // The bin's entries, whole, under a free name at their own time.
  if (bin && options.bin) {
    for (const item of plan.bin) {
      if (item.state === "same") continue;
      const id = await bin.create(item.source, item.time);
      try {
        for (const f of item.files) await extract(zip, f.entry, join(bin.root, id, ...f.path.split("/")), null);
        result.binEntries++;
      } catch (err) {
        await bin.remove(id);
        result.skipped.push({ name: `${BIN_DIR}/${item.id}`, reason: err instanceof ZipError ? err.message : "It could not be written." });
      }
    }
  }

  // Last, once nothing more is written in them: the archive's times on the folders it created.
  // Folders there before keep theirs (the import changed them).
  const root = await realpath(notesDir);
  for (const folder of plan.folders) {
    const dir = join(root, ...folder.path.split("/"));
    if (!created.has(dir)) continue;
    const time = new Date(folder.mtime);
    await utimes(dir, time, time).catch(() => {});
  }
  return result;
}

/** Deletes uploads left over from an import never finished (the page closed meanwhile). */
async function removeStale(dir: string): Promise<void> {
  const entries: Dirent[] = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  for (const e of entries) {
    const file = join(dir, e.name);
    const info = await stat(file).catch(() => null);
    if (info && now - info.mtimeMs > STALE_MS) await rm(file, { force: true, recursive: true });
  }
}

/** What the check of an upload answers. */
function summary(plan: ImportPlan) {
  const count = (state: ImportItem["state"]) => plan.items.filter((i) => i.state === state).length;
  const added = plan.history.filter((v) => v.state !== "same");
  const history: HistorySummary = { notes: new Set(added.map((v) => v.note)).size, versions: added.length, unchanged: plan.history.length - added.length };
  const newEntries = plan.bin.filter((b) => b.state === "new").length;
  const bin: BinSummary = { entries: newEntries, unchanged: plan.bin.length - newEntries, expired: plan.expired };
  return {
    new: count("new"),
    unchanged: count("same"),
    conflicts: plan.items.filter((i) => i.state === "conflict").map((i) => ({ id: i.id, area: i.area, path: i.path })),
    skipped: plan.skipped,
    root: plan.root,
    markling: plan.markling,
    history,
    bin,
  };
}

export function importRoutes(
  dataDir: string,
  index: NoteIndex,
  queue: WriteQueue,
  { history, bin, log = () => {} }: ImportStores & { log?: (message: string) => void } = {},
) {
  const dir = join(dataDir, IMPORT_DIR);
  const r = new Hono<AuthEnv>();

  async function run(zip: string, replace: Set<string>, options: ImportOptions, by: string) {
    const result = await queue.run(() => applyImport(dataDir, zip, replace, { history, bin }, options));
    await rm(zip, { force: true });
    const more = [
      result.versions && `${result.versions} versions added to histories`,
      result.binEntries && `${result.binEntries} bin entries added`,
      result.binned && `${result.binned} kept notes' imported text put in the bin`,
    ].filter(Boolean);
    log(
      `Import: ${result.added} added, ${result.replaced} replaced, ${result.kept} kept as they were, ${result.unchanged} unchanged, ${result.skipped.length} skipped${more.map((m) => `, ${m}`).join("")}, ${by}`,
    );
    if (result.added + result.replaced > 0) await index.rescan().catch(() => {});
    return result;
  }

  r.post("/import", async (c) => {
    if (!c.req.raw.body) return c.json({ error: "invalid_request" }, 400);
    if (Number(c.req.header("content-length") ?? 0) > MAX_IMPORT_BYTES) return c.json({ error: "too_large" }, 413);
    // Checking and importing a large archive takes a while with nothing sent meanwhile.
    c.env?.idleTimeout?.(0);
    await mkdir(dir, { recursive: true });
    await removeStale(dir);
    const id = randomBytes(12).toString("hex");
    const zip = join(dir, `${id}.zip`);
    try {
      await Bun.write(zip, new Response(c.req.raw.body));
      if ((await stat(zip)).size > MAX_IMPORT_BYTES) throw new RangeError();
    } catch (err) {
      await rm(zip, { force: true });
      return err instanceof RangeError ? c.json({ error: "too_large" }, 413) : c.json({ error: "upload_failed" }, 400);
    }

    let plan: ImportPlan;
    try {
      plan = await planImport(dataDir, await readZipEntries(zip));
    } catch (err) {
      await rm(zip, { force: true });
      if (err instanceof ZipError) return c.json({ error: "not_zip", message: err.message }, 400);
      throw err;
    }
    // Enough room for what would be written, with a margin; not checked where statfs fails.
    const needed = [
      ...plan.items.filter((i) => i.state !== "same").map((i) => i.entry),
      ...plan.history.filter((v) => v.state !== "same").map((v) => v.entry),
      ...plan.bin.filter((b) => b.state === "new").flatMap((b) => b.files.map((f) => f.entry)),
    ].reduce((sum, e) => sum + e.size, 0);
    const fs = await statfs(join(dataDir, NOTES_DIR)).catch(() => null);
    if (fs && needed + 64 * 1024 * 1024 > fs.bavail * fs.bsize) {
      await rm(zip, { force: true });
      return c.json({ error: "no_space", needed }, 507);
    }

    // Asked first when there are conflicts, or history or bin entries to add (ticked by default).
    const checked = summary(plan);
    if (checked.conflicts.length === 0 && checked.history.versions === 0 && checked.bin.entries === 0) {
      return c.json({ ...checked, result: await run(zip, new Set(), {}, requester(c)) });
    }
    return c.json({ ...checked, id });
  });

  r.post("/import/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as { replace?: unknown; history?: unknown; bin?: unknown } | null;
    const replace = body?.replace;
    const flag = (v: unknown) => v === undefined || typeof v === "boolean";
    if (!ID.test(id) || !Array.isArray(replace) || !replace.every((p) => typeof p === "string") || !flag(body?.history) || !flag(body?.bin)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    // Both ticked unless unticked.
    const options: ImportOptions = { history: body?.history !== false, bin: body?.bin !== false };
    const zip = join(dir, `${id}.zip`);
    if (!(await stat(zip).catch(() => null))) return c.json({ error: "not_found" }, 404);
    c.env?.idleTimeout?.(0);
    try {
      return c.json({ result: await run(zip, new Set(replace as string[]), options, requester(c)) });
    } catch (err) {
      await rm(zip, { force: true });
      if (err instanceof ZipError) return c.json({ error: "not_zip", message: err.message }, 400);
      throw err;
    }
  });

  r.delete("/import/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ error: "invalid_request" }, 400);
    await rm(join(dir, `${id}.zip`), { force: true });
    return c.json({ ok: true });
  });

  return r;
}

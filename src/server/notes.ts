import { Hono } from "hono";
import type { Dirent } from "node:fs";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import type { AuthEnv } from "./auth/routes";
import type { NoteIndex } from "./search-index";
import { NOTES_DIR } from "./storage";

/** A note in the listing. `path` is relative to the notes folder, with `/` and without `.md`. */
export interface NoteEntry {
  path: string;
  modified: number;
}

export const NOTE_EXT = ".md";

/** Largest note accepted on save. Notes are text; anything bigger is a mistake. */
export const MAX_NOTE_BYTES = 5 * 1024 * 1024;

/** A note's version: a hash of its bytes. Saves send the version they started from. */
export function noteVersion(content: string): string {
  return new Bun.CryptoHasher("sha256").update(content).digest("hex").slice(0, 32);
}

/** Whether every segment of a client path is acceptable (see resolveNotePath). */
function validSegments(relative: string): string[] | null {
  if (!relative || relative.length > 4096 || /[\\\0]/.test(relative)) return null;
  const segments = relative.split("/");
  return segments.some((s) => s === "" || s.startsWith(".")) ? null : segments;
}

/**
 * Checks a path sent by the client and returns its absolute location inside the notes folder,
 * or null. Refuses anything that could leave the folder or reach a hidden file: absolute paths,
 * empty, `.` or `..` segments, names starting with a dot, backslashes and NUL. Symbolic links
 * are followed only when they stay inside the notes folder.
 */
export async function resolveNotePath(notesDir: string, relative: string): Promise<string | null> {
  const segments = validSegments(relative);
  if (!segments) return null;
  try {
    const root = await realpath(notesDir);
    const real = await realpath(join(root, ...segments));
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
  const segments = validSegments(relative);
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
 * Replaces a file's content atomically: written to a hidden temporary file next to it, then
 * renamed over it, so a crash never leaves a half-written note. Keeps the file's permissions.
 */
async function writeAtomically(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.markling-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, content);
    const mode = (await stat(file).catch(() => null))?.mode;
    if (mode !== undefined) await chmod(tmp, mode & 0o7777);
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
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
 * Every file under the notes folder, skipping dot files and folders and symbolic links: the one
 * walk used by the listing and by the index, so both see the same notes. Notes are the `.md`
 * files (`path` without `.md`); every other file is an attachment (Requirements: 2).
 */
export async function walkNotesFolder(notesDir: string): Promise<NotesFolder> {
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
        if (entry.name.startsWith(".")) return;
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

/** Every note file under the notes folder (see walkNotesFolder), sorted by path. */
export async function walkNotes(notesDir: string): Promise<NoteFile[]> {
  return (await walkNotesFolder(notesDir)).notes;
}

/** Every note under the notes folder (see walkNotes), sorted by path. */
export async function listNotes(notesDir: string): Promise<NoteEntry[]> {
  return (await walkNotes(notesDir)).map((n) => ({ path: n.path, modified: n.mtime }));
}

/**
 * Sent with every attachment: the browser must not guess another type, and a file opened on
 * its own (an HTML page or an SVG among the attachments) cannot run scripts or load anything.
 */
const FILE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'",
  "Cache-Control": "private, no-cache",
};

/**
 * Notes and attachments. Mounted under /api, behind the session check. A saved note is indexed
 * at once, so searching right after saving finds it.
 */
export function notesRoutes(dataDir: string, index: NoteIndex) {
  const notesDir = join(dataDir, NOTES_DIR);
  const r = new Hono<AuthEnv>();

  r.get("/notes", async (c) => c.json({ notes: await listNotes(notesDir) }));

  /** One note, by path without `.md`: `GET /api/note?path=projects/Garden plan`. */
  r.get("/note", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await resolveNotePath(notesDir, path + NOTE_EXT);
    if (!file) return c.json({ error: "not_found" }, 404);
    const content = await Bun.file(file).text();
    return c.json({ path, content, version: noteVersion(content) }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * Saves a note: `PUT /api/note?path=…` with `{content, base}`. `base` is the version the
   * client started from, or null to create a new note. When the file has changed since (or
   * exists already, for a new note), nothing is written and 409 returns the current version,
   * so a save never overwrites changes made elsewhere (Requirements: 6).
   */
  let writing = Promise.resolve();
  r.put("/note", async (c) => {
    const path = c.req.query("path") ?? "";
    const body = (await c.req.json().catch(() => null)) as { content?: unknown; base?: unknown } | null;
    if (!body || typeof body.content !== "string" || !(typeof body.base === "string" || body.base === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { content, base } = body as { content: string; base: string | null };
    if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return c.json({ error: "too_large" }, 413);
    const file = await resolveWritablePath(notesDir, path + NOTE_EXT);
    if (!file) return c.json({ error: "invalid_path" }, 400);

    // One save at a time, so two saves cannot both pass the version check.
    const result = writing.then(async () => {
      const current = await Bun.file(file).text().catch(() => null);
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) {
        return c.json({ error: "conflict", version: currentVersion, content: current }, 409);
      }
      await writeAtomically(file, content);
      await index.update(path, content).catch(() => {}); // The next re-scan catches up.
      return c.json({ path, version: noteVersion(content) });
    });
    writing = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /** Any file in the notes folder, such as an image: `GET /api/file?path=projects/attachments/photo.jpg`. */
  r.get("/file", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await resolveNotePath(notesDir, path);
    if (!file) return c.json({ error: "not_found" }, 404);
    const f = Bun.file(file);
    const name = path.slice(path.lastIndexOf("/") + 1);
    return new Response(f, {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": f.type,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Last-Modified": new Date(f.lastModified).toUTCString(),
      },
    });
  });

  return r;
}

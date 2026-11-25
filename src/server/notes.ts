import { Hono } from "hono";
import type { Dirent } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import type { AuthEnv } from "./auth/routes";
import { NOTES_DIR } from "./storage";

/** A note in the listing. `path` is relative to the notes folder, with `/` and without `.md`. */
export interface NoteEntry {
  path: string;
  modified: number;
}

const NOTE_EXT = ".md";

/**
 * Checks a path sent by the client and returns its absolute location inside the notes folder,
 * or null. Refuses anything that could leave the folder or reach a hidden file: absolute paths,
 * empty, `.` or `..` segments, names starting with a dot, backslashes and NUL. Symbolic links
 * are followed only when they stay inside the notes folder.
 */
export async function resolveNotePath(notesDir: string, relative: string): Promise<string | null> {
  if (!relative || relative.length > 4096 || /[\\\0]/.test(relative)) return null;
  const segments = relative.split("/");
  if (segments.some((s) => s === "" || s.startsWith("."))) return null;
  try {
    const root = await realpath(notesDir);
    const real = await realpath(join(root, ...segments));
    if (!real.startsWith(root + sep)) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Every note under the notes folder, skipping dot files and folders and symbolic links. */
export async function listNotes(notesDir: string): Promise<NoteEntry[]> {
  const notes: NoteEntry[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else if (entry.isFile() && entry.name.endsWith(NOTE_EXT) && entry.name.length > NOTE_EXT.length) {
        const info = await stat(full).catch(() => null);
        if (info) notes.push({ path: prefix + entry.name.slice(0, -NOTE_EXT.length), modified: info.mtimeMs });
      }
    }
  }
  await walk(notesDir, "");
  return notes.sort((a, b) => a.path.localeCompare(b.path));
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

/** Notes and attachments, read only for now. Mounted under /api, behind the session check. */
export function notesRoutes(dataDir: string) {
  const notesDir = join(dataDir, NOTES_DIR);
  const r = new Hono<AuthEnv>();

  r.get("/notes", async (c) => c.json({ notes: await listNotes(notesDir) }));

  /** One note, by path without `.md`: `GET /api/note?path=projects/Garden plan`. */
  r.get("/note", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await resolveNotePath(notesDir, path + NOTE_EXT);
    if (!file) return c.json({ error: "not_found" }, 404);
    const f = Bun.file(file);
    return c.json({ path, content: await f.text(), modified: f.lastModified }, 200, { "Cache-Control": "no-store" });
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

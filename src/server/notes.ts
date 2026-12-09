import { Hono } from "hono";
import { constants as fsConstants, type Dirent } from "node:fs";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, readdir, realpath, rename, rm, rmdir, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { createParser, extractNote } from "../shared/markdown-parse";
import type { AuthEnv } from "./auth/routes";
import { rewriteFileLinks, rewriteLinks, validNotePath } from "./rename";
import type { NoteIndex } from "./search-index";
import { WriteQueue } from "./write-queue";
import { NOTES_DIR } from "./storage";
import { matchFolders, matchPath } from "./folders";
import { HOME_PATH } from "../shared/home";
import { attachmentsFolderOf, isAttachmentsFolder, noteFolder } from "../shared/links";
import { attachmentName, attachmentsDirName, isNoteName, MAX_ATTACHMENT_BYTES, numberedName, validAttachmentPath } from "./attachments";
import {
  BLANK_TEMPLATE,
  builtInTemplate,
  fillTemplate,
  fixedNameLike,
  listTemplateItems,
  listTemplates,
  MAX_TEMPLATE_BYTES,
  readDefaultTemplate,
  readJournalTemplate,
  readTemplate,
  templateFile,
  TEMPLATES_DIR,
  validName,
  writableTemplateFile,
} from "./templates";
import { ignoreTest, readIgnoreTest, readSettings, type IgnoreTest } from "./settings";
import { entryDate } from "../shared/journal";
import { localDate } from "../shared/values";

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
 * Replaces a file's content atomically: written to a hidden temporary file next to it, then
 * renamed over it, so a crash never leaves a half-written note. Keeps the file's permissions.
 */
export async function writeAtomically(file: string, content: string): Promise<void> {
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
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await rm(source);
}

/**
 * Removes the folders a deletion left empty: `file`'s folder, then its parents, up to the notes
 * folder, which always stays. Stops at the first folder that is not empty, hidden files included
 * (a `.git` or `.DS_Store` keeps its folder: Markling ignores those files, but never deletes
 * them). For notes now, and for attachments when the attachment manager deletes them; also after a note is moved.
 */
export async function removeEmptyFolders(notesDir: string, file: string): Promise<void> {
  const root = await realpath(notesDir);
  let dir = dirname(file);
  while (dir.startsWith(root + sep)) {
    try {
      await rmdir(dir); // Refuses a folder that is not empty.
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

/** A list of paths sent by the client: missing is none, anything but strings is refused (null). */
function stringList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000 || !value.every((v) => typeof v === "string")) return null;
  return [...new Set(value as string[])];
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
export function notesRoutes(dataDir: string, index: NoteIndex, queue = new WriteQueue()) {
  const notesDir = join(dataDir, NOTES_DIR);
  const r = new Hono<AuthEnv>();

  /**
   * `GET /api/notes`: every note, with when it changed, and the path of every other file
   * (attachments), which view mode needs to resolve embeds (`![[file]]`).
   */
  r.get("/notes", async (c) => {
    const { notes, files } = await walkNotesFolder(notesDir, await readIgnoreTest(dataDir));
    const entries: NoteEntry[] = notes.map((n) => ({ path: n.path, modified: n.mtime }));
    return c.json({ notes: entries, files: files.map((f) => f.path) });
  });

  /**
   * `GET /api/templates`: the templates' names, for the New note dialog, and `items`, for the
   * Templates page: Default and Journal first, with or without their file (templates.ts).
   */
  r.get("/templates", async (c) =>
    c.json({ templates: await listTemplates(dataDir), items: await listTemplateItems(dataDir) }, 200, { "Cache-Control": "no-store" }),
  );

  /**
   * Whether `name` can be a new template's name, or why not: refused outright (`invalid_name`),
   * Default or Journal in another case (`reserved`), or the name of another template, ignoring
   * case (`taken`). `except` is the template being renamed: its own name in another case is fine.
   */
  async function newTemplateName(name: string, except?: string): Promise<"invalid_name" | "reserved" | "taken" | null> {
    if (!validName(name)) return "invalid_name";
    const fixed = fixedNameLike(name);
    if (fixed && fixed !== name) return "reserved";
    const lower = name.toLowerCase();
    const names = await listTemplates(dataDir);
    if (names.some((n) => n.toLowerCase() === lower && n !== except)) return "taken";
    // Anything else under that name (a folder, a file with an odd name): not a template's place.
    if (name !== except && (await stat(join(dataDir, TEMPLATES_DIR, name + ".md")).catch(() => null))) return "taken";
    return null;
  }

  /**
   * `GET /api/template/source?name=…`: a template as written, its placeholders not filled, for the
   * Templates page: `{content, version, builtIn}`. `version` is null when there is no file (Default
   * or Journal, then their built-in text); `builtIn` is the text Reset puts back (null for others).
   */
  r.get("/template/source", async (c) => {
    const name = c.req.query("name") ?? "";
    const builtIn = builtInTemplate(name);
    const text = await readTemplate(dataDir, name);
    if (text === null && builtIn === null) return c.json({ error: "not_found" }, 404);
    return c.json({ content: text ?? builtIn, version: text === null ? null : noteVersion(text), builtIn }, 200, {
      "Cache-Control": "no-store",
    });
  });

  /**
   * Saves a template: `PUT /api/template/source?name=…` with `{content, base}`, as a note is saved
   * (`PUT /api/note`). `base` null creates it, refused when the name is taken (in any case). A
   * file changed since `base` is never overwritten: 409 with the current version and content.
   * Default and Journal without their file are created by a save with no base.
   */
  let templateWriting = Promise.resolve();
  r.put("/template/source", async (c) => {
    const name = c.req.query("name") ?? "";
    const body = (await c.req.json().catch(() => null)) as { content?: unknown; base?: unknown } | null;
    if (!body || typeof body.content !== "string" || !(typeof body.base === "string" || body.base === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { content, base } = body as { content: string; base: string | null };
    if (Buffer.byteLength(content) > MAX_TEMPLATE_BYTES) return c.json({ error: "too_large" }, 413);
    if (!validName(name)) return c.json({ error: "invalid_name" }, 400);
    const result = templateWriting.then(async () => {
      const existing = await templateFile(dataDir, name);
      if (!existing) {
        const refused = await newTemplateName(name);
        if (refused) return c.json({ error: refused }, refused === "taken" ? 409 : 400);
      }
      const current = existing ? await Bun.file(existing).text().catch(() => null) : null;
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) return c.json({ error: "conflict", version: currentVersion, content: current }, 409);
      const file = existing ?? (await writableTemplateFile(dataDir, name));
      if (!file) return c.json({ error: "invalid_name" }, 400);
      await writeAtomically(file, content);
      return c.json({ name, version: noteVersion(content) });
    });
    templateWriting = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * `POST /api/template/rename` with `{from, to}`. Default and Journal are never renamed (403),
   * and no template takes their names, or another template's, in any case. A change of case only
   * is a rename too. A symbolic link is renamed itself, not the file it points to.
   */
  r.post("/template/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { from?: unknown; to?: unknown } | null;
    if (!body || typeof body.from !== "string" || typeof body.to !== "string") return c.json({ error: "invalid_request" }, 400);
    const { from, to } = body as { from: string; to: string };
    if (fixedNameLike(from) === from) return c.json({ error: "fixed" }, 403);
    const result = templateWriting.then(async () => {
      if (!(await templateFile(dataDir, from))) return c.json({ error: "not_found" }, 404);
      if (to === from) return c.json({ name: to });
      const refused = await newTemplateName(to, from);
      if (refused) return c.json({ error: refused }, refused === "taken" ? 409 : 400);
      const dir = await realpath(join(dataDir, TEMPLATES_DIR));
      await moveFile(join(dir, from + ".md"), join(dir, to + ".md"));
      return c.json({ name: to });
    });
    templateWriting = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * `DELETE /api/template?name=…` with `{base}`, the version deleted: refused (409) when the file
   * changed since. Default and Journal are never deleted (403): their Reset puts the built-in text
   * back instead. Notes made from a template keep what it gave them.
   */
  r.delete("/template", async (c) => {
    const name = c.req.query("name") ?? "";
    const body = (await c.req.json().catch(() => null)) as { base?: unknown } | null;
    if (!body || typeof body.base !== "string") return c.json({ error: "invalid_request" }, 400);
    const base = body.base;
    if (fixedNameLike(name) === name) return c.json({ error: "fixed" }, 403);
    const result = templateWriting.then(async () => {
      if (!(await templateFile(dataDir, name))) return c.json({ error: "not_found" }, 404);
      const content = await Bun.file(join(dataDir, TEMPLATES_DIR, name + ".md")).text();
      if (noteVersion(content) !== base) return c.json({ error: "conflict", version: noteVersion(content), content }, 409);
      // The link itself, when it is one: never the file it points to.
      await rm(join(await realpath(join(dataDir, TEMPLATES_DIR)), name + ".md"));
      return c.json({ name });
    });
    templateWriting = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * `GET /api/template?name=…&title=…`: the text a new note starts with, from that template, its
   * placeholders filled. Without `name`, the default template (`Default.md`, or the built-in
   * blank one); with `blank=1`, the built-in blank one. With `path=…` instead of `name`, the
   * template for a note opened at that path: for a journal entry, the journal template
   * (`Journal.md`) with the entry's date; the default one otherwise. Nothing is written: the note
   * is created by saving it (`PUT /api/note` with no base, which refuses a note that exists).
   */
  r.get("/template", async (c) => {
    const name = c.req.query("name") ?? "";
    const path = c.req.query("path");
    const title = (c.req.query("title") ?? "").slice(0, 1000);
    const journalFolder = !name && path ? (await readSettings(dataDir)).journalFolder : null;
    const day = journalFolder && path ? entryDate(path, journalFolder) : null;
    const template = c.req.query("blank")
      ? BLANK_TEMPLATE
      : name
        ? await readTemplate(dataDir, name)
        : day
          ? await readJournalTemplate(dataDir)
          : await readDefaultTemplate(dataDir);
    if (template === null) return c.json({ error: "not_found" }, 404);
    return c.json({ content: fillTemplate(template, { title, now: new Date(), day: day ?? undefined }) }, 200, {
      "Cache-Control": "no-store",
    });
  });

  /**
   * `GET /api/journal`: the journal folder (null when the journal is off) and today's date (the
   * server's, as `today` in searches), for Today, the journal calendar and an entry's previous
   * and next links (Requirements: 25–26). Today's entry is at `folder/today`, whether it exists or not.
   * Also `maps`, the address locations open in (config.yaml), which the app asks for at every
   * page with this: a setting the client needs, without a route of its own.
   */
  r.get("/journal", async (c) => {
    const { journalFolder, mapsUrl } = await readSettings(dataDir);
    return c.json({ folder: journalFolder, today: localDate(new Date()), maps: mapsUrl }, 200, { "Cache-Control": "no-store" });
  });

  /** One note, by path without `.md`: `GET /api/note?path=Projects/Garden plan`. */
  r.get("/note", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await resolveNotePath(notesDir, path + NOTE_EXT);
    if (!file) return c.json({ error: "not_found" }, 404);
    const [content, info] = await Promise.all([Bun.file(file).text(), stat(file)]);
    // `modified`: when the file last changed, in ms (shown under the note).
    return c.json({ path, content, version: noteVersion(content), modified: info.mtimeMs }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * A note's version alone: `GET /api/note/version?path=…` answers `{version}`, or 404 when there
   * is no such note. An open note asks for it from time to time, to notice a change made
   * elsewhere without fetching the content (Requirements: 6).
   */
  r.get("/note/version", async (c) => {
    const file = await resolveNotePath(notesDir, (c.req.query("path") ?? "") + NOTE_EXT);
    if (!file) return c.json({ error: "not_found" }, 404);
    return c.json({ version: noteVersion(await Bun.file(file).text()) }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * Saves a note: `PUT /api/note?path=…` with `{content, base}`. `base` is the version the
   * client started from, or null to create a new note. When the file has changed since (or
   * exists already, for a new note), nothing is written and 409 returns the current version,
   * so a save never overwrites changes made elsewhere (Requirements: 6). Creating a note,
   * `modified` (milliseconds since 1970) may give it a modification time: a note made from a
   * file dropped in the app keeps the file's (Requirements: 29). Ignored when saving over one.
   */
  r.put("/note", async (c) => {
    // The note or folders already there, whatever the case they were typed in; answered with it.
    // A new note named as one there in another case finds that one, so it is refused as taken.
    const path = await matchNote(notesDir, c.req.query("path") ?? "");
    const body = (await c.req.json().catch(() => null)) as { content?: unknown; base?: unknown; modified?: unknown } | null;
    if (!body || typeof body.content !== "string" || !(typeof body.base === "string" || body.base === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { content, base } = body as { content: string; base: string | null };
    // A time a file system takes, from 1970 to a day ahead (a clock a little off); new notes only.
    const givenTime =
      base === null && typeof body.modified === "number" && body.modified > 0 && body.modified < Date.now() + 86_400_000
        ? new Date(body.modified)
        : null;
    if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return c.json({ error: "too_large" }, 413);
    const file = await resolveWritablePath(notesDir, path + NOTE_EXT);
    if (!file) return c.json({ error: "invalid_path" }, 400);

    // One save at a time, so two saves cannot both pass the version check.
    const result = queue.tail.then(async () => {
      const current = await Bun.file(file).text().catch(() => null);
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) {
        return c.json({ error: "conflict", version: currentVersion, content: current, path }, 409);
      }
      await writeAtomically(file, content);
      if (givenTime) await utimes(file, givenTime, givenTime).catch(() => {});
      await index.update(path, content).catch(() => {}); // The next re-scan catches up.
      const modified = (await stat(file).catch(() => null))?.mtimeMs ?? Date.now();
      return c.json({ path, version: noteVersion(content), modified });
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * Renames or moves a note (Requirements: 15): `POST /api/note/rename` with `{path, to, base}`.
   * `base` is the version the client has; when the note changed since, nothing happens and 409
   * returns the current version, as for a save. The links to it in other notes, and its own
   * relative links when its folder changes, are rewritten (rename.ts). In the same queue as
   * saves, so nothing is written meanwhile. Home cannot be renamed or moved (403). Answers the new path and version, and the notes
   * whose links were updated.
   */
  const md = createParser();

  /**
   * Moves the attachment at `path` to `to` (paths in the notes folder, with their extensions) and
   * rewrites the links to it in every note (rename.ts, rewriteFileLinks), removing the folder it
   * leaves when left empty. Called inside the write queue. The notes whose links changed, sorted,
   * or why nothing was done.
   */
  async function moveAttachment(
    path: string,
    to: string,
  ): Promise<{ updated: string[] } | { error: string; status: 400 | 404 | 409 }> {
    const source = isNoteName(path) ? null : await resolveNotePath(notesDir, path);
    if (!source) return { error: "not_found", status: 404 };
    if (to === path) return { updated: [] };
    const target = await resolveWritablePath(notesDir, to);
    if (!target) return { error: "invalid_name", status: 400 };
    const sameFile = (await realpath(target).catch(() => null)) === source;
    if (!sameFile && (await stat(target).catch(() => null))) return { error: "exists", status: 409 };

    await index.rescan();
    const filesBefore = index.allFiles().includes(path) ? index.allFiles() : [...index.allFiles(), path];
    const filesAfter = [...filesBefore.filter((f) => f !== path), to];
    const writes = new Map<string, string>();
    for (const p of new Set([...index.fileUsers(path), ...index.embedCandidates(to)])) {
      const file = await resolveNotePath(notesDir, p + NOTE_EXT);
      if (!file) continue;
      const text = await Bun.file(file).text();
      const lines = new Set(extractNote(md, text, p).links.map((l) => l.line));
      const next = rewriteFileLinks(text, p, lines, path, to, filesBefore, filesAfter);
      if (next !== null) writes.set(p, next);
    }

    await moveFile(source, target);
    if (!sameFile) await removeEmptyFolders(notesDir, source);
    const updated: string[] = [];
    for (const [p, text] of writes) {
      const file = await resolveNotePath(notesDir, p + NOTE_EXT);
      if (!file) continue;
      await writeAtomically(file, text);
      updated.push(p);
    }
    await index.rescan();
    return { updated: updated.sort((a, b) => a.localeCompare(b)) };
  }

  /**
   * Moves the attachments in `files` that the note now at `note` uses (the others are skipped)
   * to the `Attachments` folder of its new folder (moveTarget), each with the links to it in
   * every note rewritten, those of other notes too. A name taken there gets a number, as when
   * attaching. Called inside the write queue, after the note moved. What moved, and the other
   * notes whose links changed.
   */
  async function moveAttachmentsAlong(
    files: string[],
    note: string,
    oldFolder: string,
  ): Promise<{ moved: { from: string; to: string }[]; updated: string[] }> {
    const moved: { from: string; to: string }[] = [];
    const updated = new Set<string>();
    for (const file of files) {
      if (!index.fileUsers(file).includes(note)) continue; // Not this note's: never moved here.
      const wanted = await matchFolders(notesDir, moveTarget(file, oldFolder, noteFolder(note), await attachmentsDirName(notesDir, noteFolder(note))));
      const slash = wanted.lastIndexOf("/");
      let result: Awaited<ReturnType<typeof moveAttachment>> | null = null;
      let to = wanted;
      for (let n = 1; n < 1000; n++) {
        to = wanted.slice(0, slash + 1) + numberedName(wanted.slice(slash + 1), n);
        if (to === file) break;
        result = await moveAttachment(file, to);
        if (!("error" in result) || result.error !== "exists") break;
      }
      if (to === file || !result || "error" in result) continue;
      moved.push({ from: file, to });
      for (const p of result.updated) if (p !== note) updated.add(p);
    }
    return { moved, updated: [...updated].sort((a, b) => a.localeCompare(b)) };
  }

  r.post("/note/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown; to?: unknown; base?: unknown; attachments?: unknown } | null;
    if (!body || typeof body.path !== "string" || typeof body.to !== "string" || typeof body.base !== "string") {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { base } = body as { path: string; to: string; base: string };
    const path = await matchNote(notesDir, body.path);
    // Another note there in another case is taken; the note itself in another case is a change
    // of case: then only the folders are matched, and the name keeps the case typed.
    let to = await matchNote(notesDir, body.to);
    if (to === path) to = await matchFolders(notesDir, body.to);
    const along = stringList(body.attachments);
    if (!along) return c.json({ error: "invalid_request" }, 400);
    // Home is shown at `/` and stays where it is (shared/home.ts).
    if (path === HOME_PATH) return c.json({ error: "home" }, 403);
    if (!validNotePath(to)) return c.json({ error: "invalid_name" }, 400);

    const result = queue.tail.then(async () => {
      const source = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!source) return c.json({ error: "not_found" }, 404);
      const content = await Bun.file(source).text();
      if (noteVersion(content) !== base) {
        return c.json({ error: "conflict", version: noteVersion(content), content }, 409);
      }
      if (to === path) return c.json({ path, version: base, updated: [], moved: [] });
      const target = await resolveWritablePath(notesDir, to + NOTE_EXT);
      if (!target) return c.json({ error: "invalid_name" }, 400);
      // Another note there; but a change of case only, on a file system that ignores case, finds
      // the note itself.
      const sameFile = (await realpath(target).catch(() => null)) === source;
      if (!sameFile && (await stat(target).catch(() => null))) return c.json({ error: "exists", path: to }, 409);

      // Every note whose links may change, read as they are now (the index is brought up to
      // date first, so a note just changed elsewhere is not missed).
      await index.rescan();
      const before = index.allPaths().includes(path) ? index.allPaths() : [...index.allPaths(), path];
      const after = [...before.filter((p) => p !== path), to];
      const renamed = { from: path, to };
      const writes = new Map<string, string>();
      for (const p of new Set([path, ...index.linkCandidates(path, to)])) {
        const file = p === path ? source : await resolveNotePath(notesDir, p + NOTE_EXT);
        if (!file) continue;
        const text = p === path ? content : await Bun.file(file).text();
        // The lines the parser finds links on (rewriteLinks also reads the two after each).
        const lines = new Set(extractNote(md, text, p).links.map((l) => l.line));
        const next = rewriteLinks(text, p, lines, renamed, before, after, index.allFiles());
        if (next !== null) writes.set(p, next);
      }

      await moveFile(source, target);
      if (!sameFile) await removeEmptyFolders(notesDir, source); // The folder it leaves, if left empty.
      const rewritten = writes.get(path);
      if (rewritten !== undefined) await writeAtomically(target, rewritten);
      const updated = new Set<string>();
      for (const [p, text] of writes) {
        if (p === path) continue;
        const file = await resolveNotePath(notesDir, p + NOTE_EXT);
        if (!file) continue;
        await writeAtomically(file, text);
        updated.add(p);
      }
      await index.rescan();
      // Its attachments, when asked and its folder changed; its links to them change too.
      const carried =
        along.length && noteFolder(path) !== noteFolder(to) ? await moveAttachmentsAlong(along, to, noteFolder(path)) : { moved: [], updated: [] };
      for (const p of carried.updated) updated.add(p);
      const final = carried.moved.length ? await Bun.file(target).text() : (rewritten ?? content);
      return c.json({
        path: to,
        version: noteVersion(final),
        updated: [...updated].sort((a, b) => a.localeCompare(b)),
        moved: carried.moved,
      });
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * Deletes a note: `DELETE /api/note?path=…` with `{base}`, the version the client has. When the
   * note changed since, nothing is deleted and 409 returns the current version, as for a save, so
   * changes made elsewhere are never lost unseen. The note's file goes, and the folders that
   * leaves empty; the links to it in other notes stay (shown as missing from then on). Its
   * attachments stay too, except those listed in `attachments` (paths in the notes folder) that
   * it uses and that no other note uses once it is gone: checked here, in the queue, so a file
   * another note started using meanwhile is kept (`kept`). Answers what was deleted.
   * Home cannot be deleted (403). In the same queue as saves and renames.
   */
  r.delete("/note", async (c) => {
    const path = c.req.query("path") ?? "";
    const body = (await c.req.json().catch(() => null)) as { base?: unknown; attachments?: unknown } | null;
    if (!body || typeof body.base !== "string") return c.json({ error: "invalid_request" }, 400);
    const base = body.base;
    const asked = stringList(body.attachments);
    if (!asked) return c.json({ error: "invalid_request" }, 400);
    if (path === HOME_PATH) return c.json({ error: "home" }, 403);

    const result = queue.tail.then(async () => {
      const file = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!file) return c.json({ error: "not_found" }, 404);
      const content = await Bun.file(file).text();
      if (noteVersion(content) !== base) {
        return c.json({ error: "conflict", version: noteVersion(content), content }, 409);
      }
      // Only files this note uses, as the index has them now.
      if (asked.length) await index.rescan();
      const own = asked.filter((f) => !isNoteName(f) && index.fileUsers(f).includes(path));
      await rm(file);
      await removeEmptyFolders(notesDir, file);
      await index.rescan().catch(() => {}); // The next re-scan catches up.
      const deleted: string[] = [];
      const kept: string[] = [];
      for (const f of own) {
        const target = index.fileUsers(f).length ? null : await resolveNotePath(notesDir, f);
        if (!target) {
          kept.push(f);
          continue;
        }
        await rm(target);
        await removeEmptyFolders(notesDir, target);
        deleted.push(f);
      }
      if (deleted.length) await index.rescan().catch(() => {});
      return c.json({ path, deleted, kept });
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * Attaches a file to a note (Requirements: 29): `POST /api/attachment?note=…&name=…` with the
   * file's bytes as the body. It is saved in the `Attachments` folder next to the note (created
   * if needed), under its name made safe (attachments.ts), with a number added when the name is
   * taken: nothing is ever overwritten. The note need not exist yet (a new note being written).
   * The bytes go to a hidden temporary file first, outside the queue; only choosing the name and
   * moving the file there is in the queue, so two uploads of `image.jpg` get two names. Answers
   * 201 with the file's path in the notes folder and its final name.
   */
  r.post("/attachment", async (c) => {
    const note = await matchFolders(notesDir, c.req.query("note") ?? "");
    const name = attachmentName(c.req.query("name") ?? "");
    if (!validNotePath(note)) return c.json({ error: "invalid_path" }, 400);
    if (!name) return c.json({ error: "invalid_name" }, 400);
    if (isNoteName(name)) return c.json({ error: "note_file" }, 400);
    if (!c.req.raw.body) return c.json({ error: "invalid_request" }, 400);
    // Refused at once when the size is announced; checked again once written (chunked uploads).
    if (Number(c.req.header("content-length") ?? 0) > MAX_ATTACHMENT_BYTES) return c.json({ error: "too_large" }, 413);
    const folder = noteFolder(note);
    const dir = attachmentsFolderOf(folder, await attachmentsDirName(notesDir, folder));
    const first = await resolveWritablePath(notesDir, `${dir}/${name}`);
    if (!first) return c.json({ error: "invalid_path" }, 400);

    // In the Attachments folder itself, so the move is a rename on the same file system even
    // when that folder is on another mount (a `Shared` folder mounted into several containers:
    // a rename across mounts fails with EXDEV). Hidden: the index and the listing skip it. The
    // folders created for it are removed again when the upload fails.
    const attachDir = dirname(first);
    let created: string | undefined;
    const tmp = join(attachDir, `.markling-${randomBytes(6).toString("hex")}.tmp`);
    const discard = async () => {
      await rm(tmp, { force: true });
      if (!created) return;
      for (let d = attachDir; d.startsWith(created); d = dirname(d)) {
        if (!(await rmdir(d).then(() => true, () => false))) break; // Not empty: in use.
        if (d === created) break;
      }
    };
    try {
      created = await mkdir(attachDir, { recursive: true });
      await Bun.write(tmp, new Response(c.req.raw.body));
      if ((await stat(tmp)).size > MAX_ATTACHMENT_BYTES) {
        await discard();
        return c.json({ error: "too_large" }, 413);
      }
    } catch {
      await discard();
      return c.json({ error: "upload_failed" }, 400);
    }

    const result = queue.tail.then(async () => {
      try {
        for (let n = 1; n < 10_000; n++) {
          const candidate = numberedName(name, n);
          const target = await resolveWritablePath(notesDir, `${dir}/${candidate}`);
          if (!target) return c.json({ error: "invalid_path" }, 400);
          if (await stat(target).catch(() => null)) continue;
          await moveFile(tmp, target);
          await index.rescan().catch(() => {}); // The next re-scan catches up.
          return c.json({ path: `${dir}/${candidate}`, name: candidate }, 201);
        }
        return c.json({ error: "exists" }, 409);
      } finally {
        await rm(tmp, { force: true });
      }
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * The attachment manager's list (Requirements: 30): `GET /api/attachments`, every file in the
   * notes folder that is not a note, with its size and the notes using it, and (`missing`) the
   * files notes link to that are not there, with those notes. The index is brought
   * up to date first, so a file just added or removed by another tool is listed as it is.
   * With `?note=…` (a note's path), only the files that note uses, and no missing ones: what the
   * Delete and Rename dialogs offer to delete or move with it (`usedIn` tells which only it uses).
   */
  r.get("/attachments", async (c) => {
    await index.rescan().catch(() => {});
    const note = c.req.query("note");
    if (note !== undefined) {
      const files = index.attachments().filter((f) => f.usedIn.some((u) => u.path === note));
      return c.json({ files }, 200, { "Cache-Control": "no-store" });
    }
    return c.json({ files: index.attachments(), missing: index.missingFiles() }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * Renames or moves an attachment: `POST /api/attachment/rename` with `{path, to}`, paths in
   * the notes folder with their extensions. Refused when `to` is taken (409 `exists`; nothing is
   * overwritten), is not a safe name or is a note's (400). The links to it in every note are
   * rewritten (rename.ts, rewriteFileLinks), and the folder it leaves is removed when left empty.
   * In the same queue as saves, so no note is written meanwhile. Answers the new path and the
   * notes whose links were updated.
   */
  r.post("/attachment/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown; to?: unknown } | null;
    if (!body || typeof body.path !== "string" || typeof body.to !== "string") return c.json({ error: "invalid_request" }, 400);
    const { path } = body as { path: string; to: string };
    const to = await matchFolders(notesDir, body.to);
    if (isNoteName(to)) return c.json({ error: "note_file" }, 400);
    if (!validAttachmentPath(to)) return c.json({ error: "invalid_name" }, 400);

    const result = queue.tail.then(async () => {
      const moved = await moveAttachment(path, to);
      if ("error" in moved) return c.json({ error: moved.error }, moved.status);
      return c.json({ path: to, updated: moved.updated });
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /**
   * Deletes an attachment: `DELETE /api/attachment?path=…`. Only that file goes, and the folders
   * that leaves empty; links to it stay and show as missing (the manager says how many first).
   * Never a note: notes are deleted with `DELETE /api/note`, which checks their version.
   */
  r.delete("/attachment", async (c) => {
    const path = c.req.query("path") ?? "";
    const result = queue.tail.then(async () => {
      const file = isNoteName(path) ? null : await resolveNotePath(notesDir, path);
      if (!file) return c.json({ error: "not_found" }, 404);
      await rm(file);
      await removeEmptyFolders(notesDir, file);
      await index.rescan().catch(() => {});
      return c.json({ path });
    });
    queue.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  });

  /** Any file in the notes folder, such as an image: `GET /api/file?path=Projects/attachments/photo.jpg`. */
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

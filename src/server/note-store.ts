/**
 * The core every front end works through: the app's own `/api`, and agent access (MCP) and the
 * REST API to come (decisions.md, "Agent access through MCP"). It reads, saves, renames and
 * deletes notes and attachments, searches, and lists tags and backlinks, and knows nothing about
 * HTTP: each operation answers `{ok: true, …}` or `{ok: false, error, …}`, and each front end
 * turns that into its own form. Every change goes through the one write queue, so no two front
 * ends can both pass the version check on a note.
 */
import { randomBytes } from "node:crypto";
import { mkdir, realpath, rm, rmdir, stat, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createParser, extractNote } from "../shared/markdown-parse";
import { HOME_PATH } from "../shared/home";
import { attachmentsFolderOf, noteFolder } from "../shared/links";
import { parseQuery, type Sort } from "../shared/query";
import { attachmentName, attachmentsDirName, isNoteName, MAX_ATTACHMENT_BYTES, numberedName, validAttachmentPath } from "./attachments";
import { matchFolders } from "./folders";
import {
  MAX_NOTE_BYTES,
  matchNote,
  moveFile,
  moveTarget,
  NOTE_EXT,
  noteVersion,
  removeEmptyFolders,
  resolveNotePath,
  resolveWritablePath,
  walkNotesFolder,
  writeAtomically,
} from "./note-files";
import { rewriteFileLinks, rewriteLinks, validNotePath } from "./rename";
import { QueryError, type NoteIndex } from "./search-index";
import { readIgnoreTest, readSettings } from "./settings";
import { fillTemplate, readJournalTemplate } from "./templates";
import { localDate } from "../shared/values";
import { NOTES_DIR } from "./storage";
import { WriteQueue } from "./write-queue";

/** Why an operation did nothing: a code (the API's `error`), with what the caller needs to know. */
export type Failure<E extends string = string, Extra = {}> = { ok: false; error: E } & Extra;

/** A version check that failed: the note as it is now (null when there is none), so nothing is lost. */
export type Conflict = Failure<"conflict", { version: string | null; content: string | null }>;

/** Largest search limit, per kind (notes, tasks, files): enough for "Show more" several times over. */
export const MAX_SEARCH_LIMIT = 1000;

export class NoteStore {
  readonly notesDir: string;
  private readonly md = createParser();

  constructor(
    readonly dataDir: string,
    readonly index: NoteIndex,
    readonly queue = new WriteQueue(),
  ) {
    this.notesDir = join(dataDir, NOTES_DIR);
  }

  /** Every note (path without `.md`, `mtime` in ms) and every other file (attachments), by path. */
  async list() {
    return walkNotesFolder(this.notesDir, await readIgnoreTest(this.dataDir));
  }

  /** One note, by path without `.md`. `modified`: when the file last changed, in ms. */
  async read(
    path: string,
  ): Promise<{ ok: true; path: string; content: string; version: string; modified: number } | Failure<"not_found">> {
    const file = await resolveNotePath(this.notesDir, path + NOTE_EXT);
    if (!file) return { ok: false, error: "not_found" };
    const [content, info] = await Promise.all([Bun.file(file).text(), stat(file)]);
    return { ok: true, path, content, version: noteVersion(content), modified: info.mtimeMs };
  }

  /** A note's path spelt as the note and folders there are, in their case (matchNote): `projects/plan` → `Projects/Plan`. */
  match(path: string): Promise<string> {
    return matchNote(this.notesDir, path);
  }

  /** A note's version alone, or null when there is no such note. */
  async version(path: string): Promise<string | null> {
    const file = await resolveNotePath(this.notesDir, path + NOTE_EXT);
    return file ? noteVersion(await Bun.file(file).text()) : null;
  }

  /**
   * Saves a note. `base` is the version the caller started from, or null to create a new note.
   * When the file has changed since (or exists already, for a new note), nothing is written and
   * the note as it is now comes back, so a save never overwrites changes made elsewhere
   * (Requirements: 6). The path is matched to the note or folders already there in another case
   * (matchNote), so a new note named as one there in another case is refused as taken; the answer
   * gives the path as matched. `modified` (ms) gives a new note its modification time (a file
   * dropped in the app keeps its own, Requirements: 29); ignored when saving over one.
   */
  async save(
    rawPath: string,
    content: string,
    base: string | null,
    modified?: number,
  ): Promise<
    | { ok: true; path: string; version: string; modified: number }
    | Failure<"too_large" | "invalid_path">
    | (Conflict & { path: string })
  > {
    const path = await matchNote(this.notesDir, rawPath);
    // A time a file system takes, from 1970 to a day ahead (a clock a little off); new notes only.
    const givenTime =
      base === null && typeof modified === "number" && modified > 0 && modified < Date.now() + 86_400_000 ? new Date(modified) : null;
    if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return { ok: false, error: "too_large" };
    const file = await resolveWritablePath(this.notesDir, path + NOTE_EXT);
    if (!file) return { ok: false, error: "invalid_path" };

    return this.queue.run(async () => {
      const current = await Bun.file(file).text().catch(() => null);
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) return { ok: false, error: "conflict", version: currentVersion, content: current, path } as const;
      await writeAtomically(file, content);
      if (givenTime) await utimes(file, givenTime, givenTime).catch(() => {});
      await this.index.update(path, content).catch(() => {}); // The next re-scan catches up.
      const mtime = (await stat(file).catch(() => null))?.mtimeMs ?? Date.now();
      return { ok: true, path, version: noteVersion(content), modified: mtime } as const;
    });
  }

  /**
   * Adds `text` at the end of a note, on a line of its own (a line break added before it when the
   * note does not end with one, and after it), in the write queue: an append cannot lose anything,
   * so it needs no version. A note not there is refused, or with `initial`, created from what it
   * gives (a template filled) followed by the text. Answers the note's path, as spelt, its new
   * version, and whether it was created.
   */
  async append(
    rawPath: string,
    text: string,
    initial?: () => Promise<string>,
  ): Promise<{ ok: true; path: string; version: string; modified: number; created: boolean } | Failure<"invalid_path" | "not_found" | "too_large">> {
    const path = await matchNote(this.notesDir, rawPath);
    if (!validNotePath(path)) return { ok: false, error: "invalid_path" };
    const file = await resolveWritablePath(this.notesDir, path + NOTE_EXT);
    if (!file) return { ok: false, error: "invalid_path" };
    const line = text.endsWith("\n") ? text : text + "\n";
    return this.queue.run(async () => {
      const current = await Bun.file(file).text().catch(() => null);
      if (current === null && !initial) return { ok: false, error: "not_found" } as const;
      const start = current ?? (await initial!());
      const content = start === "" || start.endsWith("\n") ? start + line : `${start}\n${line}`;
      if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return { ok: false, error: "too_large" } as const;
      await writeAtomically(file, content);
      await this.index.update(path, content).catch(() => {}); // The next re-scan catches up.
      const modified = (await stat(file).catch(() => null))?.mtimeMs ?? Date.now();
      return { ok: true, path, version: noteVersion(content), modified, created: current === null } as const;
    });
  }

  /**
   * Today's journal entry (Requirements: 25), by the server's date: its path, or null while the
   * journal is off. `initial` is the text a new entry starts with: the journal template, filled
   * for today, as the app fills it.
   */
  async journalToday(now = new Date()): Promise<{ path: string; initial: () => Promise<string> } | null> {
    const { journalFolder } = await readSettings(this.dataDir);
    if (!journalFolder) return null;
    const day = localDate(now);
    return {
      path: `${journalFolder}/${day}`,
      initial: async () => fillTemplate(await readJournalTemplate(this.dataDir), { title: day, now, day }),
    };
  }

  /**
   * Renames or moves a note (Requirements: 15). `base` is the version the caller has; when the
   * note changed since, nothing happens, as for a save. The links to it in other notes, and its
   * own relative links when its folder changes, are rewritten (rename.ts). `attachments`: files
   * to carry along to its new folder's attachments folder, those it uses only being moved (see
   * moveAttachmentsAlong). Home cannot be renamed or moved. Answers the new path and version, the
   * other notes whose links were updated and the attachments moved.
   */
  async rename(
    rawPath: string,
    rawTo: string,
    base: string,
    attachments: string[] = [],
  ): Promise<
    | { ok: true; path: string; version: string; updated: string[]; moved: { from: string; to: string }[] }
    | Failure<"home" | "invalid_name" | "not_found">
    | Failure<"exists", { path: string }>
    | Conflict
  > {
    const { notesDir, index, md } = this;
    const path = await matchNote(notesDir, rawPath);
    // Another note there in another case is taken; the note itself in another case is a change
    // of case: then only the folders are matched, and the name keeps the case typed.
    let to = await matchNote(notesDir, rawTo);
    if (to === path) to = await matchFolders(notesDir, rawTo);
    // Home is shown at `/` and stays where it is (shared/home.ts).
    if (path === HOME_PATH) return { ok: false, error: "home" };
    if (!validNotePath(to)) return { ok: false, error: "invalid_name" };

    return this.queue.run(async () => {
      const source = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!source) return { ok: false, error: "not_found" } as const;
      const content = await Bun.file(source).text();
      if (noteVersion(content) !== base) return { ok: false, error: "conflict", version: noteVersion(content), content } as const;
      if (to === path) return { ok: true, path, version: base, updated: [], moved: [] } as const;
      const target = await resolveWritablePath(notesDir, to + NOTE_EXT);
      if (!target) return { ok: false, error: "invalid_name" } as const;
      // Another note there; but a change of case only, on a file system that ignores case, finds
      // the note itself.
      const sameFile = (await realpath(target).catch(() => null)) === source;
      if (!sameFile && (await stat(target).catch(() => null))) return { ok: false, error: "exists", path: to } as const;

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
        attachments.length && noteFolder(path) !== noteFolder(to)
          ? await this.moveAttachmentsAlong(attachments, to, noteFolder(path))
          : { moved: [], updated: [] };
      for (const p of carried.updated) updated.add(p);
      const final = carried.moved.length ? await Bun.file(target).text() : (rewritten ?? content);
      return {
        ok: true,
        path: to,
        version: noteVersion(final),
        updated: [...updated].sort((a, b) => a.localeCompare(b)),
        moved: carried.moved,
      } as const;
    });
  }

  /**
   * Deletes a note, with `base` the version the caller has: when the note changed since, nothing
   * is deleted, as for a save, so changes made elsewhere are never lost unseen. The note's file
   * goes, and the folders that leaves empty; the links to it in other notes stay (shown as
   * missing from then on). Its attachments stay too, except those listed in `attachments` that it
   * uses and that no other note uses once it is gone: checked here, in the queue, so a file
   * another note started using meanwhile is kept (`kept`). Home cannot be deleted.
   */
  async delete(
    path: string,
    base: string,
    attachments: string[] = [],
  ): Promise<{ ok: true; path: string; deleted: string[]; kept: string[] } | Failure<"home" | "not_found"> | Conflict> {
    const { notesDir, index } = this;
    if (path === HOME_PATH) return { ok: false, error: "home" };

    return this.queue.run(async () => {
      const file = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!file) return { ok: false, error: "not_found" } as const;
      const content = await Bun.file(file).text();
      if (noteVersion(content) !== base) return { ok: false, error: "conflict", version: noteVersion(content), content } as const;
      // Only files this note uses, as the index has them now.
      if (attachments.length) await index.rescan();
      const own = attachments.filter((f) => !isNoteName(f) && index.fileUsers(f).includes(path));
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
      return { ok: true, path, deleted, kept } as const;
    });
  }

  /**
   * Attaches a file to a note (Requirements: 29): saved in the attachments folder next to the
   * note (created if needed), under its name made safe (attachments.ts), with a number added
   * when the name is taken: nothing is ever overwritten. The note need not exist yet (a new note
   * being written). `size` is the size announced, if any, refused at once when too large. The
   * bytes go to a hidden temporary file first, outside the queue; only choosing the name and
   * moving the file there is in the queue, so two uploads of `image.jpg` get two names. Answers
   * the file's path in the notes folder and its final name.
   */
  async attach(
    rawNote: string,
    rawName: string,
    body: ReadableStream<Uint8Array> | null,
    size = 0,
  ): Promise<
    | { ok: true; path: string; name: string }
    | Failure<"invalid_path" | "invalid_name" | "note_file" | "invalid_request" | "too_large" | "upload_failed" | "exists">
  > {
    const { notesDir, index } = this;
    const note = await matchFolders(notesDir, rawNote);
    const name = attachmentName(rawName);
    if (!validNotePath(note)) return { ok: false, error: "invalid_path" };
    if (!name) return { ok: false, error: "invalid_name" };
    if (isNoteName(name)) return { ok: false, error: "note_file" };
    if (!body) return { ok: false, error: "invalid_request" };
    // Refused at once when the size is announced; checked again once written (chunked uploads).
    if (size > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
    const folder = noteFolder(note);
    const dir = attachmentsFolderOf(folder, await attachmentsDirName(notesDir, folder));
    const first = await resolveWritablePath(notesDir, `${dir}/${name}`);
    if (!first) return { ok: false, error: "invalid_path" };

    // In the attachments folder itself, so the move is a rename on the same file system even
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
      await Bun.write(tmp, new Response(body));
      if ((await stat(tmp)).size > MAX_ATTACHMENT_BYTES) {
        await discard();
        return { ok: false, error: "too_large" };
      }
    } catch {
      await discard();
      return { ok: false, error: "upload_failed" };
    }

    return this.queue.run(async () => {
      try {
        for (let n = 1; n < 10_000; n++) {
          const candidate = numberedName(name, n);
          const target = await resolveWritablePath(notesDir, `${dir}/${candidate}`);
          if (!target) return { ok: false, error: "invalid_path" } as const;
          if (await stat(target).catch(() => null)) continue;
          await moveFile(tmp, target);
          await index.rescan().catch(() => {}); // The next re-scan catches up.
          return { ok: true, path: `${dir}/${candidate}`, name: candidate } as const;
        }
        return { ok: false, error: "exists" } as const;
      } finally {
        await rm(tmp, { force: true });
      }
    });
  }

  /**
   * Saves a file (an attachment) at exactly `rawPath` (with its extension), from a stream: never
   * over a file there (`exists`, nothing renumbered, unlike `attach`), never a note (`note_file`).
   * The bytes go to a hidden temporary file in the target folder first, outside the queue; only
   * the check that the name is free and the move are in the queue. The REST API's upload.
   */
  async putFile(
    rawPath: string,
    body: ReadableStream<Uint8Array> | null,
    size = 0,
  ): Promise<{ ok: true; path: string } | Failure<"invalid_path" | "note_file" | "invalid_request" | "too_large" | "upload_failed" | "exists">> {
    const { notesDir, index } = this;
    const path = await matchFolders(notesDir, rawPath);
    if (isNoteName(path)) return { ok: false, error: "note_file" };
    if (!validAttachmentPath(path)) return { ok: false, error: "invalid_path" };
    if (!body) return { ok: false, error: "invalid_request" };
    if (size > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
    const target = await resolveWritablePath(notesDir, path);
    if (!target) return { ok: false, error: "invalid_path" };
    if (await stat(target).catch(() => null)) return { ok: false, error: "exists" };
    const dir = dirname(target);
    let created: string | undefined;
    const tmp = join(dir, `.markling-${randomBytes(6).toString("hex")}.tmp`);
    const discard = async () => {
      await rm(tmp, { force: true });
      if (!created) return;
      for (let d = dir; d.startsWith(created); d = dirname(d)) {
        if (!(await rmdir(d).then(() => true, () => false))) break; // Not empty: in use.
        if (d === created) break;
      }
    };
    try {
      created = await mkdir(dir, { recursive: true });
      await Bun.write(tmp, new Response(body));
      if ((await stat(tmp)).size > MAX_ATTACHMENT_BYTES) {
        await discard();
        return { ok: false, error: "too_large" };
      }
    } catch {
      await discard();
      return { ok: false, error: "upload_failed" };
    }
    return this.queue.run(async () => {
      try {
        if (await stat(target).catch(() => null)) {
          await discard();
          return { ok: false, error: "exists" } as const;
        }
        await moveFile(tmp, target);
        await index.rescan().catch(() => {}); // The next re-scan catches up.
        return { ok: true, path } as const;
      } finally {
        await rm(tmp, { force: true });
      }
    });
  }

  /**
   * Every file in the notes folder that is not a note, with its size and the notes using it, and
   * (`missing`) the files notes link to that are not there (Requirements: 30). The index is
   * brought up to date first, so a file just added or removed by another tool is listed as it
   * is. With `note`, only the files that note uses, and no missing ones.
   */
  async attachments(note?: string) {
    await this.index.rescan().catch(() => {});
    if (note !== undefined) return { files: this.index.attachments().filter((f) => f.usedIn.some((u) => u.path === note)) };
    return { files: this.index.attachments(), missing: this.index.missingFiles() };
  }

  /**
   * Renames or moves an attachment (paths in the notes folder, with their extensions). Refused
   * when `to` is taken (nothing is overwritten), is not a safe name or is a note's. The links to
   * it in every note are rewritten (rename.ts, rewriteFileLinks), and the folder it leaves is
   * removed when left empty. Answers the new path and the notes whose links were updated.
   */
  async renameAttachment(
    path: string,
    rawTo: string,
  ): Promise<{ ok: true; path: string; updated: string[] } | Failure<"note_file" | "invalid_name" | "not_found" | "exists">> {
    const to = await matchFolders(this.notesDir, rawTo);
    if (isNoteName(to)) return { ok: false, error: "note_file" };
    if (!validAttachmentPath(to)) return { ok: false, error: "invalid_name" };
    return this.queue.run(async () => {
      const moved = await this.moveAttachment(path, to);
      return "error" in moved ? ({ ok: false, error: moved.error } as const) : ({ ok: true, path: to, updated: moved.updated } as const);
    });
  }

  /**
   * Deletes an attachment: only that file goes, and the folders that leaves empty; links to it
   * stay and show as missing. Never a note: notes are deleted with `delete`, which checks their
   * version.
   */
  async deleteAttachment(path: string): Promise<{ ok: true; path: string } | Failure<"not_found">> {
    return this.queue.run(async () => {
      const file = isNoteName(path) ? null : await resolveNotePath(this.notesDir, path);
      if (!file) return { ok: false, error: "not_found" } as const;
      await rm(file);
      await removeEmptyFolders(this.notesDir, file);
      await this.index.rescan().catch(() => {});
      return { ok: true, path } as const;
    });
  }

  /** Where any file in the notes folder is on disk (a note with its `.md`), or null when refused. */
  file(path: string): Promise<string | null> {
    return resolveNotePath(this.notesDir, path);
  }

  /**
   * Searches with the full query syntax (query.ts): the notes, tasks and files matching, best
   * first or in `sort` order, at most `limit` of each kind (1 to MAX_SEARCH_LIMIT). Refused with
   * the query's error code (`notes_and_tasks` for notes and tasks asked at once).
   */
  search(q: string, limit: number, sort: Sort = "relevance") {
    const n = Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_SEARCH_LIMIT);
    try {
      return { ok: true, ...this.index.search(parseQuery(q), n, new Date(), sort) } as const;
    } catch (err) {
      if (err instanceof QueryError) return { ok: false, error: err.code } as const;
      throw err;
    }
  }

  /** Every tag with its number of notes. */
  tags() {
    return this.index.tagCounts();
  }

  /** The notes linking to the note at `path`. */
  backlinks(path: string) {
    return this.index.backlinks(path);
  }

  /** Whether the index is still being built after start-up (results may be incomplete). */
  get indexing(): boolean {
    return this.index.indexing;
  }

  /**
   * Moves the attachment at `path` to `to` (paths in the notes folder, with their extensions) and
   * rewrites the links to it in every note (rename.ts, rewriteFileLinks), removing the folder it
   * leaves when left empty. Called inside the write queue. The notes whose links changed, sorted,
   * or why nothing was done.
   */
  private async moveAttachment(path: string, to: string): Promise<{ updated: string[] } | { error: "not_found" | "invalid_name" | "exists" }> {
    const { notesDir, index, md } = this;
    const source = isNoteName(path) ? null : await resolveNotePath(notesDir, path);
    if (!source) return { error: "not_found" };
    if (to === path) return { updated: [] };
    const target = await resolveWritablePath(notesDir, to);
    if (!target) return { error: "invalid_name" };
    const sameFile = (await realpath(target).catch(() => null)) === source;
    if (!sameFile && (await stat(target).catch(() => null))) return { error: "exists" };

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
   * to the attachments folder of its new folder (moveTarget), each with the links to it in every
   * note rewritten, those of other notes too. A name taken there gets a number, as when
   * attaching. Called inside the write queue, after the note moved. What moved, and the other
   * notes whose links changed.
   */
  private async moveAttachmentsAlong(
    files: string[],
    note: string,
    oldFolder: string,
  ): Promise<{ moved: { from: string; to: string }[]; updated: string[] }> {
    const { notesDir, index } = this;
    const moved: { from: string; to: string }[] = [];
    const updated = new Set<string>();
    for (const file of files) {
      if (!index.fileUsers(file).includes(note)) continue; // Not this note's: never moved here.
      const wanted = await matchFolders(
        notesDir,
        moveTarget(file, oldFolder, noteFolder(note), await attachmentsDirName(notesDir, noteFolder(note))),
      );
      const slash = wanted.lastIndexOf("/");
      let result: Awaited<ReturnType<NoteStore["moveAttachment"]>> | null = null;
      let to = wanted;
      for (let n = 1; n < 1000; n++) {
        to = wanted.slice(0, slash + 1) + numberedName(wanted.slice(slash + 1), n);
        if (to === file) break;
        result = await this.moveAttachment(file, to);
        if (!("error" in result) || result.error !== "exists") break;
      }
      if (to === file || !result || "error" in result) continue;
      moved.push({ from: file, to });
      for (const p of result.updated) if (p !== note) updated.add(p);
    }
    return { moved, updated: [...updated].sort((a, b) => a.localeCompare(b)) };
  }
}

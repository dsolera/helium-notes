/**
 * The core every front end works through: the app's own `/api`, and agent access (MCP) and the
 * REST API to come (decisions.md, "Agent access through MCP"). It reads, saves, renames and
 * deletes notes and attachments, searches, and lists tags and backlinks, and knows nothing about
 * HTTP: each operation answers `{ok: true, …}` or `{ok: false, error, …}`, and each front end
 * turns that into its own form. Every change goes through the one write queue, so no two front
 * ends can both pass the version check on a note.
 */
import { MAX_PLACES } from "../shared/widgets";
import { randomBytes } from "node:crypto";
import { mkdir, realpath, rm, rmdir, stat, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createParser, extractNote } from "../shared/markdown-parse";
import { applyListOp, type ListOp, type RemovedItem } from "../shared/checklist";
import { HOME_PATH } from "../shared/home";
import { entryDate } from "../shared/journal";
import { attachmentsFolderOf, noteFolder, noteName, noteNameAllowed } from "../shared/links";
import { parseQuery, type Sort } from "../shared/query";
import { Bin, type BinEntry } from "./bin";
import { History, validHistoryPath, validVersionId, type Source, type Version } from "./history";
import { attachmentName, attachmentsDirName, isNoteName, MAX_ATTACHMENT_BYTES, numberedName, validAttachmentPath } from "./attachments";
import { matchFolders, newFolderRefused } from "./folders";
import {
  fileVersion,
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
import { ignoreTest, readIgnoreTest, readSettings } from "./settings";
import { fillTemplate, readJournalTemplate } from "./templates";
import { localDate } from "../shared/values";
import { NOTES_DIR } from "./storage";
import { WriteQueue } from "./write-queue";
import { storageUsage, totalUsage } from "./usage";
import { ListOpLog } from "./list-op-log";

/** Why an operation did nothing: a code (the API's `error`), with what the caller needs to know. */
export type Failure<E extends string = string, Extra = {}> = { ok: false; error: E } & Extra;

/** A new file refused by `storage.limit`: the data folder's size now and the limit, in bytes. */
export type StorageFull = Failure<"storage_full", { used: number; limit: number }>;

/** A version check that failed: the note as it is now (null when there is none), so nothing is lost. */
/** A change to a checklist (editLists): its id, if the client gave one, its number, and its marker's line as seen. */
export interface ListChange {
  id?: string;
  block: number;
  /** The line of its marker, as the client saw it: finds it if checklists were added above. */
  head?: string;
  op: ListOp;
}

/** What became of a change to a checklist (editLists). */
export interface ListChangeResult {
  id?: string;
  status: "applied" | "duplicate" | "gone" | "not_found";
  removed?: RemovedItem[];
  existing?: boolean;
}

export type Conflict = Failure<"conflict", { version: string | null; content: string | null }>;

/** The source of a change when the caller names none (tests). */
export const UNKNOWN_SOURCE: Source = { name: "unknown", key: "unknown" };

/** A note or file of a bin entry restored onto a path that is taken: what the user must choose. */
export interface Clash {
  path: string;
  kind: "note" | "file";
  /** How many notes link to the one there now (those that a Replace would show the restored one). */
  links: number;
}

/** What to do with a restored note or file whose path is taken: number it, or put the current one in the bin. */
export type ClashChoice = "keep" | "replace";

/** How many renames are remembered (renamedTo): the most recent ones, in memory. */
const RENAMES_KEPT = 1000;

/** A name refused for its characters: the note's, or a folder's it would make. */
export type NameRefused = "name_characters" | "folder_characters";

/** Largest search limit, per kind (notes, tasks, files): enough for "Show more" several times over. */
export const MAX_SEARCH_LIMIT = 1000;

export class NoteStore {
  readonly notesDir: string;
  /** Earlier versions of notes (Requirements: 47). */
  readonly history: History;
  /** Deleted notes and files (Requirements: 47). */
  readonly bin: Bin;
  /** The list changes made, by id, so one sent again is not made twice (list-op-log.ts). */
  readonly listOps: ListOpLog;
  private readonly md = createParser();
  /**
   * The notes renamed or moved in Helium Notes since the server started, the old path (lower case)
   * to the new one: so an editor still saving to the old name elsewhere learns where it went
   * (renamedTo). Only Helium Notes' own renames, in memory, the most recent RENAMES_KEPT.
   */
  private readonly renames = new Map<string, string>();
  /** The server's log: problems, and what is deleted for good (with who asked). */
  readonly log: (message: string) => void;
  /** Told of each note and file Helium Notes renames or moves (onRename). */
  private readonly renameListeners: ((kind: "note" | "file", from: string, to: string, source: Source) => void)[] = [];

  constructor(
    readonly dataDir: string,
    readonly index: NoteIndex,
    readonly queue = new WriteQueue(),
    options: { now?: () => number; log?: (message: string) => void } = {},
  ) {
    this.notesDir = join(dataDir, NOTES_DIR);
    this.log = options.log ?? console.warn;
    this.history = new History(dataDir, { now: options.now, settings: () => readSettings(dataDir), log: this.log });
    this.bin = new Bin(dataDir, options.now);
    this.listOps = new ListOpLog(dataDir, options.now);
  }

  /**
   * Keeps a version (history.ts) without letting a failure stop the change itself: a save that
   * cannot write its version still saves, with a warning in the log (decisions.md, "Note history
   * and the bin"). Deletes do not use this: one that cannot put the note in the bin fails.
   */
  private async versioned(what: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.log(`History: could not keep a version of ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The file on disk's modification time, in ms, if there is one. */
  private async mtime(file: string): Promise<number | undefined> {
    return (await stat(file).catch(() => null))?.mtimeMs;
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

  /**
   * Where a note not at `path` any more went, when Helium Notes renamed or moved it (since the server
   * started): its path now, followed through later renames, or null (never renamed here, or not
   * there any more either).
   */
  async renamedTo(path: string): Promise<string | null> {
    const to = this.renames.get(path.toLowerCase());
    if (!to || (await resolveNotePath(this.notesDir, path + NOTE_EXT))) return null;
    return (await resolveNotePath(this.notesDir, to + NOTE_EXT)) ? to : null;
  }

  /**
   * Calls `listener` after each note (`note`, paths without `.md`) or file Helium Notes renames or
   * moves from now on, in the write queue: shared folders send them on as renames (sharing/).
   */
  onRename(listener: (kind: "note" | "file", from: string, to: string, source: Source) => void): void {
    this.renameListeners.push(listener);
  }

  private renamed(kind: "note" | "file", from: string, to: string, source: Source): void {
    for (const listener of this.renameListeners) listener(kind, from, to, source);
  }

  /** Remembers a rename (renamedTo): earlier names of the note now lead to `to` too. */
  private noteRenamed(from: string, to: string): void {
    const key = from.toLowerCase();
    for (const [old, now] of this.renames) if (now.toLowerCase() === key) this.renames.set(old, to);
    this.renames.delete(key);
    this.renames.set(key, to);
    // Renamed back to an earlier name: that name is the note again.
    this.renames.delete(to.toLowerCase());
    while (this.renames.size > RENAMES_KEPT) this.renames.delete(this.renames.keys().next().value!);
  }

  /** A note's version alone, or null when there is no such note. */
  async version(path: string): Promise<string | null> {
    const file = await resolveNotePath(this.notesDir, path + NOTE_EXT);
    return file ? noteVersion(await Bun.file(file).text()) : null;
  }

  /**
   * Whether `path` is refused for the characters in the note's name (when `named`: a new note, or
   * a new name) or in that of a folder it would make. Not to a shared folder's other side, where
   * they have these names already: the sync would never end.
   */
  private async nameRefused(path: string, source: Source, named = true): Promise<NameRefused | null> {
    if (source.key.startsWith("share:")) return null;
    if (named && !noteNameAllowed(path)) return "name_characters";
    return (await newFolderRefused(this.notesDir, path)) ? "folder_characters" : null;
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
    source: Source = UNKNOWN_SOURCE,
  ): Promise<
    | { ok: true; path: string; version: string; modified: number }
    | Failure<"too_large" | "invalid_path" | NameRefused>
    | (Conflict & { path: string; renamed?: string })
  > {
    // A time a file system takes, from 1970 to a day ahead (a clock a little off); new notes only.
    const givenTime =
      base === null && typeof modified === "number" && modified > 0 && modified < Date.now() + 86_400_000 ? new Date(modified) : null;
    if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return { ok: false, error: "too_large" };

    // The path matched in the queue: two new notes named `plan` and `Plan` at once are one note
    // (the second finds the first), not two that differ only in case.
    return this.queue.run(async () => {
      const path = await matchNote(this.notesDir, rawPath);
      const file = await resolveWritablePath(this.notesDir, path + NOTE_EXT);
      if (!file) return { ok: false, error: "invalid_path" } as const;
      const current = await Bun.file(file).text().catch(() => null);
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) {
        // Gone because Helium Notes renamed it: where to, so the editor can follow it.
        const renamed = current === null && base !== null ? await this.renamedTo(path) : null;
        return { ok: false, error: "conflict", version: currentVersion, content: current, path, ...(renamed ? { renamed } : {}) } as const;
      }
      const refused = current === null ? await this.nameRefused(path, source) : null;
      if (refused) return { ok: false, error: refused } as const;
      const before = current === null ? undefined : await this.mtime(file);
      await this.versioned(path, () => this.history.keep(path, current, before, undefined, file));
      await writeAtomically(file, content);
      if (givenTime) await utimes(file, givenTime, givenTime).catch(() => {});
      await this.versioned(path, () => this.history.record(path, content, source));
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
    source: Source = UNKNOWN_SOURCE,
  ): Promise<{ ok: true; path: string; version: string; modified: number; created: boolean } | Failure<"invalid_path" | NameRefused | "not_found" | "too_large">> {
    const line = text.endsWith("\n") ? text : text + "\n";
    // Matched in the queue, as for save.
    return this.queue.run(async () => {
      const path = await matchNote(this.notesDir, rawPath);
      if (!validNotePath(path)) return { ok: false, error: "invalid_path" } as const;
      const file = await resolveWritablePath(this.notesDir, path + NOTE_EXT);
      if (!file) return { ok: false, error: "invalid_path" } as const;
      const current = await Bun.file(file).text().catch(() => null);
      if (current === null && !initial) return { ok: false, error: "not_found" } as const;
      const refused = current === null ? await this.nameRefused(path, source) : null;
      if (refused) return { ok: false, error: refused } as const;
      const start = current ?? (await initial!());
      const content = start === "" || start.endsWith("\n") ? start + line : `${start}\n${line}`;
      if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return { ok: false, error: "too_large" } as const;
      const before = current === null ? undefined : await this.mtime(file);
      await this.versioned(path, () => this.history.keep(path, current, before, undefined, file));
      await writeAtomically(file, content);
      await this.versioned(path, () => this.history.record(path, content, source));
      await this.index.update(path, content).catch(() => {}); // The next re-scan catches up.
      const modified = (await stat(file).catch(() => null))?.mtimeMs ?? Date.now();
      return { ok: true, path, version: noteVersion(content), modified, created: current === null } as const;
    });
  }

  /**
   * Changes a checklist in a note (Requirements: 49): `block` numbers the note's checklists
   * (checklist.ts), `op` the change, made on the file as it is now, in the
   * write queue, so it needs no version (editLists, with one change). Answers the note as it is
   * then (with the change), its version, what was removed (for Undo), `existing` for an item
   * added that was there, `gone` for an item named that is not there any more (nothing changed);
   * `not_found` for no such note or checklist.
   */
  async editList(
    rawPath: string,
    block: number,
    op: ListOp,
    source: Source = UNKNOWN_SOURCE,
    options: { id?: string; head?: string } = {},
  ): Promise<
    | { ok: true; path: string; content: string; version: string; modified: number; removed?: RemovedItem[]; existing?: boolean; gone?: boolean; duplicate?: boolean }
    | Failure<"not_found" | "too_large">
  > {
    const edited = await this.editLists(rawPath, [{ ...options, block, op }], source);
    if (!edited.ok) return edited;
    const { results, ...note } = edited;
    const { status, removed, existing } = results[0]!;
    if (status === "not_found") return { ok: false, error: "not_found" };
    return { ...note, ...(removed ? { removed } : {}), ...(existing ? { existing } : {}), ...(status === "gone" ? { gone: true } : {}), ...(status === "duplicate" ? { duplicate: true } : {}) };
  }

  /**
   * Several changes to a note's checklists, made in order on the file as it is, in one turn of
   * the write queue: one write, one version in the history. A change with an `id` made before
   * (list-op-log.ts) is not made again (`duplicate`); the others are `applied`, `gone` (the item
   * is not there any more: nothing changed) or `not_found` (no such checklist). The ids are
   * remembered once the note is written. `too_large` writes nothing.
   */
  async editLists(
    rawPath: string,
    changes: readonly ListChange[],
    source: Source = UNKNOWN_SOURCE,
  ): Promise<{ ok: true; path: string; content: string; version: string; modified: number; results: ListChangeResult[] } | Failure<"not_found" | "too_large">> {
    const path = await matchNote(this.notesDir, rawPath);
    const file = await resolveNotePath(this.notesDir, path + NOTE_EXT);
    if (!file) return { ok: false, error: "not_found" };
    return this.queue.run(async () => {
      const current = await Bun.file(file).text().catch(() => null);
      if (current === null) return { ok: false, error: "not_found" } as const;
      let content = current;
      const results: ListChangeResult[] = [];
      const made: string[] = [];
      for (const change of changes) {
        if (change.id !== undefined && (made.includes(change.id) || (await this.listOps.has(change.id)))) {
          results.push({ id: change.id, status: "duplicate" });
          continue;
        }
        if (change.id !== undefined) made.push(change.id);
        const result = applyListOp(this.md, content, change.block, change.op, change.head);
        if (!result.ok) {
          results.push({ ...(change.id !== undefined ? { id: change.id } : {}), status: "not_found" });
          continue;
        }
        content = result.content;
        results.push({
          ...(change.id !== undefined ? { id: change.id } : {}),
          status: result.gone ? "gone" : "applied",
          ...(result.removed ? { removed: result.removed } : {}),
          ...(result.existing ? { existing: true } : {}),
        });
      }
      if (content !== current) {
        if (Buffer.byteLength(content) > MAX_NOTE_BYTES) return { ok: false, error: "too_large" } as const;
        const before = await this.mtime(file);
        await this.versioned(path, () => this.history.keep(path, current, before, undefined, file));
        await writeAtomically(file, content);
        await this.versioned(path, () => this.history.record(path, content, source));
        await this.index.update(path, content).catch(() => {}); // The next re-scan catches up.
      }
      // After the note: a crash in between makes the changes again when sent again, which
      // changes nothing more (checklist.ts). The note is written whatever happens here.
      await this.listOps.record(made).catch((err) => this.log(`Lists: could not remember the changes made: ${err instanceof Error ? err.message : String(err)}`));
      const modified = (await this.mtime(file)) ?? Date.now();
      return { ok: true, path, content, version: noteVersion(content), modified, results } as const;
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
   * moveAttachmentsAlong). Home cannot be renamed or moved, nor a journal
   * entry while the journal is on (Requirements: 26). Answers the new path and version, the
   * other notes whose links were updated and the attachments moved.
   */
  async rename(
    rawPath: string,
    rawTo: string,
    base: string,
    attachments: string[] = [],
    source: Source = UNKNOWN_SOURCE,
  ): Promise<
    | { ok: true; path: string; version: string; updated: string[]; moved: { from: string; to: string }[] }
    | Failure<"home" | "journal_entry" | "invalid_name" | NameRefused | "not_found">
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
    // A journal entry is found by its name, the day. Not refused to a shared folder's other side:
    // there it is done already, and would come back as a deletion and a new note.
    if (to !== path && !source.key.startsWith("share:")) {
      const { journalFolder } = await readSettings(this.dataDir);
      if (journalFolder && entryDate(path, journalFolder)) return { ok: false, error: "journal_entry" };
    }
    if (!validNotePath(to)) return { ok: false, error: "invalid_name" };
    const refused = await this.nameRefused(to, source, noteName(to) !== noteName(path));
    if (refused) return { ok: false, error: refused };

    return this.queue.run(async () => {
      const sourceFile = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!sourceFile) return { ok: false, error: "not_found" } as const;
      const content = await Bun.file(sourceFile).text();
      if (noteVersion(content) !== base) return { ok: false, error: "conflict", version: noteVersion(content), content } as const;
      if (to === path) return { ok: true, path, version: base, updated: [], moved: [] } as const;
      const target = await resolveWritablePath(notesDir, to + NOTE_EXT);
      if (!target) return { ok: false, error: "invalid_name" } as const;
      // Another note there; but a change of case only, on a file system that ignores case, finds
      // the note itself.
      const sameFile = (await realpath(target).catch(() => null)) === sourceFile;
      if (!sameFile && (await stat(target).catch(() => null))) return { ok: false, error: "exists", path: to } as const;

      // Every note whose links may change, read as they are now (the index is brought up to
      // date first, so a note just changed elsewhere is not missed).
      await index.rescan();
      const before = index.allPaths().includes(path) ? index.allPaths() : [...index.allPaths(), path];
      const after = [...before.filter((p) => p !== path), to];
      const renamed = { from: path, to };
      const writes = new Map<string, string>();
      for (const p of new Set([path, ...index.linkCandidates(path, to)])) {
        const file = p === path ? sourceFile : await resolveNotePath(notesDir, p + NOTE_EXT);
        if (!file) continue;
        const text = p === path ? content : await Bun.file(file).text();
        // The lines the parser finds links on (rewriteLinks also reads the two after each).
        const lines = new Set(extractNote(md, text, p).links.map((l) => l.line));
        const next = rewriteLinks(text, p, lines, renamed, before, after, index.allFiles());
        if (next !== null) writes.set(p, next);
      }

      // The note as it is on disk stays in its history, which moves with it.
      const sourceTime = await this.mtime(sourceFile);
      await this.versioned(path, () => this.history.keep(path, content, sourceTime, undefined, sourceFile));
      await moveFile(sourceFile, target);
      if (!sameFile) await removeEmptyFolders(notesDir, sourceFile); // The folder it leaves, if left empty.
      await this.versioned(to, () => this.history.move(path, to));
      this.noteRenamed(path, to);
      this.renamed("note", path, to, source);
      const rewritten = writes.get(path);
      if (rewritten !== undefined) {
        await writeAtomically(target, rewritten);
        this.history.close(to);
        await this.versioned(to, () => this.history.record(to, rewritten, source));
      }
      const updated = new Set<string>();
      for (const [p, text] of writes) {
        if (p === path) continue;
        const file = await resolveNotePath(notesDir, p + NOTE_EXT);
        if (!file) continue;
        await this.writeLinks(p, file, text, source);
        updated.add(p);
      }
      await index.rescan();
      // Its attachments, when asked and its folder changed; its links to them change too.
      const carried =
        attachments.length && noteFolder(path) !== noteFolder(to)
          ? await this.moveAttachmentsAlong(attachments, to, noteFolder(path), source)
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
   * is deleted, as for a save, so changes made elsewhere are never lost unseen. The note goes to
   * the bin (Requirements: 47) with its history, its content on disk kept in it first, and the
   * folders it leaves empty are removed; the links to it in other notes stay (shown as missing
   * from then on). Its attachments stay too, except those listed in `attachments` that it uses
   * and that no other note uses once it is gone: checked here, in the queue, so a file another
   * note started using meanwhile is kept (`kept`); they go to the bin with it. Home cannot be
   * deleted. `discard`: a new note given up while being written (Requirements: 7, 25) is deleted
   * with its history, not put in the bin. Answers the bin entry (null when discarded).
   */
  async delete(
    rawPath: string,
    base: string,
    attachments: string[] = [],
    source: Source = UNKNOWN_SOURCE,
    discard = false,
  ): Promise<{ ok: true; path: string; deleted: string[]; kept: string[]; bin: string | null } | Failure<"home" | "not_found"> | Conflict> {
    const { notesDir, index } = this;
    // As the note is spelt (`home` is Home, which a path in another case would find), so Home
    // stays, and the history moved to the bin is the note's.
    const path = await matchNote(notesDir, rawPath);
    if (path === HOME_PATH) return { ok: false, error: "home" };

    return this.queue.run(async () => {
      const file = await resolveNotePath(notesDir, path + NOTE_EXT);
      if (!file) return { ok: false, error: "not_found" } as const;
      const content = await Bun.file(file).text();
      if (noteVersion(content) !== base) return { ok: false, error: "conflict", version: noteVersion(content), content } as const;
      // Only files this note uses, as the index has them now.
      if (attachments.length) await index.rescan();
      const own = attachments.filter((f) => !isNoteName(f) && index.fileUsers(f).includes(path));
      if (discard) {
        await rm(file);
        await removeEmptyFolders(notesDir, file);
        await this.versioned(path, () => this.history.remove(path));
        await index.rescan().catch(() => {});
        return { ok: true, path, deleted: [], kept: own, bin: null } as const;
      }
      // Into the bin, in this order: the note as it is on disk, its history, then the note.
      const id = await this.bin.create(source.name);
      await this.binNote(id, path, file, content);
      await index.rescan().catch(() => {}); // The next re-scan catches up.
      const deleted: string[] = [];
      const kept: string[] = [];
      for (const f of own) {
        const target = index.fileUsers(f).length ? null : await resolveNotePath(notesDir, f);
        if (!target) {
          kept.push(f);
          continue;
        }
        await this.binFile(id, f, target);
        deleted.push(f);
      }
      if (deleted.length) await index.rescan().catch(() => {});
      return { ok: true, path, deleted, kept, bin: id } as const;
    });
  }

  /**
   * Puts the note at `path` (its file `file`, holding `content`) into the bin entry `id`: its
   * content kept as a version when the history lacks it, its history moved into the entry, then
   * the file deleted with the folders that leaves empty. In the queue. Throws when the history
   * cannot be kept or moved: the note then stays.
   */
  private async binNote(id: string, path: string, file: string, content: string): Promise<void> {
    await this.history.keep(path, content, await this.mtime(file), undefined, file);
    const folder = await this.history.release(path);
    const target = this.bin.noteFolder(id, path);
    if (!folder || !target) throw new Error(`no history for ${path}`);
    await moveFile(folder, target);
    await this.history.remove(path); // Its parents left empty.
    await rm(file);
    await removeEmptyFolders(this.notesDir, file);
  }

  /** Moves the file at `path` (on disk `file`) into the bin entry `id`, removing the folders it leaves empty. In the queue. */
  private async binFile(id: string, path: string, file: string): Promise<void> {
    const target = this.bin.file(id, path);
    if (!target) throw new Error(`cannot put ${path} in the bin`);
    await moveFile(file, target);
    await removeEmptyFolders(this.notesDir, file);
  }

  /** Writes a note's links rewritten by a rename, with its versions: the one on disk kept first, then the new one. In the queue. */
  private async writeLinks(path: string, file: string, text: string, source: Source): Promise<void> {
    const before = await Bun.file(file).text().catch(() => null);
    const time = await this.mtime(file);
    await this.versioned(path, () => this.history.keep(path, before, time, undefined, file));
    await writeAtomically(file, text);
    // Its own version: never merged into an edit of that note under way.
    this.history.close(path);
    await this.versioned(path, () => this.history.record(path, text, { name: source.name, key: `${source.key}:links` }));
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
    | Failure<"invalid_path" | "invalid_name" | NameRefused | "note_file" | "invalid_request" | "too_large" | "upload_failed" | "exists">
    | StorageFull
  > {
    const { notesDir, index } = this;
    const note = await matchFolders(notesDir, rawNote);
    const name = attachmentName(rawName);
    if (!validNotePath(note)) return { ok: false, error: "invalid_path" };
    if (!name) return { ok: false, error: "invalid_name" };
    const refused = await this.nameRefused(note, UNKNOWN_SOURCE, false);
    if (refused) return { ok: false, error: refused };
    if (isNoteName(name)) return { ok: false, error: "note_file" };
    if (!body) return { ok: false, error: "invalid_request" };
    // Refused at once when the size is announced; checked again once written (chunked uploads).
    if (size > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
    const full = await this.storageFull(size);
    if (full) return full;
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
    const tmp = join(attachDir, `.helium-${randomBytes(6).toString("hex")}.tmp`);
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
      // A size not announced (chunked): checked again with the file written, which the walk counts.
      const over = size ? null : await this.storageFull(0);
      if (over) {
        await discard();
        return over;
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
  ): Promise<{ ok: true; path: string } | Failure<"invalid_path" | NameRefused | "note_file" | "invalid_request" | "too_large" | "upload_failed" | "exists"> | StorageFull> {
    const { notesDir, index } = this;
    const path = await matchFolders(notesDir, rawPath);
    if (isNoteName(path)) return { ok: false, error: "note_file" };
    if (!validAttachmentPath(path)) return { ok: false, error: "invalid_path" };
    const refused = await this.nameRefused(path, UNKNOWN_SOURCE, false);
    if (refused) return { ok: false, error: refused };
    if (!body) return { ok: false, error: "invalid_request" };
    if (size > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
    const target = await resolveWritablePath(notesDir, path);
    if (!target) return { ok: false, error: "invalid_path" };
    if (await stat(target).catch(() => null)) return { ok: false, error: "exists" };
    const full = await this.storageFull(size);
    if (full) return full;
    const dir = dirname(target);
    let created: string | undefined;
    const tmp = join(dir, `.helium-${randomBytes(6).toString("hex")}.tmp`);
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
      // A size not announced (chunked): checked again with the file written, which the walk counts.
      const over = size ? null : await this.storageFull(0);
      if (over) {
        await discard();
        return over;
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
   * Uploads a missing file (Requirements: 30) at the path the notes link to, as putFile: never over
   * a file there. A folder already there with its name in another case is used, as everywhere, and
   * a relative link, which tells case apart, would still not reach the file: such links are then
   * rewritten to where it went. Answers its path and the notes whose links were updated.
   */
  async putMissing(rawPath: string, body: ReadableStream<Uint8Array> | null, size = 0, source: Source = UNKNOWN_SOURCE) {
    const put = await this.putFile(rawPath, body, size);
    if (!put.ok) return put;
    const { path } = put;
    const updated: string[] = [];
    if (path !== rawPath) {
      await this.queue.run(async () => {
        for (const p of this.index.fileUsers(rawPath)) {
          const file = await resolveNotePath(this.notesDir, p + NOTE_EXT);
          if (!file) continue;
          const text = await Bun.file(file).text();
          const lines = new Set(extractNote(this.md, text, p).links.map((l) => l.line));
          const next = rewriteFileLinks(text, p, lines, rawPath, path);
          if (next === null) continue;
          await this.writeLinks(p, file, next, source);
          updated.push(p);
        }
        if (updated.length) await this.index.rescan();
      });
    }
    return { ok: true, path, updated: updated.sort((a, b) => a.localeCompare(b)) } as const;
  }

  /**
   * Writes a file (an attachment) at exactly `rawPath`, from a shared folder's other side
   * (sharing/): created when `base` is null and nothing is there, or replacing the file whose
   * version (fileVersion) is `base`; otherwise nothing is written and the version there now comes
   * back (`conflict`, null when there is none). The file replaced goes to the bin first, as files
   * have no history, so nothing is lost. A new file counts against `storage.limit`.
   */
  async writeFile(
    rawPath: string,
    bytes: Uint8Array,
    base: string | null,
    source: Source = UNKNOWN_SOURCE,
  ): Promise<
    { ok: true; path: string; version: string } | Failure<"invalid_path" | "note_file" | "too_large"> | Failure<"conflict", { version: string | null }> | StorageFull
  > {
    const { notesDir, index } = this;
    const path = await matchFolders(notesDir, rawPath);
    if (isNoteName(path)) return { ok: false, error: "note_file" };
    if (!validAttachmentPath(path)) return { ok: false, error: "invalid_path" };
    if (bytes.length > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
    if (base === null) {
      const full = await this.storageFull(bytes.length);
      if (full) return full;
    }
    return this.queue.run(async () => {
      const target = await resolveWritablePath(notesDir, path);
      if (!target) return { ok: false, error: "invalid_path" } as const;
      const current = await Bun.file(target).bytes().catch(() => null);
      const version = current === null ? null : fileVersion(current);
      if (version !== base) return { ok: false, error: "conflict", version } as const;
      if (current !== null) await this.binFile(await this.bin.create(source.name), path, target);
      await writeAtomically(target, bytes);
      await index.rescan().catch(() => {}); // The next re-scan catches up.
      return { ok: true, path, version: fileVersion(bytes) } as const;
    });
  }

  /**
   * Deletes a file (an attachment) to the bin, as deleteAttachment, but only while its version is
   * `base`: a file changed since stays, and its version comes back (sharing/).
   */
  async deleteFile(
    path: string,
    base: string,
    source: Source = UNKNOWN_SOURCE,
  ): Promise<{ ok: true; path: string } | Failure<"not_found"> | Failure<"conflict", { version: string }>> {
    return this.queue.run(async () => {
      const file = isNoteName(path) ? null : await resolveNotePath(this.notesDir, path);
      if (!file) return { ok: false, error: "not_found" } as const;
      const version = fileVersion(await Bun.file(file).bytes());
      if (version !== base) return { ok: false, error: "conflict", version } as const;
      await this.binFile(await this.bin.create(source.name), path, file);
      await this.index.rescan().catch(() => {});
      return { ok: true, path } as const;
    });
  }

  /**
   * The refusal of a new file of `size` bytes when the data folder would grow past `storage.limit`
   * (Requirements: 39): null when it fits or there is no limit. A soft limit: only new files
   * (attach, putFile) are refused; notes are saved, versioned and binned past it.
   */
  private async storageFull(size: number): Promise<StorageFull | null> {
    const { storageLimit: limit, ignore } = await readSettings(this.dataDir);
    if (limit === null) return null;
    const used = totalUsage(await storageUsage(this.dataDir, ignoreTest(ignore)));
    return used + size > limit ? { ok: false, error: "storage_full", used, limit } : null;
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
    source: Source = UNKNOWN_SOURCE,
  ): Promise<{ ok: true; path: string; updated: string[] } | Failure<"note_file" | "invalid_name" | NameRefused | "not_found" | "exists">> {
    const to = await matchFolders(this.notesDir, rawTo);
    if (isNoteName(to)) return { ok: false, error: "note_file" };
    if (!validAttachmentPath(to)) return { ok: false, error: "invalid_name" };
    const refused = await this.nameRefused(to, source, false);
    if (refused) return { ok: false, error: refused };
    return this.queue.run(async () => {
      const moved = await this.moveAttachment(path, to, source);
      return "error" in moved ? ({ ok: false, error: moved.error } as const) : ({ ok: true, path: to, updated: moved.updated } as const);
    });
  }

  /**
   * Deletes an attachment: only that file goes, to the bin (Requirements: 47), and the folders
   * that leaves empty are removed; links to it stay and show as missing. Never a note: notes are
   * deleted with `delete`, which checks their version. Answers the bin entry.
   */
  async deleteAttachment(path: string, source: Source = UNKNOWN_SOURCE): Promise<{ ok: true; path: string; bin: string } | Failure<"not_found">> {
    return this.queue.run(async () => {
      const file = isNoteName(path) ? null : await resolveNotePath(this.notesDir, path);
      if (!file) return { ok: false, error: "not_found" } as const;
      const id = await this.bin.create(source.name);
      await this.binFile(id, path, file);
      await this.index.rescan().catch(() => {});
      return { ok: true, path, bin: id } as const;
    });
  }

  /** How long earlier versions are kept (`history.max-age`), in ms. */
  async historyMaxAgeMs(): Promise<number> {
    return (await readSettings(this.dataDir)).historyMaxAgeMs;
  }

  /** A note's earlier versions, newest first (Requirements: 47); none for a note without history. */
  async versions(rawPath: string): Promise<Version[]> {
    const path = await this.historyPath(rawPath);
    return path === null ? [] : this.history.versions(path);
  }

  /**
   * A note's path sent by the client, spelt as the note there (matchNote), for its history; null
   * when it could leave the history folder (`..`, empty segments: validHistoryPath).
   */
  private async historyPath(rawPath: string): Promise<string | null> {
    return validHistoryPath(rawPath) ? matchNote(this.notesDir, rawPath) : null;
  }

  /** One earlier version of a note, or null. */
  async readVersion(rawPath: string, id: string): Promise<string | null> {
    const path = await this.historyPath(rawPath);
    return path === null ? null : this.history.read(path, id);
  }

  /**
   * Deletes one earlier version of a note (to take something out of its history for good);
   * logged with `by`, who asked.
   */
  async deleteVersion(rawPath: string, id: string, by = "unknown"): Promise<{ ok: true } | Failure<"not_found">> {
    const path = await this.historyPath(rawPath);
    if (path === null) return { ok: false, error: "not_found" } as const;
    return this.queue.run(async () => {
      if (!(await this.history.deleteVersion(path, id))) return { ok: false, error: "not_found" } as const;
      this.log(`Deleted for good: version ${id} of ${path}, ${by}`);
      return { ok: true } as const;
    });
  }

  /**
   * The bin (Requirements: 47): every delete, newest first, and the histories with no note at
   * their path (deleted or renamed outside Helium Notes), with when their latest version was kept.
   * `keepMs`: how long entries stay, for the days left.
   */
  async binList(): Promise<{ entries: BinEntry[]; orphans: { path: string; modified: number; versions: number }[]; keepMs: number }> {
    const entries = await this.bin.list();
    const orphans: { path: string; modified: number; versions: number }[] = [];
    for (const path of await this.history.paths()) {
      if (await resolveNotePath(this.notesDir, path + NOTE_EXT)) continue;
      const versions = await this.history.versions(path);
      if (versions.length) orphans.push({ path, modified: versions[0]!.time, versions: versions.length });
    }
    orphans.sort((a, b) => b.modified - a.modified);
    return { entries, orphans, keepMs: (await readSettings(this.dataDir)).binKeepMs };
  }

  /** The versions of a note in the bin, newest first. */
  binVersions(id: string, path: string): Promise<Version[]> {
    return this.bin.versions(id, path);
  }

  /** One version of a note in the bin, or null. */
  async binReadVersion(id: string, path: string, version: string): Promise<string | null> {
    const folder = this.bin.noteFolder(id, path);
    if (!folder || !validVersionId(version)) return null;
    return Bun.file(join(folder, version))
      .text()
      .catch(() => null);
  }

  /**
   * Where a deleted note at `rawPath` can be found again (Requirements: 47): the newest bin entry
   * holding it, or its history when it was removed outside Helium Notes; null when neither.
   */
  async binFind(rawPath: string): Promise<{ id: string } | { orphan: true } | null> {
    const wanted = rawPath.toLowerCase();
    for (const entry of await this.bin.list()) {
      if (entry.notes.some((n) => n.path.toLowerCase() === wanted)) return { id: entry.id };
    }
    const path = await this.historyPath(rawPath);
    if (path === null || (await resolveNotePath(this.notesDir, path + NOTE_EXT))) return null;
    return (await this.history.versions(path)).length ? { orphan: true } : null;
  }

  /** Where a file in the bin is on disk, or null. */
  async binFilePath(id: string, path: string): Promise<string | null> {
    const file = this.bin.file(id, path);
    return file && (await stat(file).catch(() => null))?.isFile() ? file : null;
  }

  /** Deletes a bin entry for good, a note's history with it; logged with what it held and `by`, who asked. */
  async binDelete(id: string, by = "unknown"): Promise<{ ok: true } | Failure<"not_found">> {
    return this.queue.run(async () => {
      const entry = await this.bin.read(id);
      if (!(await this.bin.remove(id))) return { ok: false, error: "not_found" } as const;
      this.log(`Deleted for good from the bin: ${entry ? describeBinEntry(entry) : id}, ${by}`);
      return { ok: true } as const;
    });
  }

  /**
   * Restores a bin entry (Requirements: 47): its note and files back at their paths (`only`: just
   * those paths), their folders created again, the note's history back in place. A path taken by
   * the same content needs nothing; taken by anything else, it needs a choice in `choices`
   * (keyed by the entry's path): `keep` numbers the restored one (and the restored note's links to
   * a numbered file are rewritten), `replace` puts the current one in the bin first. Without
   * every choice needed, nothing is done and the clashes come back. `warnings`: restored files
   * that notes linking by name now reach instead of another file of that name.
   */
  async restore(
    id: string,
    choices: Record<string, ClashChoice> = {},
    only?: string[],
    source: Source = UNKNOWN_SOURCE,
  ): Promise<
    | { ok: true; notes: { from: string; to: string }[]; files: { from: string; to: string }[]; warnings: { path: string; notes: number }[] }
    | Failure<"not_found">
    | Failure<"clash", { clashes: Clash[] }>
  > {
    const { notesDir, index, md } = this;
    return this.queue.run(async () => {
      const entry = await this.bin.read(id);
      if (!entry) return { ok: false, error: "not_found" } as const;
      const wanted = (path: string) => !only || only.includes(path);
      // Its own keys only: a file named `constructor` has no choice made by being an object's member.
      const choice = (path: string) => (Object.hasOwn(choices, path) ? choices[path] : undefined);
      await index.rescan().catch(() => {});
      const clashes: Clash[] = [];

      type FilePlan = { from: string; at: string; spelt: string; existing: string | null; action: "move" | "drop" | "keep" | "replace" };
      const files: FilePlan[] = [];
      for (const f of entry.files.filter((f) => wanted(f.path))) {
        const at = this.bin.file(id, f.path)!;
        const spelt = await matchFolders(notesDir, f.path);
        const existing = await resolveNotePath(notesDir, spelt);
        if (!existing) files.push({ from: f.path, at, spelt, existing, action: "move" });
        else if (await sameBytes(existing, at)) files.push({ from: f.path, at, spelt, existing, action: "drop" });
        else if (choice(f.path)) files.push({ from: f.path, at, spelt, existing, action: choice(f.path)! });
        else clashes.push({ path: f.path, kind: "file", links: index.fileUsers(spelt).length });
      }

      type NotePlan = { from: string; folder: string; content: string; spelt: string; existing: string | null; action: "write" | "drop" | "keep" | "replace" };
      const notes: NotePlan[] = [];
      for (const n of entry.notes.filter((n) => wanted(n.path))) {
        const folder = this.bin.noteFolder(id, n.path)!;
        const [newest] = await this.bin.versions(id, n.path);
        const content = newest ? await this.binReadVersion(id, n.path, newest.id) : null;
        if (content === null) continue;
        const spelt = await matchNote(notesDir, n.path);
        const existing = await resolveNotePath(notesDir, spelt + NOTE_EXT);
        const current = existing ? await Bun.file(existing).text() : null;
        if (!existing) notes.push({ from: n.path, folder, content, spelt, existing, action: "write" });
        else if (current === content) notes.push({ from: n.path, folder, content, spelt, existing, action: "drop" });
        else if (choice(n.path)) notes.push({ from: n.path, folder, content, spelt, existing, action: choice(n.path)! });
        else clashes.push({ path: n.path, kind: "note", links: index.backlinks(spelt).length });
      }
      if (clashes.length) return { ok: false, error: "clash", clashes } as const;

      // What notes linking by name reach now, for every name a restored file has.
      const names = new Set(files.map((f) => baseName(f.spelt)));
      const reachedBefore = new Map<string, Set<string>>();
      for (const file of index.allFiles()) {
        if (!names.has(baseName(file))) continue;
        for (const user of index.fileUsers(file)) reachedBefore.set(user, (reachedBefore.get(user) ?? new Set()).add(file));
      }

      // The ones there now that are replaced go to a bin entry of their own.
      let replaced: string | null = null;
      const replacedEntry = async () => (replaced ??= await this.bin.create(source.name));
      for (const f of files) if (f.action === "replace") await this.binFile(await replacedEntry(), f.spelt, f.existing!);
      for (const n of notes) {
        if (n.action !== "replace") continue;
        await this.binNote(await replacedEntry(), n.spelt, n.existing!, await Bun.file(n.existing!).text());
      }

      const restoredFiles: { from: string; to: string }[] = [];
      for (const f of files) {
        if (f.action === "drop") {
          await rm(f.at, { force: true });
          restoredFiles.push({ from: f.from, to: f.spelt });
          continue;
        }
        let to = f.spelt;
        if (f.action === "keep") to = await this.freeName(f.spelt, (p) => resolveNotePath(notesDir, p));
        const target = await resolveWritablePath(notesDir, to);
        if (!target) continue;
        await moveFile(f.at, target);
        restoredFiles.push({ from: f.from, to });
      }
      await index.rescan().catch(() => {});

      const restoredNotes: { from: string; to: string }[] = [];
      for (const n of notes) {
        if (n.action === "drop") {
          await this.history.adopt(n.spelt, n.folder);
          restoredNotes.push({ from: n.from, to: n.spelt });
          continue;
        }
        const to = n.action === "keep" ? (await this.freeName(n.spelt + NOTE_EXT, (p) => resolveNotePath(notesDir, p))).slice(0, -NOTE_EXT.length) : n.spelt;
        // Its links to files restored under another name reach them.
        let text = n.content;
        for (const f of restoredFiles) {
          if (f.to === f.from || f.to === (files.find((p) => p.from === f.from)?.spelt ?? f.from)) continue;
          const all = index.allFiles();
          const lines = new Set(extractNote(md, text, to).links.map((l) => l.line));
          text = rewriteFileLinks(text, to, lines, files.find((p) => p.from === f.from)!.spelt, f.to, all.filter((x) => x !== f.to), all) ?? text;
        }
        const target = await resolveWritablePath(notesDir, to + NOTE_EXT);
        if (!target) continue;
        await writeAtomically(target, text);
        await this.history.adopt(to, n.folder);
        this.history.close(to);
        await this.versioned(to, () => this.history.record(to, text, source));
        restoredNotes.push({ from: n.from, to });
      }
      await this.bin.removeIfEmpty(id);
      await index.rescan().catch(() => {});

      const warnings: { path: string; notes: number }[] = [];
      const restoredNotePaths = new Set(restoredNotes.map((n) => n.to));
      for (const f of restoredFiles) {
        const taken = index.fileUsers(f.to).filter((u) => !restoredNotePaths.has(u) && [...(reachedBefore.get(u) ?? [])].some((x) => x !== f.to));
        if (taken.length) warnings.push({ path: f.to, notes: taken.length });
      }
      return { ok: true, notes: restoredNotes, files: restoredFiles, warnings } as const;
    });
  }

  /** The first of `path`, `path 2`, `path 3`… (numbered before the extension) that `exists` does not find. */
  private async freeName(path: string, exists: (path: string) => Promise<string | null>): Promise<string> {
    const slash = path.lastIndexOf("/");
    for (let n = 2; ; n++) {
      const candidate = path.slice(0, slash + 1) + numberedName(path.slice(slash + 1), n);
      if (!(await exists(candidate))) return candidate;
    }
  }

  /** Restores a note from a history with no note at its path: its latest version written back. */
  async restoreOrphan(rawPath: string, source: Source = UNKNOWN_SOURCE): Promise<{ ok: true; path: string; version: string } | Failure<"not_found" | "exists" | "invalid_path">> {
    const path = await this.historyPath(rawPath);
    if (path === null) return { ok: false, error: "invalid_path" } as const;
    return this.queue.run(async () => {
      if (await resolveNotePath(this.notesDir, path + NOTE_EXT)) return { ok: false, error: "exists" } as const;
      const [newest] = await this.history.versions(path);
      const content = newest ? await this.history.read(path, newest.id) : null;
      if (content === null) return { ok: false, error: "not_found" } as const;
      const target = await resolveWritablePath(this.notesDir, path + NOTE_EXT);
      if (!target) return { ok: false, error: "invalid_path" } as const;
      await writeAtomically(target, content);
      await this.versioned(path, () => this.history.record(path, content, source));
      await this.index.update(path, content).catch(() => {});
      return { ok: true, path, version: noteVersion(content) } as const;
    });
  }

  /** Deletes for good a history with no note at its path; logged with `by`, who asked. */
  async deleteOrphan(rawPath: string, by = "unknown"): Promise<{ ok: true } | Failure<"not_found" | "exists">> {
    const path = await this.historyPath(rawPath);
    if (path === null) return { ok: false, error: "not_found" } as const;
    return this.queue.run(async () => {
      if (await resolveNotePath(this.notesDir, path + NOTE_EXT)) return { ok: false, error: "exists" } as const;
      const versions = (await this.history.versions(path)).length;
      if (!versions) return { ok: false, error: "not_found" } as const;
      await this.history.remove(path);
      this.log(`Deleted for good from the bin: the history of ${path} (removed outside Helium Notes, ${versions} version${versions === 1 ? "" : "s"}), ${by}`);
      return { ok: true } as const;
    });
  }

  /**
   * Thins the history out and empties the bin of what is older than `bin.keep-days`, in the
   * queue (decisions.md, "Note history and the bin"). Run once a day, and soon after start.
   */
  async maintain(): Promise<void> {
    await this.queue.run(async () => {
      try {
        await this.history.thin(async (path) => (await resolveNotePath(this.notesDir, path + NOTE_EXT)) !== null);
        for (const entry of await this.bin.expire((await readSettings(this.dataDir)).binKeepMs)) {
          this.log(`Deleted for good from the bin, after bin.keep-days: ${describeBinEntry(entry)}`);
        }
      } catch (err) {
        this.log(`History and bin upkeep failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  /** Where any file in the notes folder is on disk (a note with its `.md`), or null when refused. */
  file(path: string): Promise<string | null> {
    return resolveNotePath(this.notesDir, path);
  }

  /**
   * Searches with the full query syntax (query.ts): the notes, tasks and files matching, best
   * first or in `sort` order, at most `limit` of each kind (1 to MAX_SEARCH_LIMIT). Refused with
   * the query's error code (`notes_and_tasks` for notes and tasks asked at once). In relevance
   * order, journal entries come after the other notes (config.yaml read again, as for Today).
   */
  async search(q: string, limit: number, sort: Sort = "relevance") {
    const n = Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_SEARCH_LIMIT);
    const { journalFolder } = await readSettings(this.dataDir);
    try {
      return { ok: true, ...this.index.search(parseQuery(q), n, new Date(), sort, journalFolder) } as const;
    } catch (err) {
      if (err instanceof QueryError) return { ok: false, error: err.code } as const;
      throw err;
    }
  }

  /** The places of the notes (or tasks) a query finds, for a Map widget (search-index.ts `places`). */
  async places(q: string, limit: number) {
    const n = Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_PLACES);
    const { journalFolder } = await readSettings(this.dataDir);
    try {
      return { ok: true, ...this.index.places(parseQuery(q), n, new Date(), journalFolder) } as const;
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
  private async moveAttachment(path: string, to: string, source: Source = UNKNOWN_SOURCE): Promise<{ updated: string[] } | { error: "not_found" | "invalid_name" | "exists" }> {
    const { notesDir, index, md } = this;
    const sourceFile = isNoteName(path) ? null : await resolveNotePath(notesDir, path);
    if (!sourceFile) return { error: "not_found" };
    if (to === path) return { updated: [] };
    const target = await resolveWritablePath(notesDir, to);
    if (!target) return { error: "invalid_name" };
    const sameFile = (await realpath(target).catch(() => null)) === sourceFile;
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

    await moveFile(sourceFile, target);
    if (!sameFile) await removeEmptyFolders(notesDir, sourceFile);
    this.renamed("file", path, to, source);
    const updated: string[] = [];
    for (const [p, text] of writes) {
      const file = await resolveNotePath(notesDir, p + NOTE_EXT);
      if (!file) continue;
      await this.writeLinks(p, file, text, source);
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
    source: Source = UNKNOWN_SOURCE,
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
        result = await this.moveAttachment(file, to, source);
        if (!("error" in result) || result.error !== "exists") break;
      }
      if (to === file || !result || "error" in result) continue;
      moved.push({ from: file, to });
      for (const p of result.updated) if (p !== note) updated.add(p);
    }
    return { moved, updated: [...updated].sort((a, b) => a.localeCompare(b)) };
  }
}

/** The last segment of a path. */
/** What a bin entry holds, for the log: its notes and files by path, and who deleted it when. */
function describeBinEntry(entry: BinEntry): string {
  const items = [...entry.notes.map((n) => n.path), ...entry.files.map((f) => f.path)];
  const shown = items.length > 10 ? [...items.slice(0, 10), `${items.length - 10} more`] : items;
  return `${shown.join(", ") || "nothing"} (deleted ${new Date(entry.time).toISOString()} by ${entry.source})`;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Whether two files hold the same bytes. */
async function sameBytes(a: string, b: string): Promise<boolean> {
  const [x, y] = [Bun.file(a), Bun.file(b)];
  if (x.size !== y.size) return false;
  return Buffer.from(await x.arrayBuffer()).equals(Buffer.from(await y.arrayBuffer()));
}

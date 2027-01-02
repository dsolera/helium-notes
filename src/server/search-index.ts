import { Database } from "bun:sqlite";
import { existsSync, rmSync, watch, type FSWatcher } from "node:fs";
import { dirname, join } from "node:path";
import { noteFolder, noteName, wikilinkPath, resolveEmbed, resolveEmbedNote, resolveWikilink, resolveWikilinkFile } from "../shared/links";
import { createParser, extractNote } from "../shared/markdown-parse";
import { choosesTasks, leaves, LINK_FILTERS, type Comparison, type Sort, type Term } from "../shared/query";
import { parseLocation, type Location, type Place } from "../shared/location";
import { parseDate, parseNumber, relativeDate } from "../shared/values";
import { DEFAULT_IGNORE, ignoreTest, readIgnoreTest, type IgnoreTest } from "./settings";
import { HOME_PATH } from "../shared/home";
import { MAX_NOTE_BYTES, NOTE_EXT, walkNotesFolder, type NoteFile } from "./note-files";
import { NOTES_DIR } from "./storage";
import type { TaskState } from "../shared/task-state";

/** The index file in the data volume. Deletable at any time: it is rebuilt from the notes. */
export const INDEX_FILE = ".index.db";

/**
 * Deletes the index files (`helium reindex`). Only deletes, so it is safe to run as any user,
 * also while the server runs: the server notices at the next search or backlinks request (or
 * re-scan) and rebuilds the index as its own user.
 */
export function deleteIndexFiles(dataDir: string): boolean {
  const file = join(dataDir, INDEX_FILE);
  const existed = existsSync(file);
  for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
  return existed;
}

/** A link by name as stored, to be resolved again (`id` its rowid, `path` its note). */
type LinkRow = { id: number; path: string; kind: string; target: string; embed: string | null; wiki: number };

/** How long the index is written before requests waiting are answered. */
const WRITE_SLICE_MS = 40;

/** Bumped whenever the schema or what is extracted changes: an index of another version is rebuilt. */
export const SCHEMA_VERSION = 23;

/** The schema. */
export const SCHEMA = `
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,   -- relative to notes/, with /, without .md
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,      -- name, lowercased
    folder TEXT NOT NULL,
    mtime REAL NOT NULL,         -- compared with the file to notice changes
    size INTEGER NOT NULL,
    text_lines TEXT NOT NULL DEFAULT '' -- for each line of notes_fts.body, its source line (comma-separated)
  );
  CREATE INDEX notes_name_key ON notes(name_key);

  CREATE VIRTUAL TABLE notes_fts USING fts5(
    name, path, body, hidden,    -- rowid = notes.id; body: the note as plain text, hidden:
                                 -- image and link addresses, searched but never shown (extractNote)
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '2 3'
  );

  -- Attachments: every file in the notes folder that is not a note (Requirements: 2, 22, 30).
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,   -- relative to notes/, with /, with its extension
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,      -- name, lowercased
    folder TEXT NOT NULL,
    mtime REAL NOT NULL,
    size INTEGER NOT NULL
  );

  CREATE VIRTUAL TABLE files_fts USING fts5(
    name, folder,                -- rowid = files.id; words split at - _ . and the like
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '2 3'
  );

  CREATE TABLE links (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,          -- 'wiki' (by name to a note: [[note]], or ![[note]]), 'md' (relative link to a note) or 'file' (link, image, embed, or wikilink to a file)
    target TEXT NOT NULL,        -- wiki: as written, resolved when asked; md, file: the resolved path
    embed TEXT,                  -- an embed (![[file]], ![[note]]) or a file linked by name ([[file]]): as written, re-resolved when files or notes come and go
    wiki INTEGER NOT NULL,       -- 1 for a wikilink ('wiki' to a note, 'file' while it reaches a file, [[report.pdf]]), 0 for an embed or any other link
    target_key TEXT NOT NULL,    -- the target's last segment, lowercased: what backlinks look up
    line INTEGER NOT NULL,       -- from 0
    context TEXT NOT NULL        -- that line as plain text, shown under backlinks
  );
  CREATE INDEX links_target_key ON links(target_key);
  CREATE INDEX links_file ON links(target) WHERE kind = 'file';
  CREATE INDEX links_note ON links(note_id);
  CREATE INDEX links_embed ON links(note_id) WHERE embed IS NOT NULL;

  CREATE TABLE tags (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,           -- lowercased, without #
    line INTEGER NOT NULL,
    context TEXT NOT NULL        -- that line as plain text: the snippet of a search by tag
  );
  CREATE INDEX tags_tag ON tags(tag);
  CREATE INDEX tags_note ON tags(note_id);

  -- [name: value] (Requirements: 19–21).
  CREATE TABLE attributes (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    line INTEGER NOT NULL,
    item_line INTEGER,           -- the list item's first line (= tasks.line), or NULL for the note
    name TEXT NOT NULL,          -- lowercased
    value TEXT NOT NULL,         -- as written
    value_key TEXT NOT NULL,     -- lowercased: what text comparisons use
    value_date TEXT,             -- YYYY-MM-DD or YYYY-MM-DD HH:MM when the value is a date (values.ts)
    value_num REAL,              -- when the value is a number
    value_lat REAL,              -- a location's latitude and longitude, in degrees (location.ts)
    value_lon REAL,
    context TEXT NOT NULL        -- its line as plain text: the snippet of a search by attribute
  );
  CREATE INDEX attributes_name ON attributes(name, value_key);
  CREATE INDEX attributes_date ON attributes(name, value_date);
  CREATE INDEX attributes_num ON attributes(name, value_num);
  CREATE INDEX attributes_lat ON attributes(name, value_lat);
  CREATE INDEX attributes_note ON attributes(note_id, item_line);

  -- GFM task-list items (- [ ] text).
  CREATE TABLE tasks (
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    line INTEGER NOT NULL,       -- the item's first line
    parent_line INTEGER,         -- the task it is nested in
    text TEXT NOT NULL,          -- plain text, without its attributes
    state TEXT NOT NULL,         -- open, doing, done or cancelled (shared/task-state.ts)
    due TEXT                     -- its own [due: …] as a date, or NULL
  );
  CREATE INDEX tasks_note ON tasks(note_id);
  CREATE INDEX tasks_due ON tasks(state, due);
`;

/** The task states each `is:` value selects (SQL). `is:open` includes those in progress. */
const STATES_OF = {
  open: "'open', 'doing'",
  doing: "'doing'",
  done: "'done'",
  cancelled: "'cancelled'",
} as const;

/** Marks around the matching words in a snippet (private-use characters, never in notes in practice). */
export const MARK_START = "";
export const MARK_END = "";

const CONTEXT_CHARS = 200;
const SNIPPET_TOKENS = 14;
/** A journal entry's name in SQL (shared/journal.ts's `isEntryName`, without checking the date exists). */
const ENTRY_GLOB = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]";

export interface SearchResult {
  path: string;
  name: string;
  folder: string;
  /** Text around the first match, matching words between MARK_START and MARK_END. */
  snippet: string;
  /** The source line (from 0) of the first match, to open the note there; null for the top. */
  line: number | null;
  /** When the file last changed, in milliseconds since 1970. */
  modified: number;
}

/** An attachment found by its name or folder. */
export interface FileResult {
  /** Inside the notes folder, with its extension. */
  path: string;
  name: string;
  folder: string;
  /** The name, matching words between MARK_START and MARK_END. */
  marked: string;
  /** The notes that show it or link to it. */
  usedIn: { path: string; name: string }[];
}

/** A task found by `is:task`, `is:open`, `is:done` and the like. */
export interface TaskResult {
  /** Its note. */
  path: string;
  name: string;
  folder: string;
  /** The task's first line in the note. */
  line: number;
  /** Its text, without attributes, matching words between MARK_START and MARK_END. */
  text: string;
  state: TaskState;
  /** Its own due date (YYYY-MM-DD, or with a time), or null. */
  due: string | null;
  /** Its own `[repeat: …]` as written, or null (shared/repeat.ts reads it). */
  repeat: string | null;
}

/**
 * What a search finds: notes, then attachments; or, for `is:task` and the like, tasks only.
 * `more`, `moreFiles` and `moreTasks` say whether there are others.
 */
export interface SearchResults {
  results: SearchResult[];
  more: boolean;
  files: FileResult[];
  moreFiles: boolean;
  tasks: TaskResult[];
  moreTasks: boolean;
}

/** An attachment in the attachment manager (Requirements: 30), with the notes using it. */
export interface Attachment {
  /** Inside the notes folder, with its extension. */
  path: string;
  name: string;
  folder: string;
  size: number;
  /** When the file last changed, in milliseconds since 1970. */
  modified: number;
  /** The notes that show it or link to it, by path. */
  usedIn: { path: string; name: string; folder: string }[];
}

/** A file that notes link to or show, but that is not in the notes folder (Requirements: 30). */
export interface MissingFile {
  /** Where the links point, inside the notes folder, with its extension. */
  path: string;
  name: string;
  folder: string;
  /** The notes linking to it, each with the line (from 0) of its first such link. */
  usedIn: { path: string; name: string; folder: string; line: number }[];
}

/** A tag (lowercased, as indexed) and how many notes have it or a tag nested under it. */
export interface TagCount {
  tag: string;
  notes: number;
}

/**
 * Searches to try on the empty search page, taken from the notes themselves (null where there is
 * nothing to take yet): a word and a two-word phrase common in note names, the most used tag and
 * the next one (not nested in it, nor it in this one), the most common attribute value. Each as
 * it is typed in the search box.
 */
export interface SearchExamples {
  word: string | null;
  phrase: string | null;
  tag: string | null;
  otherTag: string | null;
  attribute: string | null;
}

/**
 * An attribute name (lowercased) with how many notes have it, and its most common text values
 * (not dates, numbers or places) with theirs, most used first: for search suggestions.
 */
export interface AttributeNames {
  name: string;
  notes: number;
  values: { value: string; notes: number }[];
}

/** Open tasks due by a day (Requirements: 21, the due dot): before it, and on it. */
export interface DueCounts {
  overdue: number;
  today: number;
}

export interface Backlink {
  path: string;
  name: string;
  folder: string;
  /** Line of the linking note (from 0) holding the first link, and that line's text. */
  line: number;
  context: string;
}

export interface IndexOptions {
  /** Watch the notes folder for changes made outside Helium Notes. Default true. */
  watch?: boolean;
  /** Re-scan this often anyway, in case the watcher missed something. Default 5 minutes; 0 for never. */
  rescanMs?: number;
  /** Wait after a change before re-scanning, so a burst of changes is one scan. */
  debounceMs?: number;
  log?: (message: string) => void;
}

/**
 * The search index (Requirements: 1, 3, 14, 22–24): a SQLite database with FTS5, built from the
 * notes and never their source of truth.
 *
 * - Built (or brought up to date) in the background when opened.
 * - Updated at once when Helium Notes saves a note (`update`).
 * - Brought up to date after changes made elsewhere: a watcher on the notes folder triggers a
 *   re-scan, and a re-scan also runs every few minutes. A re-scan walks the folder and compares
 *   each file's modification time and size with the index; only changed files are read.
 * - Deleted and rebuilt when its file is missing, unreadable or of another schema version.
 */
export class NoteIndex {
  private db: Database;
  private readonly file: string;
  private readonly dataDir: string;
  private readonly notesDir: string;
  /** Names skipped in the notes folder, from config.yaml, read again at every scan. */
  private ignored: IgnoreTest = ignoreTest(DEFAULT_IGNORE);
  private readonly md = createParser();
  private readonly log: (message: string) => void;
  private watcher: FSWatcher | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private closed = false;
  private paths: string[] | null = null;
  private filePaths: string[] | null = null;
  private built = false;
  /** Of the database open now: its count of changes starts again with each. */
  private opened = "";
  /** Resolves once the first scan is done. */
  readonly ready: Promise<void>;

  constructor(dataDir: string, options: IndexOptions = {}) {
    this.file = join(dataDir, INDEX_FILE);
    this.dataDir = dataDir;
    this.notesDir = join(dataDir, NOTES_DIR);
    this.log = options.log ?? console.log;
    this.db = this.open();
    const started = performance.now();
    this.ready = this.rescan().then(() => {
      this.log(`Index: ${this.count()} notes, up to date in ${Math.round(performance.now() - started)} ms`);
    });
    if (options.watch ?? true) this.startWatching(options.debounceMs ?? 300);
    const every = options.rescanMs ?? 5 * 60 * 1000;
    if (every > 0) {
      const timer = setInterval(() => void this.rescan(), every);
      timer.unref();
      this.timers.push(timer);
    }
  }

  /**
   * Whether the index is being built, after start-up or after it was deleted: search results
   * and backlinks may be incomplete.
   */
  get indexing(): boolean {
    return !this.built;
  }

  close(): void {
    this.closed = true;
    this.watcher?.close();
    for (const t of this.timers) clearInterval(t);
    if (this.debounce) clearTimeout(this.debounce);
    this.db.close();
  }

  // --- Keeping the index current ------------------------------------------------------------

  /** Opens the index file, or deletes and recreates it if it cannot be used. */
  private open(): Database {
    try {
      const db = this.connect();
      const { user_version: version } = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
      if (version === SCHEMA_VERSION) return db;
      db.close();
      if (version !== 0) this.log(`Index: schema version ${version}, rebuilding for version ${SCHEMA_VERSION}`);
    } catch (err) {
      this.log(`Index: ${INDEX_FILE} cannot be used (${(err as Error).message}), rebuilding it`);
    }
    this.deleteFiles();
    const db = this.connect();
    db.transaction(() => {
      db.exec(SCHEMA);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    })();
    return db;
  }

  private connect(): Database {
    const db = new Database(this.file, { create: true, strict: true });
    db.exec("PRAGMA journal_mode = WAL");
    // Writes do not wait for the disk: what a power cut loses is indexed again at the next scan.
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
    this.opened = crypto.randomUUID().slice(0, 8);
    return db;
  }

  /**
   * Different after any change to the notes or files, by Helium Notes or found by a scan; it says
   * nothing else. SQLite counts the rows written, so nothing that writes can forget to say so.
   */
  changeNumber(): string {
    const { n } = this.db.query<{ n: number }, []>("SELECT total_changes() AS n").get()!;
    return `${this.opened}-${n}`;
  }

  private deleteFiles(): void {
    deleteIndexFiles(dirname(this.file));
  }

  /** Starts over with an empty index, for example after its file was deleted. */
  private reset(): void {
    try {
      this.db.close();
    } catch {
      // Closed already.
    }
    this.deleteFiles();
    this.db = this.open();
    this.paths = null;
    this.filePaths = null;
    this.built = false;
  }

  /**
   * Starts rebuilding at once if the index file was deleted (`helium reindex`), rather than
   * at the next change or periodic re-scan. One `stat` per request.
   */
  private noticeDeleted(): void {
    if (!this.closed && !existsSync(this.file)) void this.rescan();
  }

  private startWatching(debounceMs: number): void {
    try {
      this.watcher = watch(this.notesDir, { recursive: true }, (_event, filename) => {
        // Dot files and folders (.git, Helium Notes' own temporary files) and ignored names
        // (config.yaml, as of the last scan) are not notes.
        const name = filename?.toString();
        if (name && name.split(/[/\\]/).some(this.ignored)) return;
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          this.debounce = null;
          void this.rescan();
        }, debounceMs);
      });
      this.watcher.on("error", (err) => {
        this.log(`Index: watching the notes folder failed (${err.message}); changes are found by the periodic re-scan`);
        this.watcher?.close();
        this.watcher = null;
      });
    } catch (err) {
      this.log(`Index: cannot watch the notes folder (${(err as Error).message}); changes are found by the periodic re-scan`);
    }
  }

  /**
   * Brings the index up to date with the notes folder. Scans never overlap: a call during a
   * scan runs one more scan after it, which covers every change made meanwhile.
   */
  rescan(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          await this.scanOnce();
        } catch (err) {
          if (this.closed) return;
          this.log(`Index: re-scan failed (${(err as Error).message}), rebuilding the index`);
          this.reset();
          await this.scanOnce().catch((e) => this.log(`Index: rebuilding failed (${(e as Error).message})`));
        }
      } while (this.again && !this.closed);
      if (!this.closed) this.built = true;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async scanOnce(): Promise<void> {
    if (!existsSync(this.file)) {
      this.log(`Index: ${INDEX_FILE} was deleted, rebuilding it`);
      this.reset();
    }
    this.ignored = await readIgnoreTest(this.dataDir);
    const { notes: files, files: attachments } = await walkNotesFolder(this.notesDir, this.ignored);
    if (this.closed) return;
    this.scanFiles(attachments);
    const known = new Map(
      this.db
        .query<{ path: string; mtime: number; size: number }, []>("SELECT path, mtime, size FROM notes")
        .all()
        .map((r) => [r.path, r]),
    );
    const changed: NoteFile[] = [];
    for (const f of files) {
      const row = known.get(f.path);
      known.delete(f.path);
      if (!row || row.mtime !== f.mtime || row.size !== f.size) changed.push(f);
    }
    if (known.size) {
      const remove = this.db.prepare("DELETE FROM notes WHERE path = ?");
      const removeFts = this.db.prepare("DELETE FROM notes_fts WHERE rowid = (SELECT id FROM notes WHERE path = ?)");
      this.db.transaction(() => {
        for (const path of known.keys()) {
          removeFts.run(path);
          remove.run(path);
        }
        this.paths = null;
        this.resolveEmbeds();
      })();
    }
    // Read in batches, and written a slice of time at a time, each in one transaction: a large
    // first build stays quick, and requests are answered in between (one thread does it all).
    for (let i = 0; i < changed.length; i += 200) {
      const batch = await Promise.all(
        changed.slice(i, i + 200).map(async (f) => ({ file: f, content: await this.read(f) })),
      );
      for (let next = 0; next < batch.length; ) {
        if (this.closed) return;
        this.db.transaction(() => {
          const until = performance.now() + WRITE_SLICE_MS;
          do {
            const { file, content } = batch[next++]!;
            if (content !== null) this.write(file, content);
          } while (next < batch.length && performance.now() < until);
        })();
        await Bun.sleep(0);
      }
    }
    // Once, after them all, not after each slice: it looks at every embed. Also at the first scan,
    // as an earlier one may have been stopped before it.
    if (changed.length || !this.built) await this.resolveEmbedsInSlices();
  }

  /**
   * Brings the attachments up to date: only their names, folders, times and sizes are indexed.
   * When files came or went, embeds (`![[file]]`) are resolved again, since they find their
   * file by name.
   */
  private scanFiles(found: NoteFile[]): void {
    const known = new Map(
      this.db
        .query<{ id: number; path: string; mtime: number; size: number }, []>("SELECT id, path, mtime, size FROM files")
        .all()
        .map((r) => [r.path, r]),
    );
    const insert = this.db.prepare("INSERT INTO files (path, name, name_key, folder, mtime, size) VALUES (?, ?, ?, ?, ?, ?)");
    const insertFts = this.db.prepare("INSERT INTO files_fts (rowid, name, folder) VALUES (?, ?, ?)");
    const update = this.db.prepare("UPDATE files SET mtime = ?, size = ? WHERE id = ?");
    const remove = this.db.prepare("DELETE FROM files WHERE id = ?");
    const removeFts = this.db.prepare("DELETE FROM files_fts WHERE rowid = ?");
    let changed = false;
    this.db.transaction(() => {
      for (const f of found) {
        const row = known.get(f.path);
        known.delete(f.path);
        if (row) {
          if (row.mtime !== f.mtime || row.size !== f.size) update.run(f.mtime, f.size, row.id);
          continue;
        }
        const name = noteName(f.path);
        const folder = noteFolder(f.path);
        const id = Number(insert.run(f.path, name, name.toLowerCase(), folder, f.mtime, f.size).lastInsertRowid);
        insertFts.run(id, name, folder);
        changed = true;
      }
      for (const row of known.values()) {
        removeFts.run(row.id);
        remove.run(row.id);
        changed = true;
      }
      if (!changed) return;
      this.filePaths = null;
      // Links by name: those to a file, and wikilinks to a note named like a file, which a new
      // file may take over.
      const byName = this.db
        .query<LinkRow, []>(
          `SELECT l.rowid AS id, n.path, l.kind, l.target, l.embed, l.wiki FROM links l JOIN notes n ON n.id = l.note_id
           WHERE l.embed IS NOT NULL OR (l.kind = 'wiki' AND l.target_key IN (SELECT name_key FROM files))`,
        )
        .all();
      this.retarget(byName);
    })();
  }

  /** Resolves again the links by name in `rows`, writing those that now reach something else. */
  private retarget(rows: LinkRow[]): void {
    const update = this.db.prepare("UPDATE links SET kind = ?, target = ?, embed = ?, target_key = ? WHERE rowid = ?");
    for (const r of rows) {
      const next = this.byName(r.embed ?? r.target, r.path, r.wiki === 1);
      if (next.kind !== r.kind || next.target !== r.target) {
        update.run(next.kind, next.target, next.embed, noteName(next.target).toLowerCase(), r.id);
      }
    }
  }

  /**
   * Resolves again the embeds that reach no file, after notes were written or removed (in the
   * same transaction): one that names a note (`![[Note]]`) is a link to it while the note is there.
   */
  private resolveEmbeds(): void {
    this.retarget(
      this.db
        .query<LinkRow, []>(
          `SELECT l.rowid AS id, n.path, l.kind, l.target, l.embed, l.wiki FROM links l JOIN notes n ON n.id = l.note_id
           WHERE l.embed IS NOT NULL AND l.wiki = 0
             AND (l.kind = 'wiki' OR NOT EXISTS (SELECT 1 FROM files f WHERE f.path = l.target))`,
        )
        .all(),
    );
  }

  /** The same for a scan, answering requests in between: each slice asks for its links anew, as notes may change meanwhile. */
  private async resolveEmbedsInSlices(): Promise<void> {
    for (let last = 0; !this.closed; ) {
      const until = performance.now() + WRITE_SLICE_MS;
      let rows: LinkRow[] = [];
      this.db.transaction(() => {
        do {
          rows = this.db
            .query<LinkRow, { last: number }>(
              `SELECT l.rowid AS id, n.path, l.kind, l.target, l.embed, l.wiki FROM links l JOIN notes n ON n.id = l.note_id
               WHERE l.rowid > $last AND l.embed IS NOT NULL AND l.wiki = 0
                 AND (l.kind = 'wiki' OR NOT EXISTS (SELECT 1 FROM files f WHERE f.path = l.target))
               ORDER BY l.rowid LIMIT 50`,
            )
            .all({ last });
          this.retarget(rows);
          last = rows.at(-1)?.id ?? last;
        } while (rows.length && performance.now() < until);
      })();
      if (!rows.length) return;
      await Bun.sleep(0);
    }
  }

  /**
   * How a link by name is stored, from the files and notes there are now: an embed (`![[file]]`)
   * is a link to the file it resolves to, or to the note it names when no file has that name, or
   * else to a missing file; a wikilink (`wiki`) is one to the file it reaches
   * (`[[report.pdf]]`), or else a wikilink to a note, resolved when asked. Both keep the target as
   * written (`embed`, null for a wikilink to a note) to be resolved again when files or notes come and go.
   */
  private byName(written: string, from: string, wiki: boolean): { kind: string; target: string; embed: string | null } {
    if (!wiki) {
      const file = resolveEmbed(written, from, this.allFiles());
      const note = !file.exists && resolveEmbedNote(written, from, this.allFiles(), this.allPaths()).exists;
      // `![[#Heading]]` names no note: it is a link to this one.
      return note ? { kind: "wiki", target: wikilinkPath(written) || from, embed: written } : { kind: "file", target: file.path, embed: written };
    }
    const file = resolveWikilinkFile(written, from, this.allFiles());
    return file ? { kind: "file", target: file, embed: written } : { kind: "wiki", target: written, embed: null };
  }

  /** Every attachment's path (every file in the notes folder that is not a note), sorted. */
  allFiles(): string[] {
    this.filePaths ??= this.db
      .query<{ path: string }, []>("SELECT path FROM files")
      .all()
      .map((r) => r.path)
      .sort((a, b) => a.localeCompare(b));
    return this.filePaths;
  }

  private async read(f: NoteFile): Promise<string | null> {
    if (f.size > MAX_NOTE_BYTES) return ""; // Indexed by name only.
    return Bun.file(join(this.notesDir, f.path + NOTE_EXT))
      .text()
      .catch(() => null); // Gone meanwhile: the next scan removes it.
  }

  /**
   * Indexes one note at once, after Helium Notes has written it (`content` is what was written).
   * The watcher's scan that follows finds it up to date.
   */
  async update(path: string, content: string): Promise<void> {
    const info = await Bun.file(join(this.notesDir, path + NOTE_EXT))
      .stat()
      .catch(() => null);
    if (!info || this.closed) return;
    this.db.transaction(() => {
      this.write({ path, mtime: info.mtimeMs, size: info.size }, content);
      this.resolveEmbeds();
    })();
  }

  /** Writes one note's rows (inside a transaction, with resolveEmbeds after the last). */
  private write(f: NoteFile, content: string): void {
    const name = noteName(f.path);
    const existing = this.db.query<{ id: number }, [string]>("SELECT id FROM notes WHERE path = ?").get(f.path);
    let id: number;
    if (existing) {
      id = existing.id;
      this.db.run("UPDATE notes SET mtime = ?, size = ? WHERE id = ?", [f.mtime, f.size, id]);
      this.db.run("DELETE FROM notes_fts WHERE rowid = ?", [id]);
      this.db.run("DELETE FROM links WHERE note_id = ?", [id]);
      this.db.run("DELETE FROM tags WHERE note_id = ?", [id]);
      this.db.run("DELETE FROM attributes WHERE note_id = ?", [id]);
      this.db.run("DELETE FROM tasks WHERE note_id = ?", [id]);
    } else {
      id = Number(
        this.db.run("INSERT INTO notes (path, name, name_key, folder, mtime, size) VALUES (?, ?, ?, ?, ?, ?)", [
          f.path,
          name,
          name.toLowerCase(),
          noteFolder(f.path),
          f.mtime,
          f.size,
        ]).lastInsertRowid,
      );
      this.paths = null;
    }
    // The text as it reads in view mode, so snippets show no Markdown syntax.
    const { text, textLines, hidden, links, tags, attributes, tasks } = extractNote(this.md, content, f.path);
    this.db.run("UPDATE notes SET text_lines = ? WHERE id = ?", [textLines.join(","), id]);
    this.db.run("INSERT INTO notes_fts (rowid, name, path, body, hidden) VALUES (?, ?, ?, ?, ?)", [
      id,
      name,
      f.path,
      text,
      hidden,
    ]);
    const addLink = this.db.prepare(
      "INSERT INTO links (note_id, kind, target, embed, wiki, target_key, line, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const l of links) {
      // An embed is taken as a file here: resolveEmbeds, once every note is written, finds those that name a note.
      const r = l.kind === "embed" ? { kind: "file", target: resolveEmbed(l.target, f.path, this.allFiles()).path, embed: l.target } : l.kind === "wiki" ? this.byName(l.target, f.path, true) : null;
      const { kind, target, embed } = r ?? { kind: l.kind, target: l.target, embed: null };
      const wiki = l.kind === "wiki" ? 1 : 0;
      addLink.run(id, kind, target, embed, wiki, noteName(target).toLowerCase(), l.line, l.context.slice(0, CONTEXT_CHARS));
    }
    const addTag = this.db.prepare("INSERT INTO tags (note_id, tag, line, context) VALUES (?, ?, ?, ?)");
    for (const t of tags) addTag.run(id, t.tag, t.line, t.context.slice(0, CONTEXT_CHARS));
    const addAttribute = this.db.prepare(
      `INSERT INTO attributes (note_id, line, item_line, name, value, value_key, value_date, value_num, value_lat, value_lon, context)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const a of attributes) {
      const place = a.name === "location" ? parseLocation(a.value) : null;
      addAttribute.run(
        id,
        a.line,
        a.itemLine,
        a.name,
        a.value,
        a.value.toLowerCase(),
        parseDate(a.value),
        parseNumber(a.value),
        place?.lat ?? null,
        place?.lon ?? null,
        a.context.slice(0, CONTEXT_CHARS),
      );
    }
    const addTask = this.db.prepare("INSERT INTO tasks (note_id, line, parent_line, text, state, due) VALUES (?, ?, ?, ?, ?, ?)");
    for (const t of tasks) addTask.run(id, t.line, t.parentLine, t.text, t.state, t.due);
  }

  // --- Reading --------------------------------------------------------------------------------

  private count(): number {
    return this.db.query<{ n: number }, []>("SELECT count(*) AS n FROM notes").get()!.n;
  }

  /** Every indexed note's path. */
  allPaths(): string[] {
    this.paths ??= this.db
      .query<{ path: string }, []>("SELECT path FROM notes")
      .all()
      .map((r) => r.path)
      .sort((a, b) => a.localeCompare(b)); // As the note listing sorts.
    return this.paths;
  }

  /** Every attachment, with the notes using it, by path (Requirements: 30). */
  attachments(): Attachment[] {
    this.noticeDeleted();
    const files = this.db
      .query<{ path: string; name: string; folder: string; size: number; mtime: number }, []>("SELECT path, name, folder, size, mtime FROM files")
      .all();
    const uses = this.db
      .query<{ target: string; path: string; name: string; folder: string }, []>(
        `SELECT DISTINCT l.target, n.path, n.name, n.folder FROM links l JOIN notes n ON n.id = l.note_id WHERE l.kind = 'file'`,
      )
      .all();
    const byFile = new Map<string, Attachment["usedIn"]>();
    for (const u of uses) byFile.set(u.target, [...(byFile.get(u.target) ?? []), { path: u.path, name: u.name, folder: u.folder }]);
    const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
    return files
      .map((f) => ({
        path: f.path,
        name: f.name,
        folder: f.folder,
        size: f.size,
        modified: Math.round(f.mtime),
        usedIn: (byFile.get(f.path) ?? []).sort(byPath),
      }))
      .sort(byPath);
  }

  /** How many files notes link to or show are not there: the count on the menu's Attachments row. */
  missingFileCount(): number {
    this.noticeDeleted();
    const row = this.db
      .query<{ n: number }, []>(
        `SELECT COUNT(DISTINCT l.target) AS n FROM links l JOIN notes n ON n.id = l.note_id
         WHERE l.kind = 'file' AND NOT EXISTS (SELECT 1 FROM files f WHERE f.path = l.target)`,
      )
      .get();
    return row?.n ?? 0;
  }

  /** Every file that notes link to or show but that is not there, with those notes (Requirements: 30). */
  missingFiles(): MissingFile[] {
    this.noticeDeleted();
    const rows = this.db
      .query<{ target: string; path: string; name: string; folder: string; line: number }, []>(
        `SELECT l.target, n.path, n.name, n.folder, min(l.line) AS line FROM links l JOIN notes n ON n.id = l.note_id
         WHERE l.kind = 'file' AND NOT EXISTS (SELECT 1 FROM files f WHERE f.path = l.target)
         GROUP BY l.target, n.id`,
      )
      .all();
    const byFile = new Map<string, MissingFile>();
    for (const r of rows) {
      let file = byFile.get(r.target);
      if (!file) byFile.set(r.target, (file = { path: r.target, name: noteName(r.target), folder: noteFolder(r.target), usedIn: [] }));
      file.usedIn.push({ path: r.path, name: r.name, folder: r.folder, line: r.line });
    }
    const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
    for (const f of byFile.values()) f.usedIn.sort(byPath);
    return [...byFile.values()].sort(byPath);
  }

  /**
   * Wikilinks to notes that do not exist (`is:unresolved`), resolved as the client does
   * (resolveWikilink): a name alone exists when a note has that name, in any case; with a folder,
   * when a note's path is it or ends with it. Of one note when `noteId` is given. Names are
   * compared in SQL through the indexed `name_key`; only links with a folder are checked here.
   */
  private unresolvedLinks(noteId?: number): { note_id: number; target: string; line: number; context: string }[] {
    type Row = { note_id: number; target: string; line: number; context: string; candidates: string | null };
    const rows = this.db
      .query<Row, number[]>(
        `SELECT l.note_id, l.target, l.line, l.context,
           CASE WHEN instr(l.target, '/') > 0
             THEN (SELECT group_concat(m.path, char(10)) FROM notes m WHERE m.name_key = l.target_key) END AS candidates
         FROM links l
         WHERE l.kind = 'wiki' ${noteId === undefined ? "" : "AND l.note_id = ?"}
           AND (instr(l.target, '/') > 0 OR NOT EXISTS (SELECT 1 FROM notes m WHERE m.name_key = l.target_key))
         ORDER BY l.note_id, l.line`,
      )
      .all(...(noteId === undefined ? [] : [noteId]));
    return rows.filter((r) => {
      if (!r.target.includes("/")) return true;
      const t = r.target.toLowerCase();
      return !(r.candidates ?? "").split("\n").some((p) => p && (p.toLowerCase() === t || p.toLowerCase().endsWith("/" + t)));
    });
  }

  /** The SQL condition that `column` (a note id) has, or lacks, a broken or unresolved link. */
  private linkCondition(t: IsTerm, column: string): { sql: string; params: string[] } {
    const op = t.negated ? "NOT IN" : "IN";
    if (t.what === "tagged") return { sql: `${column} ${op} (SELECT note_id FROM tags)`, params: [] };
    if (t.what === "broken") return { sql: `${column} ${op} (SELECT l.note_id FROM links l WHERE ${BROKEN_LINK})`, params: [] };
    const ids = [...new Set(this.unresolvedLinks().map((r) => r.note_id))];
    return { sql: `${column} ${op} (SELECT value FROM json_each(?))`, params: [JSON.stringify(ids)] };
  }

  /** For a note found by `is:broken` or `is:unresolved` alone: the line of its first such link, with its target. */
  private linkSnippet(id: number, what: string): Found {
    if (what === "tagged") {
      // `is:tagged` alone: the note's first tag, as `#tag` alone shows.
      const first = this.db.query<{ tag: string }, [number]>("SELECT tag FROM tags WHERE note_id = ? ORDER BY line LIMIT 1").get(id);
      return first ? this.tagSnippet(id, first.tag) : { text: "", line: null };
    }
    const row =
      what === "broken"
        ? this.db
            .query<{ target: string; line: number; context: string }, [number]>(
              `SELECT l.target, l.line, l.context FROM links l WHERE l.note_id = ? AND ${BROKEN_LINK} ORDER BY l.line LIMIT 1`,
            )
            .get(id)
        : this.unresolvedLinks(id)[0];
    if (!row) return { text: "", line: null };
    // The line as it reads, then where the link points (an image's line may show no text at all).
    const target = MARK_START + row.target + MARK_END;
    return { text: row.context ? `${row.context} → ${target}` : target, line: row.line };
  }

  /** The notes with a link to the file at `path` (an image, a link or an embed): those to rewrite when it moves. */
  fileUsers(path: string): string[] {
    return this.db
      .query<{ path: string }, [string]>(
        "SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.note_id WHERE l.kind = 'file' AND l.target = ?",
      )
      .all(path)
      .map((r) => r.path);
  }

  /**
   * The notes with a link by the name of `path` (an attachment's new path), an embed or a
   * wikilink to a file: a file taking that name may take the link over from the file it reached
   * (rename.ts).
   */
  embedCandidates(path: string): string[] {
    return this.db
      .query<{ path: string }, [string]>(
        "SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.note_id WHERE l.embed IS NOT NULL AND l.target_key = ?",
      )
      .all(noteName(path).toLowerCase())
      .map((r) => r.path);
  }

  /**
   * The notes that may have to change when a note is renamed from `from` to `to`: those with a
   * wikilink by either name (to the note, or one a new shared name could take over) or a
   * relative link to it. A superset: rename.ts checks each link with the resolution rules.
   */
  linkCandidates(from: string, to: string): string[] {
    return this.db
      .query<{ path: string }, [string, string, string]>(
        `SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.note_id
         WHERE (l.kind = 'wiki' AND l.target_key IN (?, ?)) OR (l.kind = 'md' AND l.target = ?)`,
      )
      .all(noteName(from).toLowerCase(), noteName(to).toLowerCase(), from)
      .map((r) => r.path);
  }

  /**
   * Every tag with the number of notes that have it (Requirements: 27, the Tags widget). A
   * nested tag counts for its parents too: `#garden/veg` makes `garden` and `garden/veg` both
   * listed, and a note with both counts once for `garden`. Ordered by tag.
   */
  tagCounts(): TagCount[] {
    this.noticeDeleted();
    const notes = new Map<string, Set<number>>();
    for (const { note_id, tag } of this.db.query<{ note_id: number; tag: string }, []>("SELECT DISTINCT note_id, tag FROM tags").iterate()) {
      const parts = tag.split("/");
      for (let k = 1; k <= parts.length; k++) {
        const key = parts.slice(0, k).join("/");
        let set = notes.get(key);
        if (!set) notes.set(key, (set = new Set()));
        set.add(note_id);
      }
    }
    return [...notes].map(([tag, set]) => ({ tag, notes: set.size })).sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  }

  /**
   * Every attribute name in the notes, most used first (then by name), each with its most
   * common text values, at most `perName` (search suggestions, Requirements: 23).
   */
  attributeNames(perName = 10): AttributeNames[] {
    this.noticeDeleted();
    const names = this.db
      .query<{ name: string; notes: number }, []>(
        "SELECT name, count(DISTINCT note_id) AS notes FROM attributes GROUP BY name ORDER BY notes DESC, name",
      )
      .all();
    const values = this.db.query<{ value: string; notes: number }, [string, number]>(
      `SELECT min(value) AS value, count(DISTINCT note_id) AS notes FROM attributes
       WHERE name = ? AND value_date IS NULL AND value_num IS NULL AND value_lat IS NULL AND value_key != ''
       GROUP BY value_key ORDER BY notes DESC, value_key LIMIT ?`,
    );
    return names.map((n) => ({ ...n, values: values.all(n.name, perName) }));
  }

  /**
   * Searches to try, from what the notes hold (SearchExamples). Home and date-named notes give
   * no word or phrase; a phrase is two words in a row of a note's name, of three letters or more
   * each; attributes with a meaning of their own (`due`, `done`, `repeat`) or a date or number
   * for a value are left to the fixed examples about tasks. Ties go to the first by name, so the
   * page stays the same.
   */
  searchExamples(): SearchExamples {
    this.noticeDeleted();
    const notes = this.db.query<{ path: string; name: string; folder: string }, []>("SELECT path, name, folder FROM notes").all();
    const quote = (text: string) => (/[\s"]/.test(text) ? `"${text.replaceAll('"', "")}"` : text);
    const top = (counts: Map<string, number>) =>
      [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    const dated = (name: string) => /^\d{4}[-/]\d{2}[-/]\d{2}/.test(name);

    const words = new Map<string, number>();
    const phrases = new Map<string, number>();
    const add = (counts: Map<string, number>, items: Iterable<string>) => {
      for (const item of new Set(items)) counts.set(item, (counts.get(item) ?? 0) + 1);
    };
    for (const n of notes) {
      if (n.path === HOME_PATH || dated(n.name)) continue;
      const tokens = n.name.toLowerCase().match(/\p{L}+/gu) ?? [];
      add(words, tokens.filter((w) => w.length >= 4));
      add(phrases, tokens.slice(1).flatMap((w, i) => (w.length >= 3 && tokens[i]!.length >= 3 ? [`${tokens[i]} ${w}`] : [])));
    }
    const phrase = top(phrases);

    const tags = new Map(this.tagCounts().map((t) => [t.tag, t.notes]));

    const row = this.db
      .query<{ name: string; value: string }, []>(
        `SELECT name, value FROM attributes
         WHERE name NOT IN ('due', 'done', 'repeat', 'location') AND value_date IS NULL AND value_num IS NULL AND value_key != ''
         GROUP BY name, value_key ORDER BY count(DISTINCT note_id) DESC, name, value_key LIMIT 1`,
      )
      .get();
    const attribute = row && /^\p{L}[\p{L}\p{N}_-]*$/u.test(row.name) ? `${row.name}:${quote(row.value)}` : null;

    const tag = top(tags);
    // For `#a OR #b`: the most used tag apart from it, neither under it nor above it.
    if (tag !== null) for (const t of tags.keys()) if (t === tag || t.startsWith(tag + "/") || tag.startsWith(t + "/")) tags.delete(t);
    const other = tag === null ? null : top(tags);
    return {
      word: top(words),
      phrase: phrase === null ? null : `"${phrase}"`,
      tag: tag === null ? null : `#${tag}`,
      otherTag: other === null ? null : `#${other}`,
      attribute,
    };
  }

  /**
   * How many open tasks are overdue and due today at `now` (`YYYY-MM-DD HH:MM`, the device's,
   * which the client sends; or a date alone, before any of its times), as they are coloured
   * (values.ts, `dueState`): one with a time is overdue from then on. Tasks only: a note's own
   * due date is not counted.
   */
  dueCounts(now: string): DueCounts {
    this.noticeDeleted();
    const row = this.db
      .query<{ overdue: number | null; today: number | null }, { now: string; today: string }>(
        `SELECT SUM(past) AS overdue, SUM(NOT past) AS today FROM (
           SELECT substr(due, 1, 10) < $today OR (length(due) > 10 AND due <= $now) AS past
           FROM tasks WHERE state IN ('open', 'doing') AND due IS NOT NULL AND substr(due, 1, 10) <= $today)`,
      )
      .get({ now, today: now.slice(0, 10) });
    return { overdue: row?.overdue ?? 0, today: row?.today ?? 0 };
  }

  /** When the next open task of the day of `now` becomes overdue, as `YYYY-MM-DD HH:MM`; null when none does before midnight. */
  nextOverdue(now: string): string | null {
    return this.db
      .query<{ due: string | null }, { now: string; today: string }>(
        `SELECT MIN(due) AS due FROM tasks
         WHERE state IN ('open', 'doing') AND length(due) > 10 AND due > $now AND substr(due, 1, 10) = $today`,
      )
      .get({ now, today: now.slice(0, 10) })!.due;
  }

  /**
   * The open tasks overdue or due on `today`, earliest first, at most `limit`: their text, for the
   * notification of tasks due (push.ts). The same tasks as `dueCounts`.
   */
  dueTasks(today: string, limit: number): { text: string; due: string }[] {
    this.noticeDeleted();
    return this.db
      .query<{ text: string; due: string }, [string, number]>(
        `SELECT text, substr(due, 1, 10) AS due FROM tasks
         WHERE state IN ('open', 'doing') AND due IS NOT NULL AND substr(due, 1, 10) <= ?
         ORDER BY due, text LIMIT ?`,
      )
      .all(today, limit);
  }

  /**
   * The open tasks with a due time (`[due: 2026-12-15 14:30]`) after `after` and up to `upTo`
   * (both `YYYY-MM-DD HH:MM`), earliest first, at most `limit`: for their reminders (push.ts).
   */
  timedTasks(after: string, upTo: string, limit: number): { text: string; due: string; path: string; name: string; line: number }[] {
    this.noticeDeleted();
    return this.db
      .query<{ text: string; due: string; path: string; name: string; line: number }, [string, string, number]>(
        `SELECT t.text, t.due, n.path, n.name, t.line FROM tasks t JOIN notes n ON n.id = t.note_id
         WHERE t.state IN ('open', 'doing') AND length(t.due) = 16 AND t.due > ? AND t.due <= ?
         ORDER BY t.due, n.path, t.line LIMIT ?`,
      )
      .all(after, upTo, limit);
  }

  /**
   * The notes linking to `path`, through wikilinks (resolved with the same rules as the client,
   * against the notes that exist now) or relative Markdown links. One entry per linking note,
   * with its first link; the note's links to itself are left out.
   */
  backlinks(path: string): Backlink[] {
    this.noticeDeleted();
    const rows = this.db
      .query<
        { path: string; name: string; folder: string; kind: string; target: string; line: number; context: string },
        [string]
      >(
        `SELECT n.path, n.name, n.folder, l.kind, l.target, l.line, l.context
         FROM links l JOIN notes n ON n.id = l.note_id
         WHERE l.target_key = ? ORDER BY l.line`,
      )
      .all(noteName(path).toLowerCase());
    const all = this.allPaths();
    const found = new Map<string, Backlink>();
    for (const r of rows) {
      if (r.path === path || found.has(r.path) || r.kind === "file") continue;
      const target = r.kind === "md" ? r.target : resolveWikilink(r.target, r.path, all);
      const hit = typeof target === "string" ? target === path : target.exists && target.path === path;
      if (hit) found.set(r.path, { path: r.path, name: r.name, folder: r.folder, line: r.line, context: r.context });
    }
    return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * What a `links-to:` or `linked-from:` value names, as a wikilink from the top of the notes
   * folder would reach it: an attachment (`report.pdf`), else a note, by name or path; null
   * when nothing has that name.
   */
  private linkTarget(value: string): { kind: "note" | "file"; path: string } | null {
    if (!value.trim()) return null;
    const file = resolveWikilinkFile(value, "", this.allFiles());
    if (file) return { kind: "file", path: file };
    const note = resolveWikilink(value, "", this.allPaths());
    return note.exists ? { kind: "note", path: note.path } : null;
  }

  /**
   * What the note at `path` links to, existing notes and files, each once, itself left out:
   * through wikilinks (resolved as the client does), relative links, images and embeds.
   */
  linkedFrom(path: string): { notes: string[]; files: string[] } {
    this.noticeDeleted();
    const rows = this.db
      .query<{ kind: string; target: string }, [string]>(
        "SELECT l.kind, l.target FROM links l JOIN notes n ON n.id = l.note_id WHERE n.path = ? ORDER BY l.line",
      )
      .all(path);
    const all = this.allPaths();
    const existing = new Set(all);
    const files = new Set(this.allFiles());
    const notes = new Set<string>();
    const linked = new Set<string>();
    for (const r of rows) {
      if (r.kind === "file") {
        if (files.has(r.target)) linked.add(r.target);
        continue;
      }
      const target = r.kind === "md" ? r.target : resolveWikilink(r.target, path, all);
      const to = typeof target === "string" ? (existing.has(target) ? target : null) : target.exists ? target.path : null;
      if (to && to !== path) notes.add(to);
    }
    return { notes: [...notes], files: [...linked] };
  }

  /** The ids of the notes linking to `target` (a note, or a file by its path). */
  private linkingIds(target: { kind: "note" | "file"; path: string }): number[] {
    if (target.kind === "file") {
      return this.db
        .query<{ note_id: number }, [string]>("SELECT DISTINCT note_id FROM links WHERE kind = 'file' AND target = ?")
        .all(target.path)
        .map((r) => r.note_id);
    }
    const paths = this.backlinks(target.path).map((b) => b.path);
    if (!paths.length) return [];
    return this.db
      .query<{ id: number }, [string]>("SELECT id FROM notes WHERE path IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(paths))
      .map((r) => r.id);
  }

  /**
   * `links-to:` on a note id `idColumn`, or `linked-from:` on a note path `pathColumn`: in (or,
   * left out, not in) the notes linking to the target, or linked from it. A target that is not
   * there matches no note.
   */
  private linksCondition(t: LinksTerm, idColumn: string, pathColumn: string): Cond {
    const op = t.negated ? "NOT IN" : "IN";
    const target = this.linkTarget(t.target);
    if (t.direction === "to") {
      const ids = target ? this.linkingIds(target) : [];
      return { sql: `${idColumn} ${op} (SELECT value FROM json_each(?))`, params: [JSON.stringify(ids)] };
    }
    const paths = target?.kind === "note" ? this.linkedFrom(target.path).notes : [];
    return { sql: `${pathColumn} ${op} (SELECT value FROM json_each(?))`, params: [JSON.stringify(paths)] };
  }

  /**
   * `in:` on a note path `pathColumn` (a note's own, or its tasks'): the note the value names, as
   * a wikilink from the top of the notes folder would. A name that reaches nothing matches no note.
   */
  private inCondition(t: InTerm, pathColumn: string): Cond {
    const note = t.note ? resolveWikilink(t.note, "", this.allPaths()) : null;
    if (!note?.exists) return { sql: t.negated ? "1" : "0", params: [] };
    return { sql: `${pathColumn} ${t.negated ? "!=" : "="} ?`, params: [note.path] };
  }

  /** `linked-from:` on a file `f`: the files the target note links to (or, left out, the others). */
  private linkedFilesCondition(t: LinksTerm): Cond {
    const target = this.linkTarget(t.target);
    const paths = target?.kind === "note" ? this.linkedFrom(target.path).files : [];
    return { sql: `f.path ${t.negated ? "NOT IN" : "IN"} (SELECT value FROM json_each(?))`, params: [JSON.stringify(paths)] };
  }

  /**
   * For a note found by `links-to:`: the line of its first link to the target, as backlinks show
   * it, with the target's name marked when the line shows it. Null when it has none.
   */
  private linkToSnippet(id: number, value: string): Found | null {
    const target = this.linkTarget(value);
    if (!target) return null;
    const row = this.db.query<{ path: string }, [number]>("SELECT path FROM notes WHERE id = ?").get(id);
    if (!row) return null;
    let found: { line: number; context: string } | undefined;
    if (target.kind === "file") {
      found =
        this.db
          .query<{ line: number; context: string }, [number, string]>(
            "SELECT line, context FROM links WHERE note_id = ? AND kind = 'file' AND target = ? ORDER BY line LIMIT 1",
          )
          .get(id, target.path) ?? undefined;
    } else {
      const all = this.allPaths();
      const rows = this.db
        .query<{ kind: string; target: string; line: number; context: string }, [number, string]>(
          "SELECT kind, target, line, context FROM links WHERE note_id = ? AND target_key = ? AND kind != 'file' ORDER BY line",
        )
        .all(id, noteName(target.path).toLowerCase());
      found = rows.find((r) => {
        const to = r.kind === "md" ? r.target : resolveWikilink(r.target, row.path, all);
        return typeof to === "string" ? to === target.path : to.exists && to.path === target.path;
      });
    }
    if (!found) return null;
    const name = noteName(target.path);
    const at = found.context.toLowerCase().indexOf(name.toLowerCase());
    const c = found.context;
    const text = at < 0 ? c : c.slice(0, at) + MARK_START + c.slice(at, at + name.length) + MARK_END + c.slice(at + name.length);
    return { text, line: found.line };
  }

  /**
   * What matches every term (see query.ts): notes, best first, and attachments by name; or, with
   * `is:task`, `is:open` or `is:done`, tasks. In notes, names count most, then folders, then the
   * text; a note whose name is exactly the query comes first. At most `limit` of each, and
   * whether there are more. `now` gives `today` in dates (the server's local date). In relevance
   * order, the entries of the journal in `journalFolder` (when on) come after the other notes. A
   * QueryError for a query asking for notes and tasks at once (`is:note OR is:open`).
   */
  search(terms: Term[], limit = 30, now = new Date(), sort: Sort = "relevance", journalFolder: string | null = null): SearchResults {
    this.noticeDeleted();
    const q = classify(terms);
    const none: SearchResults = { results: [], more: false, files: [], moreFiles: false, tasks: [], moreTasks: false };
    // A search finds notes and files, or tasks. `is:note` is every note; with `is:task` and the
    // like, tasks are searched and it is ignored. A `-` term leaves out what matches it, so
    // finds the rest: `-#garden` alone is every note without the tag and every file, `-is:done`
    // is every task not done (open, in progress, cancelled), `-is:note` every file, `-is:task` every note and file.
    // Inside `OR` and `( … )` too: `#garden OR is:open` is the open tasks and those of the notes
    // with the tag; there, `is:note` cannot go with tasks.
    const notes = q.is.filter((t) => t.what === "note");
    q.is = q.is.filter((t) => t.what !== "note");
    const inside = [...q.wordsOnly, ...q.compound].flatMap((t) => leaves(t));
    if (q.is.some(choosesTasks) || inside.some(choosesTasks)) {
      if (inside.some((t) => t.kind === "is" && t.what === "note")) throw new QueryError("notes_and_tasks");
      return { ...none, ...this.searchTasks(q, limit, now) };
    }
    const { positive, negative } = q;
    const filters = [...q.tags, ...q.attributes, ...q.has, ...q.links, ...q.linking, ...q.within];
    // What only notes can match: files have no tags, attributes or links of their own, but can
    // be linked to (`linked-from:`).
    const filtered = filters.some((t) => !t.negated && !(t.kind === "links" && t.direction === "from"));
    if (notes.some((t) => t.negated)) {
      // Files only. They have no tags or attributes: none has one, every one lacks it.
      if (notes.some((t) => !t.negated) || filtered) return none;
      return { ...none, ...this.filesResult(this.searchFiles(q, limit, sort)) };
    }
    // Nothing to search for: an empty query finds nothing.
    const grouped = q.wordsOnly.length + q.compound.length;
    if (!positive.length && !negative.length && !filters.length && !notes.length && !q.is.length && !q.folders.length && !grouped) return none;

    const where: string[] = [];
    const params: (string | number)[] = [];
    const add = (c: Cond) => {
      where.push(c.sql);
      params.push(...c.params);
    };
    // Words, and alternatives of words only (`garden OR plants`), in one full-text match: the
    // best match first and the snippet come from it.
    const match = [...positive.map(ftsTerm), ...q.wordsOnly.map(ftsExpression)];
    if (match.length) add({ sql: "notes_fts MATCH ?", params: [match.join(" AND ")] });
    if (negative.length) {
      add({ sql: "n.id NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)", params: [negative.map(ftsTerm).join(" OR ")] });
    }
    for (const t of [...q.tags, ...q.attributes, ...q.has, ...q.links, ...q.linking, ...q.folders, ...q.within, ...q.compound]) add(this.noteCondition(t, now));
    const exact = positive.map((t) => t.text).join(" ").toLowerCase();
    // Best match first only when there are words to match; by name otherwise. In relevance order
    // (the default), journal entries come after the other notes, silently: they flood results
    // and are rarely what is looked for; a note named exactly as the query still comes first.
    const orderParams: string[] = [];
    let entriesLast = "";
    if (sort === "relevance" && journalFolder) {
      entriesLast = `(n.folder = ? AND n.name GLOB '${ENTRY_GLOB}'), `;
      orderParams.push(journalFolder);
    }
    if (sort === "relevance" && match.length) orderParams.unshift(exact);
    const order =
      sort === "modified"
        ? "n.mtime DESC, n.path"
        : sort === "name"
          ? "n.name_key, n.path"
          : !match.length
            ? `${entriesLast}n.name_key, n.path`
            : `n.name_key = ? DESC, ${entriesLast}bm25(notes_fts, 10.0, 4.0, 1.0, 0.5), n.path`;
    const sql = match.length
      ? `SELECT n.id, n.path, n.name, n.folder, n.text_lines, n.mtime, notes_fts.body,
           snippet(notes_fts, 2, '${MARK_START}', '${MARK_END}', '…', ${SNIPPET_TOKENS}) AS snippet
         FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid
         WHERE ${where.join(" AND ")}
         ORDER BY ${order}
         LIMIT ?`
      : `SELECT n.id, n.path, n.name, n.folder, n.text_lines, n.mtime, NULL AS body, NULL AS snippet
         FROM notes n WHERE ${where.join(" AND ") || "1"}
         ORDER BY ${order} LIMIT ?`;
    params.push(...orderParams, limit + 1);

    let rows: {
      id: number;
      path: string;
      name: string;
      folder: string;
      text_lines: string;
      mtime: number;
      body: string | null;
      snippet: string | null;
    }[];
    try {
      rows = this.db.query<(typeof rows)[number], (string | number)[]>(sql).all(...params);
    } catch {
      return none; // A query FTS5 cannot run, despite the quoting.
    }
    const more = rows.length > limit;
    // The words the full-text match marks: every one searched, and each alternative.
    const marked = [...positive, ...q.wordsOnly.flatMap((t) => leaves(t)).filter(isText)];
    const results = rows.slice(0, limit).map((r) => {
      let found: Found;
      if (r.snippet === null) found = this.filterSnippet(r.id, q, now);
      else if (r.snippet.includes(MARK_START)) found = { text: r.snippet, line: firstMatchLine(r.body ?? "", r.text_lines, marked) };
      // Nothing marked: the text did not match, so the note was found by its name, or by the
      // name of a file it shows or links to (the hidden column): then that file's line and name.
      else found = this.fileSnippetOf(r.id, positive.length ? [positive] : marked.map((t) => [t])) ?? { text: r.snippet, line: null };
      return { path: r.path, name: r.name, folder: r.folder, snippet: tidy(found.text), line: found.line, modified: Math.round(r.mtime) };
    });
    // Files have only names: a search for a tag or attribute finds notes only, while every file
    // lacks one (`-#garden`). `is:note`: notes only. `folder:` narrows files as it does notes.
    const files = filtered || notes.length ? null : this.searchFiles(q, limit, sort);
    return { ...none, results, more, ...this.filesResult(files) };
  }

  /**
   * The places of what `terms` find, for a Map widget (Requirements: 67): every `location` in the
   * notes found, or, for a task search, each task's own, else its note's. With `near:` (on its
   * own, not in an `OR`), only the places within it. In the order of the search, then of the lines.
   */
  places(terms: Term[], limit: number, now = new Date(), journalFolder: string | null = null): { places: Place[]; morePlaces: boolean } {
    const found = this.search([...terms, { kind: "has", name: "location", negated: false }], MAX_PLACE_NOTES, now, "relevance", journalFolder);
    const near = classify(terms).attributes.flatMap((a) => (a.kind === "near" && !a.negated ? [nearCondition(a.place, a.radius)] : []));
    type Row = { line: number; lat: number; lon: number; inside: number };
    const located = (where: string) =>
      this.db.query<Row, (string | number)[]>(
        `SELECT a.line, a.value_lat AS lat, a.value_lon AS lon, (${near.map((c) => `(${c.sql})`).join(" AND ") || "1"}) AS inside
         FROM attributes a INDEXED BY attributes_note
         WHERE a.note_id = (SELECT id FROM notes WHERE path = ?) AND a.name = 'location' AND a.value_lat IS NOT NULL ${where} ORDER BY a.line`,
      );
    const params = near.flatMap((c) => c.params);
    const places: Place[] = [];
    const add = (rows: Row[], from: { path: string; name: string; folder: string }, task?: { line: number; text: string }) => {
      const lines = task ? null : this.lineTexts(from.path);
      for (const r of rows) {
        if (!r.inside) continue;
        places.push({ path: from.path, name: from.name, folder: from.folder, line: task?.line ?? r.line, text: task?.text ?? placeText(lines?.get(r.line) ?? ""), lat: r.lat, lon: r.lon });
      }
    };
    const inNote = located("");
    for (const note of found.results) {
      if (places.length > limit) break;
      add(inNote.all(...params, note.path), note);
    }
    const ofTask = located("AND a.item_line = ?");
    const ofNote = located("AND a.item_line IS NULL");
    for (const task of found.tasks) {
      if (places.length > limit) break;
      const own = ofTask.all(...params, task.path, task.line);
      add(own.length ? own : ofNote.all(...params, task.path), task, { line: task.line, text: unmarked(task.text) });
    }
    return { places: places.slice(0, limit), morePlaces: places.length > limit || found.more || found.moreTasks };
  }

  /** A note's plain text by source line (from 0), as the index keeps it: a table's row whole, its cells two spaces apart. */
  private lineTexts(path: string): Map<number, string> {
    const row = this.db
      .query<{ body: string; text_lines: string }, [string]>(
        "SELECT notes_fts.body, n.text_lines FROM notes n JOIN notes_fts ON notes_fts.rowid = n.id WHERE n.path = ?",
      )
      .get(path);
    if (!row?.text_lines) return new Map();
    const texts = row.body.split("\n");
    return new Map(row.text_lines.split(",").map((line, i) => [Number(line), texts[i] ?? ""]));
  }

  private filesResult(files: { files: FileResult[]; more: boolean } | null): Pick<SearchResults, "files" | "moreFiles"> {
    return { files: files?.files ?? [], moreFiles: files?.more ?? false };
  }

  /**
   * The SQL condition for one term (not a word: those are matched in full text) on a note `n`.
   * Attributes anywhere in the note: its own, or its list items' (every attribute pill links to
   * its search, so the note it is in must be found).
   */
  private noteCondition(t: Term, now: Date): Cond {
    const op = t.negated ? "NOT IN" : "IN";
    switch (t.kind) {
      case "word":
      case "phrase":
        return { sql: `n.id ${op} (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)`, params: [ftsTerm(t)] };
      case "tag": {
        const cond = tagCondition(t);
        return { sql: `n.id ${op} (SELECT note_id FROM tags WHERE ${cond.sql})`, params: cond.params };
      }
      case "attribute":
      case "near": {
        const a: AttributeTerm = t.kind === "near" ? { ...t, name: "location" } : t;
        if (a.kind === "attribute" && a.name === CHANGED) return changedCondition(a, now);
        const cond = attributeCondition(a, now);
        return { sql: `n.id ${op} (SELECT a.note_id FROM attributes a WHERE a.name = ? AND ${cond.sql})`, params: [a.name, ...cond.params] };
      }
      case "has":
        return { sql: `n.id ${op} (SELECT note_id FROM attributes WHERE name = ?)`, params: [t.name] };
      case "folder":
        return folderCondition(t, "n.folder");
      case "in":
        return this.inCondition(t, "n.path");
      case "links":
        return this.linksCondition(t, "n.id", "n.path");
      case "is":
        if (LINK_FILTERS.has(t.what)) return this.linkCondition(t, "n.id");
        // Every note is a note; none is a task (`-is:task`: every note).
        return { sql: (t.what === "note") !== t.negated ? "1" : "0", params: [] };
      case "any":
      case "all":
        return combine(t, (x) => this.noteCondition(x, now));
    }
  }

  /**
   * Tasks (`is:task`, `is:open`, `is:done`, `is:doing`, `is:cancelled`). Attribute terms match the task's own attributes
   * first; when the task has no attribute of that name, its note's: `is:task status:active`
   * finds the tasks of active notes. Except `due`: a task without its own due date has none.
   * Tags are the note's. Words match the task's text or its note's name or folder. Open tasks
   * (in progress too) first, then done, then cancelled, each by due date (none last), note and line.
   */
  private searchTasks(q: Classified, limit: number, now: Date): { tasks: TaskResult[]; moreTasks: boolean } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    const add = (c: Cond) => {
      where.push(c.sql);
      params.push(...c.params);
    };
    // Terms joined by `OR` or in parentheses: without words, in SQL; with words, checked on each
    // task below (`holds`), their other terms read from columns of their own.
    const checked = [...q.wordsOnly, ...q.compound.filter((t) => leaves(t).some(isText))];
    const plain = q.compound.filter((t) => !checked.includes(t));
    for (const t of [...q.is, ...q.tags, ...q.attributes, ...q.has, ...q.links, ...q.linking, ...q.folders, ...q.within, ...plain]) add(this.taskCondition(t, now));
    // A task matching every word has its note's text, name or folder matching them all: the
    // note's full-text index narrows the candidates before the exact check below.
    const match = [...q.positive.map(ftsTerm), ...q.wordsOnly.map(ftsExpression)];
    if (match.length) add({ sql: "t.note_id IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)", params: [match.join(" AND ")] });
    const columns = new Map<Term, string>();
    const select: string[] = [];
    const selectParams: (string | number)[] = [];
    for (const leaf of checked.flatMap(rawLeaves)) {
      if (isText(leaf)) continue;
      const cond = this.taskCondition(leaf, now);
      const name = `c${columns.size}`;
      columns.set(leaf, name);
      select.push(`, (${cond.sql}) AS ${name}`);
      selectParams.push(...cond.params);
    }
    type Row = {
      line: number;
      text: string;
      state: TaskState;
      due: string | null;
      repeat: string | null;
      path: string;
      name: string;
      folder: string;
      [column: string]: unknown;
    };
    const found = (text: string, t: TextTerm) => markTerms(text, [t]) !== null;
    const matches = (r: Row, t: TextTerm) => found(r.text, t) || found(r.name, t) || found(r.folder, t);
    const holds = (t: Term, r: Row): boolean => {
      if (t.kind === "any") return t.negated !== t.terms.some((x) => holds(x, r));
      if (t.kind === "all") return t.negated !== t.terms.every((x) => holds(x, r));
      if (t.kind === "word" || t.kind === "phrase") return t.negated ? !found(r.text, t) : matches(r, t);
      return Boolean(r[columns.get(t)!]);
    };
    const exact = (r: Row) =>
      q.positive.every((t) => matches(r, t)) && !q.negative.some((t) => found(r.text, t)) && checked.every((t) => holds(t, r));
    // Open first (in progress too), then done, then cancelled, by due date (none last), then by note and line. Without words, SQLite stops
    // after one more than `limit`; with words, rows are checked in that order until enough match.
    const words = q.positive.length > 0 || q.negative.length > 0 || checked.length > 0;
    const matching: Row[] = [];
    try {
      const query = this.db.query<Row, (string | number)[]>(
        `SELECT t.line, t.text, t.state, t.due, n.path, n.name, n.folder,
           (SELECT a.value FROM attributes a WHERE a.note_id = t.note_id AND a.item_line = t.line AND a.name = 'repeat'
            ORDER BY a.line LIMIT 1) AS repeat${select.join("")}
         FROM tasks t JOIN notes n ON n.id = t.note_id
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY t.state IN ('done', 'cancelled'), t.state = 'cancelled', t.due IS NULL, t.due, n.path COLLATE NOCASE, t.line
         ${words ? "" : `LIMIT ${limit + 1}`}`,
      );
      for (const row of query.iterate(...selectParams, ...params)) {
        if (!exact(row)) continue;
        matching.push(row);
        if (matching.length > limit) break;
      }
    } catch {
      return { tasks: [], moreTasks: false };
    }
    const marked = [...q.positive, ...checked.flatMap((t) => leaves(t)).filter(isText)];
    return {
      tasks: matching.slice(0, limit).map((r) => ({
        path: r.path,
        name: r.name,
        folder: r.folder,
        line: r.line,
        text: markTerms(r.text, marked.filter((t) => found(r.text, t))) ?? r.text,
        state: r.state,
        due: r.due,
        repeat: r.repeat,
      })),
      moreTasks: matching.length > limit,
    };
  }

  /** The SQL condition for one term on a task `t` of a note `n`; words are checked apart (searchTasks). */
  private taskCondition(t: Term, now: Date): Cond {
    switch (t.kind) {
      case "is":
        // `is:broken`, `is:unresolved`: the tasks of the notes with (or without) such links.
        if (LINK_FILTERS.has(t.what)) return this.linkCondition(t, "t.note_id");
        if (t.what === "task") return { sql: t.negated ? "0" : "1", params: [] };
        if (t.what === "note") throw new QueryError("notes_and_tasks");
        return { sql: `${t.negated ? "NOT " : ""}t.state IN (${STATES_OF[t.what as keyof typeof STATES_OF]})`, params: [] };
      case "tag": {
        const cond = tagCondition(t);
        return { sql: `t.note_id ${t.negated ? "NOT IN" : "IN"} (SELECT note_id FROM tags WHERE ${cond.sql})`, params: cond.params };
      }
      case "attribute":
      case "near":
      case "has":
        return taskAttributeCondition(t.kind === "near" ? { ...t, name: "location" } : t, now);
      case "folder":
        return folderCondition(t, "n.folder");
      case "in":
        return this.inCondition(t, "n.path");
      case "links":
        // The tasks of the notes linking (or linked to), as tags pick tasks by their note.
        return this.linksCondition(t, "t.note_id", "n.path");
      case "word":
      case "phrase":
        return { sql: "1", params: [] };
      case "any":
      case "all":
        return combine(t, (x) => this.taskCondition(x, now));
    }
  }

  /**
   * For a note found without words: the line with the tag, attribute or link searched, marked;
   * or, found by a term joined by `OR` or in parentheses, the line of the first one it has.
   */
  private filterSnippet(id: number, q: Classified, now: Date): Found {
    const tag = q.tags.find((t) => !t.negated);
    if (tag) return this.tagSnippet(id, tag.tags[0]!);
    const t = [...q.attributes, ...q.has].find((a) => !a.negated);
    if (t) return this.attributeSnippet(id, t, now) ?? NOTHING;
    const link = q.links.find((l) => !l.negated);
    if (link) return this.linkSnippet(id, link.what);
    const linking = q.linking.find((l) => !l.negated && l.direction === "to");
    if (linking) return this.linkToSnippet(id, linking.target) ?? NOTHING;
    for (const leaf of q.compound.flatMap((c) => leaves(c))) {
      const found = leaf.negated ? null : this.leafSnippet(id, leaf, now);
      if (found) return found;
    }
    return NOTHING;
  }

  /** The line where one term matches the note, marked; null when it does not (or has no line). */
  private leafSnippet(id: number, t: Term, now: Date): Found | null {
    const some = (found: Found) => (found.text || found.line !== null ? found : null);
    switch (t.kind) {
      case "tag":
        for (const tag of t.tags) {
          const found = some(this.tagSnippet(id, tag));
          if (found) return found;
        }
        return null;
      case "attribute":
      case "near":
      case "has":
        return this.attributeSnippet(id, t.kind === "near" ? { ...t, name: "location" } : t, now);
      case "is":
        return LINK_FILTERS.has(t.what) ? some(this.linkSnippet(id, t.what)) : null;
      case "links":
        return t.direction === "to" && !t.negated ? this.linkToSnippet(id, t.target) : null;
      case "word":
      case "phrase":
        return this.wordSnippet(id, t);
      default:
        return null;
    }
  }

  /** The first line of the note's attribute searched, the attribute marked; null when it has none. */
  private attributeSnippet(id: number, t: AttributeTerm | HasTerm, now: Date): Found | null {
    const cond = t.kind === "has" ? { sql: "1", params: [] } : attributeCondition(t, now);
    const row = this.db
      .query<{ context: string; name: string; value: string; line: number }, (string | number)[]>(
        // One note's attributes: without the hint, SQLite may pick the date index and go through
        // every matching date of every note, once per result (half a second for 5,000 notes).
        `SELECT a.context, a.name, a.value, a.line FROM attributes a INDEXED BY attributes_note
         WHERE a.note_id = ? AND a.name = ? AND ${cond.sql} ORDER BY a.line LIMIT 1`,
      )
      .get(id, t.name, ...cond.params);
    if (!row) return null;
    const shown = `${row.name}: ${row.value}`.toLowerCase();
    const at = row.context.toLowerCase().indexOf(shown);
    if (at < 0) return { text: row.context, line: row.line };
    const c = row.context;
    return { text: c.slice(0, at) + MARK_START + c.slice(at, at + shown.length) + MARK_END + c.slice(at + shown.length), line: row.line };
  }

  /** The first line of the note's text with a word or phrase, marked; null when only its name or folder has it. */
  private wordSnippet(id: number, t: TextTerm): Found | null {
    const row = this.db
      .query<{ body: string; text_lines: string }, [number]>(
        "SELECT notes_fts.body, n.text_lines FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid WHERE notes_fts.rowid = ?",
      )
      .get(id);
    if (!row) return null;
    const source = row.text_lines ? row.text_lines.split(",").map(Number) : [];
    const lines = row.body.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const marked = markTerms(lines[i]!, [t]);
      if (marked) return { text: around(marked), line: source[i] ?? null };
    }
    return null;
  }

  /**
   * Attachments whose name or folder has every word (Requirements: 22). A file whose name is
   * exactly the query, with or without its extension, comes first, then names before folders.
   * Terms joined by `OR` or in parentheses as a file reads them: by its name and folder.
   */
  private searchFiles(q: Classified, limit: number, sort: Sort = "relevance"): { files: FileResult[]; more: boolean } {
    const { positive, negative } = q;
    const where: string[] = [];
    const params: (string | number)[] = [];
    for (const t of [...q.folders, ...q.linking, ...q.compound]) {
      const cond = fileCondition(t, (x) => this.linkedFilesCondition(x));
      where.push(cond.sql);
      params.push(...cond.params);
    }
    const match = [...positive.map(ftsTerm), ...q.wordsOnly.map(ftsExpression)];
    if (match.length) {
      where.push("files_fts MATCH ?");
      params.push(match.join(" AND "));
    }
    if (negative.length) {
      where.push("f.id NOT IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)");
      params.push(negative.map(ftsTerm).join(" OR "));
    }
    // Without words (`-is:note`), every file: by name.
    const exact = positive.map((t) => t.text).join(" ").toLowerCase();
    const order =
      sort === "modified"
        ? "f.mtime DESC, f.path"
        : sort === "name" || !match.length
          ? "f.name_key, f.path"
          : "(f.name_key = ? OR substr(f.name_key, 1, ?) = ?) DESC, bm25(files_fts, 10.0, 2.0), f.path";
    if (order.includes("?")) params.push(exact, exact.length + 1, exact + ".");
    params.push(limit + 1);
    let rows: { path: string; name: string; folder: string; marked: string }[];
    try {
      rows = this.db
        .query<(typeof rows)[number], (string | number)[]>(
          match.length
            ? `SELECT f.path, f.name, f.folder, highlight(files_fts, 0, '${MARK_START}', '${MARK_END}') AS marked
               FROM files_fts JOIN files f ON f.id = files_fts.rowid
               WHERE ${where.join(" AND ")}
               ORDER BY ${order}
               LIMIT ?`
            : `SELECT f.path, f.name, f.folder, f.name AS marked
               FROM files f WHERE ${where.join(" AND ") || "1"}
               ORDER BY ${order}
               LIMIT ?`,
        )
        .all(...params);
    } catch {
      return { files: [], more: false };
    }
    const usedIn = this.db.query<{ path: string; name: string }, [string]>(
      `SELECT DISTINCT n.path, n.name FROM links l JOIN notes n ON n.id = l.note_id
       WHERE l.kind = 'file' AND l.target = ? ORDER BY n.path`,
    );
    return {
      files: rows.slice(0, limit).map((r) => ({ ...r, usedIn: usedIn.all(r.path).sort((a, b) => a.path.localeCompare(b.path)) })),
      more: rows.length > limit,
    };
  }

  /**
   * For a note found by the name of a file it uses: the line with the first image or link whose
   * file name has every term, then the file name with the matching words marked
   * (`Hills at sunset · ⟨hills-at-sunset⟩.png`). Null when no file name matches (for example a
   * note found by the address of a web link, which is not a file).
   */
  private fileSnippetOf(id: number, alternatives: TextTerm[][]): Found | null {
    for (const terms of alternatives) {
      const found = this.fileSnippet(id, terms);
      if (found) return found;
    }
    return null;
  }

  /** fileSnippet for one set of terms, all of them in the file's name. */
  private fileSnippet(id: number, terms: TextTerm[]): Found | null {
    const links = this.db
      .query<{ target: string; context: string; line: number }, [number]>(
        "SELECT target, context, line FROM links WHERE note_id = ? AND kind = 'file' ORDER BY line",
      )
      .all(id);
    for (const { target, context, line } of links) {
      const name = target.slice(target.lastIndexOf("/") + 1);
      const marked = markTerms(name, terms);
      if (marked) return { text: context ? `${context} · ${marked}` : marked, line };
    }
    return null;
  }

  /** For a search by tag only: the line with the tag, the tag marked. */
  private tagSnippet(id: number, tag: string): Found {
    const row = this.db
      .query<{ context: string; line: number }, [number, string, number, string]>(
        `SELECT context, line FROM tags WHERE note_id = ? AND ${TAG_MATCH} ORDER BY line LIMIT 1`,
      )
      .get(id, tag, tag.length + 1, tag + "/");
    if (!row) return { text: "", line: null };
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const text = row.context.replace(new RegExp(`#${escaped}(?![\\p{L}\\p{N}_])`, "iu"), (m) => MARK_START + m + MARK_END);
    return { text, line: row.line };
  }
}

/** The words of a text as FTS5's `unicode61` tokenizer sees them: letters and digits, lowercased, without accents. */
function words(text: string): { word: string; start: number; end: number }[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    word: m[0].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/**
 * `text` with the words of every term marked, as FTS5 would match them (a word term's last word
 * as a prefix), or null when a term is not in it.
 */
function markTerms(text: string, terms: TextTerm[]): string | null {
  const inText = words(text);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    const wanted = words(term.text).map((w) => w.word);
    if (!wanted.length) continue;
    let found = false;
    for (let i = 0; i + wanted.length <= inText.length && !found; i++) {
      found = wanted.every((w, j) => {
        const have = inText[i + j]!.word;
        return j === wanted.length - 1 && term.kind === "word" ? have.startsWith(w) : have === w;
      });
      if (found) ranges.push([inText[i]!.start, inText[i + wanted.length - 1]!.end]);
    }
    if (!found) return null;
  }
  let out = "";
  let at = 0;
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start < at) continue; // Overlapping terms: marked once.
    out += text.slice(at, start) + MARK_START + text.slice(start, end) + MARK_END;
    at = end;
  }
  return out + text.slice(at);
}

/** A snippet, and the source line (from 0) it comes from, or null when it has none. */
type Found = { text: string; line: number | null };

/** No snippet: the note opens at the top. */
const NOTHING: Found = { text: "", line: null };

/**
 * A marked line shortened around its first mark when longer than a snippet usually is, with an
 * ellipsis where it was cut.
 */
function around(marked: string): string {
  if (marked.length <= CONTEXT_CHARS) return marked;
  const start = Math.max(0, marked.indexOf(MARK_START) - 40);
  const end = Math.max(start + CONTEXT_CHARS, marked.indexOf(MARK_END, start) + 1);
  return (start > 0 ? "…" : "") + marked.slice(start, end) + (end < marked.length ? "…" : "");
}

/**
 * The source line of a note's first match: the first line of its plain text (`body`, with
 * `textLines` from the index) holding every term, or failing that, any of them. Null when none
 * does (a phrase broken across lines, or a match in the note's name only).
 */
function firstMatchLine(body: string, textLines: string, terms: TextTerm[]): number | null {
  if (!terms.length || !textLines) return null;
  const lines = body.split("\n");
  const source = textLines.split(",").map(Number);
  const at = (test: (text: string) => boolean) => {
    const i = lines.findIndex(test);
    return i < 0 ? null : (source[i] ?? null);
  };
  return at((l) => markTerms(l, terms) !== null) ?? at((l) => terms.some((t) => markTerms(l, [t]) !== null));
}

type TextTerm = Extract<Term, { kind: "word" | "phrase" }>;
type TagTerm = Extract<Term, { kind: "tag" }>;
/** `name:value`, or `near:`, which is a condition on the `location` attribute. */
type AttributeTerm = Extract<Term, { kind: "attribute" }> | (Extract<Term, { kind: "near" }> & { name: "location" });
type HasTerm = Extract<Term, { kind: "has" }>;
type IsTerm = Extract<Term, { kind: "is" }>;
type FolderTerm = Extract<Term, { kind: "folder" }>;
type LinksTerm = Extract<Term, { kind: "links" }>;
type InTerm = Extract<Term, { kind: "in" }>;
type GroupTerm = Extract<Term, { kind: "any" | "all" }>;

/** A query's terms by kind; words and phrases without letters or digits are dropped (FTS5 would find nothing). */
interface Classified {
  positive: TextTerm[];
  negative: TextTerm[];
  tags: TagTerm[];
  attributes: AttributeTerm[];
  has: HasTerm[];
  /** `is:task`, `is:open`, `is:done`, `is:note`: what is searched. */
  is: IsTerm[];
  /** `is:broken`, `is:unresolved`: filters on the notes' links. */
  links: IsTerm[];
  /** `folder:path`: notes, files and tasks by where they are. */
  folders: FolderTerm[];
  /** `links-to:`, `linked-from:`: notes (and files) by the links between them. */
  linking: LinksTerm[];
  /** `in:`: one note, or its tasks. */
  within: InTerm[];
  /** Alternatives and groups of words only, none left out (`garden OR plants`): part of the full-text match. */
  wordsOnly: GroupTerm[];
  /** The other terms joined by `OR`, and groups left out (`-(#garden is:done)`). */
  compound: GroupTerm[];
}

function classify(input: Term[]): Classified {
  // A group not left out is the same as its terms: `(#garden is:open) #work`.
  const flat = (t: Term): Term[] => (t.kind === "all" && !t.negated ? t.terms.flatMap(flat) : [t]);
  const terms = input.flatMap((t) => {
    const s = simplify(t);
    return s ? flat(s) : [];
  });
  const groups = terms.filter((t): t is GroupTerm => t.kind === "any" || t.kind === "all");
  return {
    positive: terms.filter((t): t is TextTerm => isText(t) && !t.negated),
    negative: terms.filter((t): t is TextTerm => isText(t) && t.negated),
    tags: terms.filter((t): t is TagTerm => t.kind === "tag"),
    attributes: terms.flatMap((t): AttributeTerm[] =>
      t.kind === "attribute" ? [t] : t.kind === "near" ? [{ ...t, name: "location" }] : [],
    ),
    has: terms.filter((t): t is HasTerm => t.kind === "has"),
    is: terms.filter((t): t is IsTerm => t.kind === "is" && !LINK_FILTERS.has(t.what)),
    links: terms.filter((t): t is IsTerm => t.kind === "is" && LINK_FILTERS.has(t.what)),
    folders: terms.filter((t): t is FolderTerm => t.kind === "folder"),
    linking: terms.filter((t): t is LinksTerm => t.kind === "links"),
    within: terms.filter((t): t is InTerm => t.kind === "in"),
    wordsOnly: groups.filter(wordsOnly),
    compound: groups.filter((t) => !wordsOnly(t)),
  };
}

/**
 * A term without the words that have no letters or digits (dropped, as on their own), and a
 * group or alternatives left with one term as that term; null when nothing is left.
 */
function simplify(t: Term): Term | null {
  if (t.kind === "word" || t.kind === "phrase") return hasWord(t.text) ? t : null;
  if (t.kind !== "any" && t.kind !== "all") return t;
  const terms = t.terms.map(simplify).filter((x): x is Term => x !== null);
  if (terms.length > 1) return { ...t, terms };
  const only = terms[0];
  return only ? (t.negated ? { ...only, negated: !only.negated } : only) : null;
}

/** Whether a term is a word or a phrase. */
function isText(t: Term): t is TextTerm {
  return t.kind === "word" || t.kind === "phrase";
}

/** Whether an `OR` or a group holds only words, none left out: one full-text expression. */
function wordsOnly(t: Term): boolean {
  if (t.negated) return false;
  return t.kind === "any" || t.kind === "all" ? t.terms.every(wordsOnly) : isText(t);
}

/** The terms inside an `OR` or a group, as they are written. */
function rawLeaves(t: Term): Term[] {
  return t.kind === "any" || t.kind === "all" ? t.terms.flatMap(rawLeaves) : [t];
}

/** A query asking for something the search cannot give: `notes_and_tasks`, notes or tasks in one `OR`. */
export class QueryError extends Error {
  constructor(readonly code: "notes_and_tasks") {
    super(code);
  }
}

/** An SQL condition and its parameters. */
type Cond = { sql: string; params: (string | number)[] };

/** An `OR` (any) or a group (all), from the condition of each of its terms. */
function combine(t: GroupTerm, condition: (t: Term) => Cond): Cond {
  const parts = t.terms.map(condition);
  const sql = `(${parts.map((p) => `(${p.sql})`).join(t.kind === "any" ? " OR " : " AND ")})`;
  return { sql: t.negated ? `NOT ${sql}` : sql, params: parts.flatMap((p) => p.params) };
}

/** Alternatives and groups of words as an FTS5 expression: `("garden"* OR "plants"*)`. */
function ftsExpression(t: Term): string {
  if (t.kind === "any" || t.kind === "all") return `(${t.terms.map(ftsExpression).join(t.kind === "any" ? " OR " : " AND ")})`;
  return ftsTerm(t as TextTerm);
}

/**
 * The SQL condition for one term on a file `f`, inside an `OR` or a group: words by its name and
 * folder, `folder:` by its folder, `linked-from:` by the links to it (`links`). A file has no
 * tags, attributes or links of its own, and is not a note.
 */
function fileCondition(t: Term, links: (t: LinksTerm) => Cond): Cond {
  switch (t.kind) {
    case "word":
    case "phrase":
      return { sql: `f.id ${t.negated ? "NOT IN" : "IN"} (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)`, params: [ftsTerm(t)] };
    case "folder":
      return folderCondition(t, "f.folder");
    case "links":
      return t.direction === "from" ? links(t) : { sql: t.negated ? "1" : "0", params: [] };
    case "any":
    case "all":
      return combine(t, (x) => fileCondition(x, links));
    default:
      return { sql: t.negated ? "1" : "0", params: [] };
  }
}

/**
 * An attribute term (or `has:`) on a task `t`: its own attribute of that name, or when it has
 * none, its note's. `due` is the task's own, kept (as a date) in an indexed column of its own;
 * never NULL, so that it can be left out inside a group.
 */
function taskAttributeCondition(t: AttributeTerm | HasTerm, now: Date): Cond {
  // `changed`: when the task's note changed (the row's note is `n`).
  if (t.name === CHANGED && t.kind === "attribute") return changedCondition(t, now);
  if (t.name === "due") {
    if (t.kind === "has") return { sql: `t.due IS ${t.negated ? "" : "NOT "}NULL`, params: [] };
    const date = relativeDate(t.value, now) ?? parseDate(t.value);
    // A due date compared with something that is not a date matches nothing, as for notes.
    const cond = date ? dateCondition("t.due", t.op, date) : { sql: "0", params: [] };
    return { sql: `${t.negated ? "NOT " : ""}(${cond.sql} AND t.due IS NOT NULL)`, params: cond.params };
  }
  const own = "SELECT 1 FROM attributes a WHERE a.note_id = t.note_id AND a.item_line = t.line AND a.name = ?";
  const note = "SELECT 1 FROM attributes a WHERE a.note_id = t.note_id AND a.item_line IS NULL AND a.name = ?";
  const cond = t.kind === "has" ? { sql: "1", params: [] } : attributeCondition(t, now);
  const sql = `(EXISTS (${own} AND ${cond.sql}) OR (NOT EXISTS (${own}) AND EXISTS (${note} AND ${cond.sql})))`;
  return { sql: t.negated ? `NOT ${sql}` : sql, params: [t.name, ...cond.params, t.name, t.name, ...cond.params] };
}

/**
 * Links whose target is gone (`is:broken`): an image or link to a file that is not in the notes
 * folder, or a relative Markdown link to a note that does not exist. On a links row `l`.
 */
const BROKEN_LINK = `((l.kind = 'file' AND NOT EXISTS (SELECT 1 FROM files f WHERE f.path = l.target))
  OR (l.kind = 'md' AND NOT EXISTS (SELECT 1 FROM notes m WHERE m.path = l.target)))`;

/** A tag, or one nested under it: parameters tag, its length + 1, tag + "/". */
const TAG_MATCH = "(tag = ? OR substr(tag, 1, ?) = ?)";

/**
 * `folder:path` on a `column` holding a folder: that folder or one under it, ignoring case (as
 * SQLite does, for ASCII letters); `folder:/` only the top of the notes folder. `-folder:` the others.
 */
function folderCondition(t: FolderTerm, column: string): { sql: string; params: (string | number)[] } {
  const cond = t.folder
    ? { sql: `(${column} = ? COLLATE NOCASE OR substr(${column}, 1, ?) = ? COLLATE NOCASE)`, params: [t.folder, t.folder.length + 1, t.folder + "/"] }
    : { sql: `${column} = ''`, params: [] };
  return t.negated ? { sql: `NOT ${cond.sql}`, params: cond.params } : cond;
}

/** A tags row matching any of the term's tags, or a tag nested under one. */
function tagCondition(t: TagTerm): { sql: string; params: (string | number)[] } {
  return {
    sql: `(${t.tags.map(() => TAG_MATCH).join(" OR ")})`,
    params: t.tags.flatMap((tag) => [tag, tag.length + 1, tag + "/"]),
  };
}

/**
 * The SQL condition on an attribute row `a` for `name<op>value`. The value's type decides the
 * comparison: a date (or `today`, `today+7`) compares dates, only the day when the query gives
 * no time; a number compares numbers; anything else compares text, ignoring case. A row whose
 * value is not of that type does not match.
 */
function attributeCondition(t: AttributeTerm, now: Date): { sql: string; params: (string | number)[] } {
  if (t.kind === "near") return nearCondition(t.place, t.radius);
  const date = relativeDate(t.value, now) ?? parseDate(t.value);
  if (date) return dateCondition("a.value_date", t.op, date);
  const num = parseNumber(t.value);
  if (num !== null) return { sql: `a.value_num ${t.op} ?`, params: [num] };
  return { sql: `a.value_key ${t.op} ?`, params: [t.value.toLowerCase()] };
}

/** Metres in a degree of latitude (and of longitude at the equator), on the mean Earth radius. */
const METRES_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;

/**
 * A location within `radius` metres of `place`, on an attribute row `a`. A band of latitudes
 * first, which the index on `value_lat` narrows to, then the distance on a flat map around the
 * place (longitudes shrunk by the cosine of its latitude): within 0.5% up to a few hundred
 * kilometres, and plain arithmetic, which SQLite has without its math functions. A place across
 * the 180th meridian is not found. `here` the client did not replace finds nothing.
 */
function nearCondition(place: Location | "here", radius: number): { sql: string; params: number[] } {
  if (place === "here") return { sql: "0", params: [] };
  const band = radius / METRES_PER_DEGREE;
  const shrink = Math.cos((place.lat * Math.PI) / 180);
  return {
    sql: `a.value_lat BETWEEN ? AND ? AND (a.value_lat - ?) * (a.value_lat - ?) + (a.value_lon - ?) * (a.value_lon - ?) * ? <= ?`,
    params: [place.lat - band, place.lat + band, place.lat, place.lat, place.lon, place.lon, shrink * shrink, band * band],
  };
}

/** How many notes, or tasks, are looked through for a Map widget's places. */
const MAX_PLACE_NOTES = 1000;

/** A `location` as the index's plain text has it: `location: 45.46421, 9.19003`. */
const LOCATION_TEXT = /\blocation: *-?\d+(?:\.\d+)? *, *-?\d+(?:\.\d+)?/gi;

/** A line's text without its locations, for a Map widget: a table's row as its cells, `1 · Duomo · book it`. */
function placeText(line: string): string {
  return line
    .split("  ")
    .map((cell) => cell.replace(LOCATION_TEXT, "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ")
    .slice(0, CONTEXT_CHARS);
}

/** A text without the marks around the words found. */
const unmarked = (text: string) => text.replaceAll(MARK_START, "").replaceAll(MARK_END, "");

/** The name of the built-in term on a note's modification time: `changed>today-7`. */
const CHANGED = "changed";

/**
 * `changed<op>date` on a note `n` (a task's note too): when the note's file last changed, by
 * the server's local time. A date without a time means the whole day (`changed:today`), one with
 * a time (`2026-12-15 14:30`) that minute. A value that is not a date matches nothing. It takes
 * the place of an attribute of the same name, which can then not be searched.
 */
function changedCondition(t: Extract<Term, { kind: "attribute" }>, now: Date): Cond {
  const date = relativeDate(t.value, now) ?? parseDate(t.value);
  if (!date) return { sql: t.negated ? "1" : "0", params: [] };
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const [h, min] = date.length > 10 ? date.slice(11).split(":").map(Number) : [0, 0];
  const lo = new Date(y!, m! - 1, d!, h, min).getTime();
  const hi = date.length > 10 ? lo + 60_000 : new Date(y!, m! - 1, d! + 1).getTime();
  const cond: Cond = {
    "=": { sql: "n.mtime >= ? AND n.mtime < ?", params: [lo, hi] },
    "<": { sql: "n.mtime < ?", params: [lo] },
    "<=": { sql: "n.mtime < ?", params: [hi] },
    ">": { sql: "n.mtime >= ?", params: [hi] },
    ">=": { sql: "n.mtime >= ?", params: [lo] },
  }[t.op];
  return t.negated ? { sql: `NOT (${cond.sql})`, params: cond.params } : cond;
}

/**
 * `column <op> date`, where the column holds `YYYY-MM-DD` or `YYYY-MM-DD HH:MM`. A date without a
 * time means the whole day, so `= 2026-12-15` also matches `2026-12-15 14:30`. Written as a range
 * on the column itself (`<= 2026-12-15` is `< 2026-12-16`), not on part of it, so SQLite can use
 * an index on it.
 */
function dateCondition(column: string, op: Comparison, date: string): { sql: string; params: string[] } {
  if (date.length > 10) return { sql: `${column} ${op} ?`, params: [date] };
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y!, m! - 1, d! + 1)).toISOString().slice(0, 10);
  switch (op) {
    case "=":
      return { sql: `${column} >= ? AND ${column} < ?`, params: [date, next] };
    case "<":
      return { sql: `${column} < ?`, params: [date] };
    case "<=":
      return { sql: `${column} < ?`, params: [next] };
    case ">":
      return { sql: `${column} >= ?`, params: [next] };
    case ">=":
      return { sql: `${column} >= ?`, params: [date] };
  }
}

/** Whether a term has anything FTS5 would index (letters or digits). */
function hasWord(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/**
 * One term as an FTS5 string, always quoted so nothing typed is read as FTS5 syntax. Words
 * match as prefixes (search as you type), phrases exactly.
 */
function ftsTerm(t: TextTerm): string {
  const quoted = `"${t.text.replaceAll('"', '""')}"`;
  return t.kind === "word" ? quoted + "*" : quoted;
}

/**
 * A snippet on one line: the lines of the text (headings, list items, paragraphs, line breaks)
 * separated by a middle dot, so they do not run into each other; runs of spaces become one.
 */
function tidy(snippet: string): string {
  return snippet
    .split(/\s*\n\s*/)
    .filter(Boolean)
    .join(" · ")
    .replace(/\s+/g, " ")
    .trim();
}

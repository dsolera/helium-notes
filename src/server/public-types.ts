/**
 * The shapes outsiders see: what the MCP tools answer now, and the REST API later
 * (decisions.md, "Agent access through MCP"). Mapped from the index's and the store's results in
 * this one place, so the app's own `/api` can keep changing with the frontend without breaking
 * agents and scripts. Only ever added to: a field removed or changing meaning waits for a new
 * version.
 *
 * Paths are from the top of the notes folder, with `/`: a note's without `.md`, a file's with its
 * extension. Times are ISO 8601 (UTC). Lines are counted from 1. Snippets are plain text.
 */
import { MARK_END, MARK_START, type Backlink as IndexBacklink, type SearchResults, type TagCount } from "./search-index";

/** A note in a listing. */
export interface NoteSummary {
  path: string;
  name: string;
  /** Its folder, "" at the top. */
  folder: string;
  modified: string;
}

/** A note read whole. `version` changes with its content: an edit sends back the version it read. */
export interface Note extends NoteSummary {
  content: string;
  version: string;
  /** The notes linking to it, when asked for. */
  backlinks?: Backlink[];
}

/** A note linking to another, with the line of its first link. */
export interface Backlink {
  path: string;
  name: string;
  folder: string;
  line: number;
  /** That line, as plain text. */
  text: string;
}

/** A note found by a search, with the text around its first match. */
export interface NoteHit extends NoteSummary {
  snippet: string;
  /** The line of the first match, or null when the note matched as a whole (a tag, a folder). */
  line: number | null;
}

/** A task found by a search (`is:task`, `is:open`, …). */
export interface TaskHit {
  /** Its note. */
  path: string;
  name: string;
  folder: string;
  line: number;
  text: string;
  state: "open" | "doing" | "done" | "cancelled";
  /** YYYY-MM-DD, with a time when it has one; null without. */
  due: string | null;
  /** Its repeat rule as written, or null. */
  repeat: string | null;
}

/** A file (attachment) found by its name or folder, with the notes using it. */
export interface FileHit {
  path: string;
  name: string;
  folder: string;
  usedIn: string[];
}

export interface SearchAnswer {
  notes: NoteHit[];
  tasks: TaskHit[];
  files: FileHit[];
  /** Whether there are more of each than were given. */
  more: { notes: boolean; tasks: boolean; files: boolean };
  /** True while the index is still being built after start-up: results may be missing. */
  indexing: boolean;
}

export interface Tag {
  /** Without `#`, lowercased; nested ones with `/`. */
  tag: string;
  /** How many notes have it, or a tag under it. */
  notes: number;
}

export const iso = (ms: number) => new Date(ms).toISOString();

/** Name and folder from a path: `Projects/Garden plan` → `Garden plan` in `Projects`. */
export function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), folder: slash < 0 ? "" : path.slice(0, slash) };
}

export function noteSummary(path: string, mtime: number): NoteSummary {
  return { path, ...splitPath(path), modified: iso(mtime) };
}

/** Text with the index's match marks taken out. */
const plain = (text: string) => text.replaceAll(MARK_START, "").replaceAll(MARK_END, "");

export function searchAnswer(found: SearchResults, indexing: boolean): SearchAnswer {
  return {
    notes: found.results.map((r) => ({
      path: r.path,
      name: r.name,
      folder: r.folder,
      modified: iso(r.modified),
      snippet: plain(r.snippet),
      line: r.line === null ? null : r.line + 1,
    })),
    tasks: found.tasks.map((t) => ({
      path: t.path,
      name: t.name,
      folder: t.folder,
      line: t.line + 1,
      text: plain(t.text),
      state: t.state,
      due: t.due,
      repeat: t.repeat,
    })),
    files: found.files.map((f) => ({ path: f.path, name: f.name, folder: f.folder, usedIn: f.usedIn.map((u) => u.path) })),
    more: { notes: found.more, tasks: found.moreTasks, files: found.moreFiles },
    indexing,
  };
}

export function backlinks(links: IndexBacklink[]): Backlink[] {
  return links.map((b) => ({ path: b.path, name: b.name, folder: b.folder, line: b.line + 1, text: b.context }));
}

export function tags(counts: TagCount[]): Tag[] {
  return counts.map((t) => ({ tag: t.tag, notes: t.notes }));
}

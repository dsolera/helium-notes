/**
 * What the Link dialog (link-dialog.ts, Requirements: 64) lists and writes, without its form: the
 * link the cursor is in, the rows found for what is typed, the text of a link or embed, and the
 * change that puts it in the note.
 *
 * A note embedded (`![[Note]]`) is shown only alone on its line, so it is a block: it takes the
 * place of what is written only when that is all there is on the line; else it goes on a line of
 * its own under it, and the sentence (and a link already in it) stays as it is.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { entryDate } from "../shared/journal";
import { foldersAllowed, isImageName, noteName, noteNameAllowed, resolveEmbed, resolveEmbedNote, resolveWikilink, resolveWikilinkFile, searchLinkQuery, shortestWikilink } from "../shared/links";
import { tableContext } from "./editor-table";
import { codeAt, type LinkTargets } from "./link-completion";
import { innerPrefix } from "./widget-completion";

export type LinkAs = "link" | "embed";

/** A link or an embed, in the parts it is written from. */
export interface LinkDraft {
  as: LinkAs;
  /** Up to `#` or `|`: a note, a file, or `?` and a search. Empty for a section of the same note. */
  target: string;
  section: string;
  /** After `|`: the text shown, an embed's title, an image's width or description. */
  text: string;
}

/** Where the dialog writes, and what is there. */
export interface LinkPlace {
  from: number;
  to: number;
  /** The link the cursor is in, or the one selected; null for a new one. */
  link: LinkDraft | null;
  /** The text selected, on one line: a new link shows it. */
  selected: string;
  /** In a table, `|` is written `\|`. */
  table: boolean;
  /** Whether a note can be embedded here: not in a table nor in a block. */
  blocks: boolean;
  /** Whether an image can be shown here: not in a list block's item. */
  images: boolean;
}

/** The link or embed around the selection, or else the selection itself when it is on one line, or the cursor. */
export function linkPlace(state: EditorState): LinkPlace {
  const { from, to, head } = state.selection.main;
  const line = state.doc.lineAt(from);
  const oneLine = to <= line.to;
  const table = tableContext(state) !== null;
  const code = codeAt(state, head);
  const place = { table, blocks: !table && code === null, images: code !== "list" };
  if (oneLine && code !== "code") {
    for (const m of line.text.matchAll(/(!?)\[\[([^[\]]*)\]\]/g)) {
      const start = line.from + m.index;
      const end = start + m[0].length;
      const inside = from > start && to < end;
      if ((!inside && !(from === start && to === end && from < to)) || line.text[m.index - 1] === "\\") continue;
      return { ...place, from: start, to: end, link: m[2]!.trim() ? readLink(m[2]!, m[1] ? "embed" : "link") : null, selected: "" };
    }
  }
  if (!oneLine) return { ...place, from: head, to: head, link: null, selected: "" };
  return { ...place, from, to, link: null, selected: state.sliceDoc(from, to).trim() };
}

/** The parts of a link from what is between its brackets (`\|` in a table). */
export function readLink(inner: string, as: LinkAs): LinkDraft {
  const bar = inner.indexOf("|");
  const target = (bar < 0 ? inner : inner.slice(0, bar).replace(/\\$/, "")).trim();
  const text = bar < 0 ? "" : inner.slice(bar + 1).trim();
  const hash = searchLinkQuery(target) === null ? target.indexOf("#") : -1;
  return { as, target: hash < 0 ? target : target.slice(0, hash).trim(), section: hash < 0 ? "" : target.slice(hash + 1).trim(), text };
}

/** The text of a link: what it cannot hold (brackets, `|`) is left out of the text shown. */
export function writeLink(draft: LinkDraft, table = false): string {
  const text = draft.text.replace(/[[\]|\n]/g, "").trim();
  // The name alone already shows itself.
  const own = draft.section ? `${draft.target}#${draft.section}` : (searchLinkQuery(draft.target) ?? draft.target);
  return `${draft.as === "embed" ? "!" : ""}[[${draft.target}${draft.section ? `#${draft.section}` : ""}${text && text !== own ? `${table ? "\\" : ""}|${text}` : ""}]]`;
}

/** What comes before an item's or a quote's text on its line. A task's box is part of the text: beside it, an embed is a link. */
const PREFIX = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?/;

/** Whether what is at `place` is all there is on its line, but for a list marker or `>`. */
export function aloneOnLine(state: EditorState, { from, to }: { from: number; to: number }): boolean {
  const line = state.doc.lineAt(from);
  return !(line.text.slice(PREFIX.exec(line.text)![0].length, from - line.from) + state.sliceDoc(to, line.to)).trim();
}

/** Whether the line before `pos`'s is a row of a table, which the next line would join. */
function underTable(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  if (line.number === 1) return false;
  const before = state.doc.line(line.number - 1);
  if (!before.text.trim()) return false;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(before.to, -1); node; node = node.parent) {
    if (node.name === "Table") return true;
  }
  return false;
}

/** The change that writes `text` at `place`: in the line, or as a `block` on a line of its own. */
export function linkChange(state: EditorState, place: { from: number; to: number; link?: LinkDraft | null }, text: string, block: boolean): TransactionSpec {
  const line = state.doc.lineAt(place.from);
  let { from, to } = place;
  let insert = text;
  if (block && aloneOnLine(state, place)) {
    if (underTable(state, from)) insert = "\n" + text;
  } else if (block) {
    from = to = line.to;
    insert = "\n" + innerPrefix(PREFIX.exec(line.text)![0]) + text;
  } else if (from === to) {
    // Not glued to a word.
    if (/[\p{L}\p{N}]$/u.test(state.sliceDoc(line.from, from))) insert = " " + insert;
    if (/^[\p{L}\p{N}]/u.test(state.sliceDoc(to, line.to))) insert += " ";
  }
  return { changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input", scrollIntoView: true };
}

/** A row of the dialog: a note or a file there is, a note there is not yet, or a search. */
export interface LinkRow {
  kind: "note" | "file" | "missing" | "search";
  /** The path, or the search. */
  path: string;
}

export type LinkShow = "all" | "notes" | "files";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How well a path matches what is typed, 0 the best; null when it does not. */
function rank(path: string, typed: string, words: readonly string[]): number | null {
  const full = fold(path);
  if (!words.every((w) => full.includes(w))) return null;
  const name = noteName(full);
  if (name === typed || full === typed) return 0;
  if (name.startsWith(typed)) return 1;
  const starts = name.split(/[^\p{L}\p{N}]+/u);
  if (words.every((w) => starts.some((s) => s.startsWith(w)))) return 2;
  return words.every((w) => name.includes(w)) ? 3 : 4;
}

/**
 * The notes and files whose name or folder has every word typed, the best matches first, notes
 * before files, journal entries last (as after `[[`), unless named whole. With nothing typed, the
 * notes changed last first. Not those a link cannot name (a bracket, `|`, and `#` in a note's).
 */
export function foundRows(targets: LinkTargets, path: string, typed: string, show: LinkShow): LinkRow[] {
  const whole = fold(typed.trim());
  const words = whole.split(/\s+/).filter(Boolean);
  const { journal, modified } = targets;
  const rows: { row: LinkRow; rank: number; entry: number; file: number; changed: number }[] = [];
  const add = (kind: "note" | "file", p: string) => {
    const r = words.length ? rank(p, whole, words) : 1;
    if (r === null) return;
    const entry = kind === "note" && journal && r > 0 && entryDate(p, journal) ? 1 : 0;
    rows.push({ row: { kind, path: p }, rank: r, entry, file: kind === "file" ? 1 : 0, changed: words.length ? 0 : (modified?.get(p) ?? 0) });
  };
  if (show !== "files") for (const n of targets.notes) if (!/[#[\]|]/.test(n) && (words.length || n !== path)) add("note", n);
  if (show !== "notes") for (const f of targets.files) if (!/[[\]|]/.test(f)) add("file", f);
  return rows
    .sort((a, b) => a.entry - b.entry || a.rank - b.rank || a.file - b.file || b.changed - a.changed || noteName(a.row.path).localeCompare(noteName(b.row.path)) || a.row.path.localeCompare(b.row.path))
    .map((r) => r.row);
}

/** The rows after those found: a search for what is typed, and a link to a note not there yet, where its name is allowed. */
export function otherRows(targets: LinkTargets, path: string, typed: string, show: LinkShow): LinkRow[] {
  const text = typed.trim();
  const rows: LinkRow[] = [];
  if (show === "all" && canSearch(text)) rows.push({ kind: "search", path: text });
  const name = text.replace(/^\/+|\/+$/g, "").replace(/\.md$/i, "");
  if (
    show !== "files" &&
    name &&
    name.split("/").every((s) => s.trim() === s && s && !s.startsWith(".")) &&
    noteNameAllowed(name) &&
    foldersAllowed(name, [...targets.notes, ...targets.files]) &&
    !resolveWikilink(name, path, targets.notes).exists &&
    !resolveWikilinkFile(name, path, targets.files)
  ) {
    rows.push({ kind: "missing", path: name });
  }
  return rows;
}

/** Whether a link can hold this search. */
export function canSearch(query: string): boolean {
  return Boolean(query.trim()) && !/[[\]|\n]/.test(query);
}

/** The row a link points to; null for a section of the note itself when `path` is not a note yet. */
export function linkedRow(link: LinkDraft, targets: LinkTargets, path: string): LinkRow {
  const query = searchLinkQuery(link.target);
  if (query !== null) return { kind: "search", path: query };
  const whole = link.section ? `${link.target}#${link.section}` : link.target;
  const file = link.as === "embed" ? resolveEmbed(whole, path, targets.files) : null;
  const linked = file?.exists ? file.path : resolveWikilinkFile(link.target, path, targets.files);
  if (linked) return { kind: "file", path: linked };
  const note = resolveWikilink(link.target, path, targets.notes);
  return { kind: note.exists ? "note" : "missing", path: note.path };
}

/** The target written for a row from the note at `path`: the shortest that reaches it. */
export function rowTarget(row: LinkRow, as: LinkAs, targets: LinkTargets, path: string, section = ""): string {
  if (row.kind === "search") return `?${row.path.trim()}`;
  if (row.kind === "missing") return row.path;
  if (row.kind === "file") return shortestWikilink(row.path, path, targets.files, resolveEmbed);
  // A section of the note itself: `[[#Heading]]`.
  if (row.path === path && section && as === "link") return "";
  // A file of the same name would win in an embed: the note's folder goes in then.
  return shortestWikilink(row.path, path, targets.notes, as === "embed" ? (t, from, notes) => resolveEmbedNote(t, from, targets.files, notes) : resolveWikilink);
}

/** Whether a row can be embedded: an image, or a note but not in itself. */
export function embeddable(row: LinkRow, path: string): "image" | "note" | null {
  if (row.kind === "file") return isImageName(row.path) ? "image" : null;
  return row.kind === "note" && row.path !== path ? "note" : null;
}

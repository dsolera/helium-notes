/**
 * Renaming and moving a note (Requirements: 15): how the links in each note's text change. Pure
 * functions of the text and the list of notes before and after; notes.ts reads and writes the
 * files. Links resolve with the client's own rules (links.ts), so what is rewritten is exactly
 * what view mode shows as a link to the note.
 */
import {
  embedPath,
  noteFolder,
  noteName,
  resolveEmbed,
  resolveEmbedNote,
  resolveRelative,
  resolveWikilink,
  resolveWikilinkFile,
  shortestWikilink,
  wikilinkPath,
  type LinkTarget,
} from "../shared/links";

/** A note renamed or moved: paths inside the notes folder, without `.md`. */
export interface Rename {
  from: string;
  to: string;
}

/**
 * `[[target|text]]` on one line, as the wikilink rule reads it (markdown-parse.ts); not after a
 * `!` (unless escaped, `\![[…]]`), which makes it an embed. Not `[[?…]]`, a link to a search.
 */
const WIKILINK = /(?<!(?<!\\)!)\[\[(?![ \t]*\?)([^[\]\n]+)\]\]/g;

/** `![[file|text]]` on one line, as the embed rule reads it (markdown-parse.ts). */
const EMBED = /(?<!\\)!\[\[([^[\]\n]+)\]\]/g;

/** resolveWikilinkFile as a LinkTarget: the file a wikilink reaches among `files`, if any. */
function resolveFileLink(target: string, from: string, files: readonly string[]): LinkTarget {
  const file = resolveWikilinkFile(target, from, files);
  return file ? { path: file, exists: true } : { path: wikilinkPath(target), exists: false };
}

/** resolveWikilink, for a wikilink that reaches no file among `files` (a file wins over a note). */
function noteResolver(files: readonly string[]) {
  return (target: string, from: string, notes: readonly string[]): LinkTarget =>
    resolveWikilinkFile(target, from, files) ? { path: wikilinkPath(target), exists: false } : resolveWikilink(target, from, notes);
}

/** resolveEmbedNote, for an embed that names a note (`![[Note]]`). */
function embedNoteResolver(files: readonly string[]) {
  return (target: string, from: string, notes: readonly string[]): LinkTarget => resolveEmbedNote(target, from, files, notes);
}

/**
 * `](href)` or `](href "title")`, the end of a Markdown link or image: the address, written
 * plainly or in `<…>`, and an optional title after it.
 */
const MARKDOWN_LINK = /\]\((<[^>\n]*>|[^()\s]+)((?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*)\)/g;

/** One path segment for a Markdown link: the characters that would break the link are escaped. */
function encodeSegment(segment: string): string {
  return segment.replace(/[%\s()<>#?[\]\\]/gu, (c) =>
    [...new TextEncoder().encode(c)].map((b) => "%" + b.toString(16).toUpperCase().padStart(2, "0")).join(""),
  );
}

/**
 * The relative address of `target` (a path inside the notes folder, with its extension) from the
 * note at `from`: `attachments/photo.png`, `../Welcome.md`. Spaces and the like are escaped, so
 * the link works in any Markdown editor.
 */
export function relativeHref(from: string, target: string): string {
  const fromParts = noteFolder(from) ? noteFolder(from).split("/") : [];
  const toParts = target.split("/");
  let common = 0;
  while (common < fromParts.length && common < toParts.length - 1 && fromParts[common] === toParts[common]) common++;
  return [...fromParts.slice(common).map(() => ".."), ...toParts.slice(common)].map((s) => (s === ".." ? s : encodeSegment(s))).join("/");
}

/**
 * The text of the note at `path` (its path before the rename), with its links rewritten for the
 * rename, or null when nothing changes. Only `lines` (from 0) are read: the lines the parser
 * found links on, and the two after each (a link's text may span lines, and the parser does not
 * count a line break inside inline code, so a link after one is reported a line early). Code
 * blocks are never touched; on the lines read, inline code is set aside first (codeSpans), so
 * link-like text in it is not touched either.
 *
 * - A wikilink to the renamed note gets the shortest target that reaches it at its new path;
 *   `#heading` and `|text` are kept.
 * - An embed that names a note (`![[Note]]`, a link to it) follows the same rules.
 * - A wikilink that resolved to another note and would now reach a different one (the new name
 *   is shared, or this is the moved note and its folder changed) is rewritten to keep its target.
 * - A link that resolved to no note stays as it is, even if the new name now completes it.
 * - A relative Markdown link (or image) to the renamed note is recomputed; in the moved note,
 *   every relative link is recomputed from its new folder, so its images and files are found.
 * - In the moved note, an embed (`![[file]]`) or a wikilink to a file (`[[report.pdf]]`) that
 *   would now reach another file (they prefer the note's folder) is rewritten to keep its file;
 *   `files` are the attachments. Elsewhere those are left alone: a note's rename never changes
 *   which file a link reaches.
 */
export function rewriteLinks(
  content: string,
  path: string,
  lines: ReadonlySet<number>,
  rename: Rename,
  before: readonly string[],
  after: readonly string[],
  files: readonly string[] = [],
): string | null {
  const moved = path === rename.from;
  const self = moved ? rename.to : path;
  const fromMd = rename.from + ".md";
  const rewriteNotes = (line: string, pattern: RegExp, prefix: string, resolveNote: typeof resolveWikilink) =>
    line.replace(pattern, (whole, inner: string) => {
      const bar = inner.indexOf("|");
      const written = bar < 0 ? inner : inner.slice(0, bar);
      const rest = bar < 0 ? "" : inner.slice(bar);
      if (!written.trim() || !wikilinkPath(written)) return whole; // [[#Heading]]: this note.
      const was = resolveNote(written, path, before);
      if (!was.exists) return whole; // No note, or a file: below, if moved.
      const wanted = was.path === rename.from ? rename.to : was.path;
      const now = resolveNote(written, self, after);
      if (now.exists && now.path === wanted) return whole;
      const hash = written.indexOf("#");
      const heading = hash < 0 ? "" : written.slice(hash).trimEnd();
      return `${prefix}[[${shortestWikilink(wanted, self, after, resolveNote)}${heading}${rest}]]`;
    });
  return editLinkLines(content, lines, (line) => {
    line = rewriteNotes(line, WIKILINK, "", noteResolver(files));
    line = rewriteNotes(line, EMBED, "!", embedNoteResolver(files));
    if (moved) line = rewriteByName(line, path, self, files, files, (target) => target);
    return rewriteMarkdownLinks(line, path, self, (target) => (target === fromMd ? rename.to + ".md" : target));
  });
}

/**
 * The text of the note at `path` with its links to the attachment `from` (a path inside the
 * notes folder, with its extension) pointing to `to` instead, or null when nothing changes
 * (Requirements: 30, renaming or moving an attachment). Images, links, embeds and wikilinks to
 * files alike; the same lines are read, and code left alone, as for a note renamed (rewriteLinks).
 * `before` and `after` are the attachments before and after the move: a link by name is
 * rewritten when it reached `from`, or when the new name would take it over from the file it reached.
 */
export function rewriteFileLinks(
  content: string,
  path: string,
  lines: ReadonlySet<number>,
  from: string,
  to: string,
  before: readonly string[] = [],
  after: readonly string[] = [],
): string | null {
  const move = (target: string) => (target === from ? to : target);
  return editLinkLines(content, lines, (line) => rewriteMarkdownLinks(rewriteByName(line, path, path, before, after, move), path, path, move));
}

/**
 * Links to files by name on one line of the note at `path`, which is at `self` once renamed:
 * embeds (`![[file|text]]`) and wikilinks to files (`[[report.pdf|text]]`). Each one that reached
 * a file (among `before`) and would not reach that file, moved by `move`, from `self` among
 * `after`, gets the shortest target that does; `|text` is kept. Embeds of missing files stay as
 * they are, and wikilinks that reach no file are links to notes (rewriteLinks).
 */
function rewriteByName(
  line: string,
  path: string,
  self: string,
  before: readonly string[],
  after: readonly string[],
  move: (target: string) => string,
): string {
  const rewrite = (pattern: RegExp, prefix: string, resolve: typeof resolveEmbed) =>
    line.replace(pattern, (whole, inner: string) => {
      const bar = inner.indexOf("|");
      const written = bar < 0 ? inner : inner.slice(0, bar);
      const rest = bar < 0 ? "" : inner.slice(bar);
      if (!embedPath(written)) return whole;
      const was = resolve(written, path, before);
      if (!was.exists) return whole;
      const wanted = move(was.path);
      const now = resolve(written, self, after);
      if (now.exists && now.path === wanted) return whole;
      return `${prefix}[[${shortestWikilink(wanted, self, after, resolve)}${rest}]]`;
    });
  line = rewrite(EMBED, "!", resolveEmbed);
  return rewrite(WIKILINK, "", resolveFileLink);
}

/**
 * Relative Markdown links and images on one line of the note at `path`, which is at `self` once
 * renamed: each address whose target `move` changes, or every one when the note's folder
 * changes, is recomputed from `self`; `?query` and `#part` are kept, and `<…>` too.
 */
function rewriteMarkdownLinks(line: string, path: string, self: string, move: (target: string) => string): string {
  return line.replace(MARKDOWN_LINK, (whole, href: string, title: string) => {
    const angle = href.startsWith("<");
    const address = angle ? href.slice(1, -1) : href;
    const target = resolveRelative(address, path);
    if (target === null) return whole;
    const newTarget = move(target);
    // Same file, seen from the same folder: nothing to change, however it is written.
    if (newTarget === target && noteFolder(self) === noteFolder(path)) return whole;
    const suffix = /[?#].*$/.exec(address)?.[0] ?? "";
    const next = relativeHref(self, newTarget) + suffix;
    if (resolveRelative(next, self) !== newTarget || next === address) return whole;
    return `](${angle ? `<${next}>` : next}${title})`;
  });
}

/**
 * Applies `edit` to `lines` (from 0) of the note and the two after each (a link's text may span
 * lines, and the parser does not count a line break inside inline code, so a link after one is
 * reported a line early), with the inline code on them set aside first (codeSpans), so
 * link-like text in it is never touched. Lines keep their own endings (LF or CRLF). The new
 * text, or null when nothing changed.
 */
function editLinkLines(content: string, lines: ReadonlySet<number>, edit: (line: string) => string): string | null {
  const parts = content.split(/(?<=\n)/);
  const starts: number[] = [];
  parts.reduce((at, p) => (starts.push(at), at + p.length), 0);
  const spans = codeSpans(content);
  let changed = false;
  for (const i of new Set([...lines].flatMap((l) => [l, l + 1, l + 2]))) {
    const part = parts[i];
    if (part === undefined) continue;
    const ending = /\r?\n$/.exec(part)?.[0] ?? "";
    const kept: string[] = [];
    let line = edit(hideCode(part.slice(0, part.length - ending.length), starts[i]!, spans, kept));
    line = line.replace(/\u0000(\d+)\u0000/g, (_, k: string) => kept[Number(k)]!);
    if (line + ending !== part) {
      parts[i] = line + ending;
      changed = true;
    }
  }
  return changed ? parts.join("") : null;
}

/**
 * The inline code spans of a note, as offsets `[start, end)`: a run of backticks up to the next
 * run of exactly as many (CommonMark), within a paragraph (not across a blank line). A backslash
 * outside code escapes a backtick. Fenced code blocks may show up here too, which is harmless:
 * their lines are never rewritten anyway. But a list block's items hold links (list-block.ts):
 * its fences are no spans, and each item's code is its own.
 */
export function codeSpans(content: string): [number, number][] {
  const inItems: [number, number][] = [];
  const rest = content.replace(LIST_BLOCK, (whole, open: string, _fence: string, body: string, at: number) => {
    let start = at + open.length;
    for (const line of body.split(/(?<=\n)/)) {
      for (const [s, e] of spansIn(line)) inItems.push([start + s, start + e]);
      start += line.length;
    }
    return whole.replace(/[^\n]/g, " ");
  });
  return [...spansIn(rest), ...inItems].sort((a, b) => a[0] - b[0]);
}

/** A ```list block: its opening line, its items, its closing fence (or the end of the note). */
const LIST_BLOCK = /^([ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})[ \t]*list(?=\s|$)[^\n]*(?:\n|$(?![\s\S])))([\s\S]*?)(?:^[ \t>]*\2[`~]*[ \t]*\r?$|$(?![\s\S]))/gm;

function spansIn(content: string): [number, number][] {
  const spans: [number, number][] = [];
  const n = content.length;
  const blankAfter = (k: number) => /^[ \t]*(\r?\n|$)/.test(content.slice(k + 1, k + 200));
  let i = 0;
  while (i < n) {
    const c = content[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c !== "`") {
      i++;
      continue;
    }
    let j = i;
    while (content[j] === "`") j++;
    const length = j - i;
    let k = j;
    let end = -1;
    while (k < n) {
      if (content[k] === "\n" && blankAfter(k)) break;
      if (content[k] === "`") {
        let m = k;
        while (content[m] === "`") m++;
        if (m - k === length) {
          end = m;
          break;
        }
        k = m;
      } else k++;
    }
    if (end < 0) i = j; // No closing run: the backticks are text.
    else {
      spans.push([i, end]);
      i = end;
    }
  }
  return spans;
}

/**
 * `line` (starting at offset `start` of the note) with the parts inside code spans replaced by
 * placeholders (`\0` + index + `\0`), the originals kept in `kept` to be put back.
 */
function hideCode(line: string, start: number, spans: [number, number][], kept: string[]): string {
  const end = start + line.length;
  let out = line;
  for (const [s, e] of [...spans].reverse()) {
    if (e <= start || s >= end) continue;
    const from = Math.max(s, start) - start;
    const to = Math.min(e, end) - start;
    kept.push(out.slice(from, to));
    out = out.slice(0, from) + `\u0000${kept.length - 1}\u0000` + out.slice(to);
  }
  return out;
}

/**
 * Whether `to` is a name a note may have: a path inside the notes folder whose segments are not
 * empty, `.`, `..` or hidden (`.x`), without backslashes or NUL. The full path rules (no symlink
 * out of the folder) are checked again when the file is written (notes.ts).
 */
export function validNotePath(to: string): boolean {
  if (!to || to.length > 1000 || /[\\\0]/.test(to)) return false;
  return to.split("/").every((s) => s !== "" && s.trim() === s && !s.startsWith(".")) && noteName(to).length > 0;
}

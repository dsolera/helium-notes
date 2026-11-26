/**
 * Renaming and moving a note (Requirements: 15): how the links in each note's text change. Pure
 * functions of the text and the list of notes before and after; notes.ts reads and writes the
 * files. Links resolve with the client's own rules (links.ts), so what is rewritten is exactly
 * what view mode shows as a link to the note.
 */
import { noteFolder, noteName, resolveRelative, resolveWikilink, wikilinkPath } from "../shared/links";

/** A note renamed or moved: paths inside the notes folder, without `.md`. */
export interface Rename {
  from: string;
  to: string;
}

/** `[[target|text]]` on one line, as the wikilink rule reads it (markdown-parse.ts). */
const WIKILINK = /\[\[([^[\]\n]+)\]\]/g;

/**
 * `](href)` or `](href "title")`, the end of a Markdown link or image: the address, written
 * plainly or in `<…>`, and an optional title after it.
 */
const MARKDOWN_LINK = /\]\((<[^>\n]*>|[^()\s]+)((?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*)\)/g;

/**
 * The shortest wikilink target that resolves to `target` from the note at `from`: its name, or
 * its name with as many folders as it takes (`work/Ideas`), or its whole path.
 */
export function shortestWikilink(target: string, from: string, notes: readonly string[]): string {
  const segments = target.split("/");
  for (let k = 1; k < segments.length; k++) {
    const candidate = segments.slice(-k).join("/");
    const found = resolveWikilink(candidate, from, notes);
    if (found.exists && found.path === target) return candidate;
  }
  return target;
}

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
 * rename, or null when nothing changes. Only `lines` (from 0) are read: the lines holding links,
 * from the parser, so text in code blocks is never touched.
 *
 * - A wikilink to the renamed note gets the shortest target that reaches it at its new path;
 *   `#heading` and `|text` are kept.
 * - A wikilink that resolved to another note and would now reach a different one (the new name
 *   is shared, or this is the moved note and its folder changed) is rewritten to keep its target.
 * - A link that resolved to no note stays as it is, even if the new name now completes it.
 * - A relative Markdown link (or image) to the renamed note is recomputed; in the moved note,
 *   every relative link is recomputed from its new folder, so its images and files are found.
 */
export function rewriteLinks(
  content: string,
  path: string,
  lines: ReadonlySet<number>,
  rename: Rename,
  before: readonly string[],
  after: readonly string[],
): string | null {
  const moved = path === rename.from;
  const self = moved ? rename.to : path;
  const fromMd = rename.from + ".md";
  // Lines keep their own endings (LF or CRLF).
  const parts = content.split(/(?<=\n)/);
  let changed = false;
  for (const i of lines) {
    const part = parts[i];
    if (part === undefined) continue;
    const ending = /\r?\n$/.exec(part)?.[0] ?? "";
    let line = part.slice(0, part.length - ending.length);

    line = line.replace(WIKILINK, (whole, inner: string) => {
      const bar = inner.indexOf("|");
      const written = bar < 0 ? inner : inner.slice(0, bar);
      const rest = bar < 0 ? "" : inner.slice(bar);
      if (!written.trim() || !wikilinkPath(written)) return whole; // [[#Heading]]: this note.
      const was = resolveWikilink(written, path, before);
      if (!was.exists) return whole;
      const wanted = was.path === rename.from ? rename.to : was.path;
      const now = resolveWikilink(written, self, after);
      if (now.exists && now.path === wanted) return whole;
      const hash = written.indexOf("#");
      const heading = hash < 0 ? "" : written.slice(hash).trimEnd();
      return `[[${shortestWikilink(wanted, self, after)}${heading}${rest}]]`;
    });

    line = line.replace(MARKDOWN_LINK, (whole, href: string, title: string) => {
      const angle = href.startsWith("<");
      const address = angle ? href.slice(1, -1) : href;
      const target = resolveRelative(address, path);
      if (target === null) return whole;
      const newTarget = target === fromMd ? rename.to + ".md" : target;
      // Same file, seen from the same folder: nothing to change, however it is written.
      if (newTarget === target && noteFolder(self) === noteFolder(path)) return whole;
      const suffix = /[?#].*$/.exec(address)?.[0] ?? "";
      const next = relativeHref(self, newTarget) + suffix;
      if (resolveRelative(next, self) !== newTarget || next === address) return whole;
      return `](${angle ? `<${next}>` : next}${title})`;
    });

    if (line + ending !== part) {
      parts[i] = line + ending;
      changed = true;
    }
  }
  return changed ? parts.join("") : null;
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

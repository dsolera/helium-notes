/**
 * The few HTML tags notes may use (Requirements: 8), recognised the same way by view mode's
 * parser (markdown-parse.ts) and the editor's (markdown-syntax.ts). Everything else that looks
 * like HTML is text. A tag is never copied from the note to the page: the renderer writes its
 * own, from the name and, for `<abbr>`, the escaped title, so no other attribute (an event
 * handler, a style, a URL) can get through.
 */

/** Inline tags with a closing tag, which must close in the same paragraph. */
export const INLINE_TAGS = ["kbd", "sub", "sup", "u", "ins", "s", "del", "small", "abbr"] as const;

export type InlineTagName = (typeof INLINE_TAGS)[number] | "br";

/** An inline tag as written: `<kbd>`, `</kbd>`, `<br>`, `<abbr title="…">`. */
export type InlineTag = {
  name: InlineTagName;
  closing: boolean;
  /** `<abbr>`'s title, as written (escaped when rendered). */
  title?: string;
  /** Its length in the source. */
  length: number;
};

const TAG = /^<(\/?)([a-zA-Z]+)(?:\s+title="([^"<>\n]*)")?\s*(\/?)>/;

/** The allowed inline tag at the start of `src`, or null (then it is text). */
export function inlineTag(src: string): InlineTag | null {
  const m = TAG.exec(src);
  if (!m) return null;
  const [all, slash, rawName, title, selfClosing] = m;
  const name = rawName!.toLowerCase();
  const closing = slash === "/";
  if (name === "br") return closing || title !== undefined ? null : { name, closing: false, length: all.length };
  if (!(INLINE_TAGS as readonly string[]).includes(name) || selfClosing) return null;
  if (title !== undefined && (closing || name !== "abbr")) return null;
  return { name: name as InlineTagName, closing, ...(title !== undefined ? { title } : {}), length: all.length };
}

/**
 * A comment at the start of `src`, as CommonMark reads one (`<!-->` and `<!--->` included):
 * its length, or 0. Not shown in view mode.
 */
export function commentLength(src: string): number {
  return /^<!--(?:-?>|[\s\S]*?-->)/.exec(src)?.[0].length ?? 0;
}

/** The text of a comment, without `<!--` and `-->`. */
export function commentText(comment: string): string {
  return comment.replace(/^<!--/, "").replace(/-->$/, "").trim();
}

/**
 * A line opening a folded section: `<details>` or `<details open>`, alone or followed by its
 * `<summary>…</summary>` on the same line. The summary may also be the next line (summaryLine).
 */
export function detailsOpenLine(line: string): { open: boolean; summary?: string; summaryAt?: number; length: number } | null {
  const m = /^<details( open)?>[ \t]*/i.exec(line);
  if (!m) return null;
  const rest = line.slice(m[0].length);
  if (!rest.trim()) return { open: !!m[1], length: m[0].length };
  const s = summaryLine(rest);
  return s ? { open: !!m[1], summary: s.text, summaryAt: m[0].length + s.textAt, length: m[0].length } : null;
}

/** A `<summary>…</summary>` line: its text and where the text starts. */
export function summaryLine(line: string): { text: string; textAt: number } | null {
  const m = /^<summary>(.*)<\/summary>[ \t]*$/i.exec(line);
  return m ? { text: m[1]!, textAt: "<summary>".length } : null;
}

/** A `</details>` line. */
export function isDetailsClose(line: string): boolean {
  return /^<\/details>[ \t]*$/i.test(line);
}

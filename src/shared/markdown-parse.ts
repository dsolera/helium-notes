import MarkdownIt, { type Delimiter, type StateCore, type StateInline, type Token } from "markdown-it";
import { resolveRelative, wikilinkPath } from "./links";

/**
 * The Markdown parser shared by the client (rendering, markdown.ts) and the server (the index):
 * CommonMark plus GFM (tables, strikethrough, autolinks, task lists), with wikilinks, hashtags
 * and `==highlights==`. A new line inside a paragraph is a line break (`breaks`). Raw HTML is
 * not parsed as HTML (`html: false`), so it is shown as text.
 */
export function createParser() {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  md.inline.ruler.before("link", "hashtag", hashtagRule);
  md.inline.ruler.before("emphasis", "mark", markTokenize);
  md.inline.ruler2.before("emphasis", "mark", markPostProcess);
  md.core.ruler.after("inline", "task_list", taskListRule);
  return md;
}

/** The configured markdown-it instance. */
export type Parser = ReturnType<typeof createParser>;

/** A link from a note to another note, or to a file (an image, an attachment), found in its Markdown. */
export interface NoteLink {
  /** `wiki`: a wikilink; `md`: a relative link to a note; `file`: a relative link or image to any other file. */
  kind: "wiki" | "md" | "file";
  /**
   * Wikilink: the target as written, without `#heading` or `.md`. Markdown link: the resolved
   * note path. File: the resolved path inside the notes folder, with its extension.
   */
  target: string;
  /** Line of the note (from 0) holding the link. */
  line: number;
  /** That line as text (see NoteText), shown under backlinks. */
  context: string;
}

/** A hashtag found in a note: lowercased, without `#`. */
export interface NoteTag {
  tag: string;
  line: number;
  /** That line as text (see NoteText). */
  context: string;
}

/** What the index keeps of a note (extractNote). */
export interface NoteText {
  /**
   * The note as plain text, as it reads in view mode: no Markdown syntax (markers, link targets,
   * heading and list marks), wikilinks as their displayed text, hashtags as `#tag`, code as its
   * text, images as their alternative text (or file name). One block (paragraph, heading, list item, table row, code block)
   * per line or more.
   */
  text: string;
  /**
   * What the note holds but does not show as text, still worth finding: the addresses of images
   * and links (decoded, so `attachments/hills-at-sunset.png`, `seed-list.txt`). One per line.
   */
  hidden: string;
  links: NoteLink[];
  tags: NoteTag[];
}

/**
 * A note's plain text, links and hashtags, from its parsed tokens, so they follow exactly the
 * rules of the rendered view: nothing inside code (blocks or inline) is a link or a tag. Links
 * to the note's own headings (`[[#Heading]]`) and to other sites are left out. `path` is the note's own path, to resolve relative links.
 */
export function extractNote(md: Parser, source: string, path: string): NoteText {
  const links: NoteLink[] = [];
  const tags: NoteTag[] = [];
  const blocks: string[] = [];
  const hidden: string[] = [];
  /** Table cells of the current row, joined into one line when the row ends. */
  let row: string[] | null = null;
  let blockLine = 0;
  for (const block of md.parse(source, {})) {
    // Inline tokens in table cells have no line of their own: they use their row's.
    if (block.map) blockLine = block.map[0];
    if (block.type === "tr_open") row = [];
    else if (block.type === "tr_close" && row) {
      blocks.push(row.filter(Boolean).join("  "));
      row = null;
    } else if (block.type === "fence" || block.type === "code_block") blocks.push(block.content.replace(/\n$/, ""));
    if (block.type !== "inline" || !block.children) continue;

    // The block's text, line by line (soft and hard breaks), and what each line holds.
    const lines = [""];
    const found: { item: { context: string }; at: number }[] = [];
    let line = blockLine;
    for (const token of block.children) {
      const at = lines.length - 1;
      switch (token.type) {
        case "text":
        case "text_special":
        case "code_inline":
          lines[at] += token.content;
          break;
        case "softbreak":
        case "hardbreak":
          lines.push("");
          line++;
          break;
        case "hashtag": {
          const tag = (token.meta as { tag: string }).tag;
          lines[at] += "#" + tag;
          const item = { tag: tag.toLowerCase(), line, context: "" };
          tags.push(item);
          found.push({ item, at });
          break;
        }
        case "wikilink": {
          const meta = token.meta as { target: string; text: string };
          lines[at] += meta.text;
          const target = wikilinkPath(meta.target);
          if (target) {
            const item: NoteLink = { kind: "wiki", target, line, context: "" };
            links.push(item);
            found.push({ item, at });
          }
          break;
        }
        case "image": {
          // As text, not a picture: its alternative text, or its file name when it has none.
          const src = decoded(String(token.attrGet("src") ?? ""));
          lines[at] += token.content || src.slice(src.lastIndexOf("/") + 1);
          hidden.push(src);
          const local = resolveRelative(String(token.attrGet("src") ?? ""), path);
          if (local) {
            const item: NoteLink = { kind: "file", target: local, line, context: "" };
            links.push(item);
            found.push({ item, at });
          }
          break;
        }
        case "link_open": {
          hidden.push(decoded(String(token.attrGet("href") ?? "")));
          const local = resolveRelative(String(token.attrGet("href") ?? ""), path);
          if (local) {
            const note = local.toLowerCase().endsWith(".md") && local.length > 3;
            const item: NoteLink = { kind: note ? "md" : "file", target: note ? local.slice(0, -3) : local, line, context: "" };
            links.push(item);
            found.push({ item, at });
          }
          break;
        }
        // The task checkbox and the open and close markers of emphasis, links and highlights
        // add no text.
      }
    }
    const text = lines.map((l) => l.replace(/\s+/g, " ").trim());
    for (const { item, at } of found) item.context = text[at]!;
    const joined = text.filter(Boolean).join("\n");
    if (row) row.push(joined);
    else if (joined) blocks.push(joined);
  }
  return { text: blocks.join("\n"), hidden: hidden.filter(Boolean).join("\n"), links, tags };
}

function decoded(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

/** What may come right after `#` in a hashtag: letters, digits, `_`, `-` and `/`. */
const TAG_BODY = /^[\p{L}\p{N}_][\p{L}\p{N}_/-]*/u;
/** A `#` right after one of these is not a tag: inside a word, a path or URL, or `##`. */
const BEFORE_TAG = /[\p{L}\p{N}_&/#]/u;

/**
 * Hashtags (Requirements: 16): `#` at the start of the text or after a space or punctuation,
 * then letters, digits, `_`, `-` and `/` (nested tags: `#garden/veg`), with at least one
 * character that is not a digit, so `#1` is not a tag (as in Obsidian). A trailing `-` or `/`
 * is not part of the tag. Never inside code, link text (no link inside a link), escapes
 * (`\\#x`) or entities (`&#35;x`): those are consumed by their own rules first. The token keeps
 * the tag as written, without `#`.
 */
function hashtagRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x23 || state.linkLevel > 0) return false;
  if (start > 0 && BEFORE_TAG.test(state.src[start - 1]!)) return false;
  const tag = TAG_BODY.exec(state.src.slice(start + 1, state.posMax))?.[0].replace(/[/-]+$/, "");
  if (!tag || !/\D/.test(tag)) return false;
  if (!silent) state.push("hashtag", "", 0).meta = { tag };
  state.pos = start + 1 + tag.length;
  return true;
}

const EQUALS = 0x3d;

/**
 * `==highlight==`, rendered as `<mark>`. The same delimiter rules as GFM strikethrough (`~~`),
 * which markdown-it implements: this is its algorithm with `=` as the marker, so highlights nest
 * with emphasis and links the same way.
 */
function markTokenize(state: StateInline, silent: boolean): boolean {
  if (silent || state.src.charCodeAt(state.pos) !== EQUALS) return false;
  const scanned = state.scanDelims(state.pos, true);
  let len = scanned.length;
  if (len < 2) return false;
  if (len % 2) {
    state.push("text", "", 0).content = "=";
    len--;
  }
  for (let i = 0; i < len; i += 2) {
    state.push("text", "", 0).content = "==";
    state.delimiters.push({
      marker: EQUALS,
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.can_open,
      close: scanned.can_close,
    } as Delimiter);
  }
  state.pos += scanned.length;
  return true;
}

function markDelimiters(state: StateInline, delimiters: Delimiter[]): void {
  const loneMarkers: number[] = [];
  for (const start of delimiters) {
    if (start.marker !== EQUALS || start.end === -1) continue;
    const end = delimiters[start.end]!;
    Object.assign(state.tokens[start.token]!, { type: "mark_open", tag: "mark", nesting: 1, markup: "==", content: "" });
    Object.assign(state.tokens[end.token]!, { type: "mark_close", tag: "mark", nesting: -1, markup: "==", content: "" });
    const before = state.tokens[end.token - 1]!;
    if (before.type === "text" && before.content === "=") loneMarkers.push(end.token - 1);
  }
  // A lone `=` left next to a closing marker belongs outside the highlight (`===a==` is `=` + mark).
  while (loneMarkers.length) {
    const i = loneMarkers.pop()!;
    let j = i + 1;
    while (j < state.tokens.length && state.tokens[j]!.type === "mark_close") j++;
    j--;
    if (i !== j) [state.tokens[i], state.tokens[j]] = [state.tokens[j]!, state.tokens[i]!];
  }
}

function markPostProcess(state: StateInline): boolean {
  markDelimiters(state, state.delimiters);
  for (const meta of state.tokens_meta) if (meta?.delimiters) markDelimiters(state, meta.delimiters);
  return true;
}

/** `[[target]]` and `[[target|text]]`, on one line. */
function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b || state.src.charCodeAt(start + 1) !== 0x5b) return false;
  const end = state.src.indexOf("]]", start + 2);
  if (end < 0) return false;
  const inner = state.src.slice(start + 2, end);
  if (!inner.trim() || /[\n[\]]/.test(inner)) return false;
  if (!silent) {
    const bar = inner.indexOf("|");
    const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
    const text = (bar < 0 ? inner : inner.slice(bar + 1)).trim() || target;
    const token = state.push("wikilink", "", 0);
    token.meta = { target, text };
  }
  state.pos = end + 2;
  return true;
}

/**
 * GFM task list items: `- [ ]`, `* [x]`, `1. [ ]`. The checkbox carries the item's source line
 * (`data-line`), so checking it in view mode changes that line of the note (tasks.ts).
 */
function taskListRule(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]!;
    if (inline.type !== "inline" || tokens[i - 1]!.type !== "paragraph_open" || tokens[i - 2]!.type !== "list_item_open") {
      continue;
    }
    const first = inline.children?.[0];
    const match = first?.type === "text" ? /^\[([ xX])\](?: |$)/.exec(first.content) : null;
    if (!first || !match) continue;
    first.content = first.content.slice(match[0].length);
    const box = new state.Token("html_inline", "", 0);
    const line = tokens[i - 2]!.map?.[0] ?? -1;
    box.content = `<input type="checkbox" class="task-checkbox" data-line="${line}"${match[1] === " " ? "" : " checked"}> `;
    inline.children!.unshift(box);
    addClass(tokens[i - 2]!, "task-list-item");
    for (let j = i - 3; j >= 0; j--) {
      const t = tokens[j]!;
      if ((t.type === "bullet_list_open" || t.type === "ordered_list_open") && t.level === tokens[i - 2]!.level - 1) {
        addClass(t, "contains-task-list");
        break;
      }
    }
  }
}

function addClass(token: Token, cls: string): void {
  const current = token.attrGet("class") === null ? null : String(token.attrGet("class"));
  if (!current?.split(" ").includes(cls)) token.attrSet("class", current ? `${current} ${cls}` : cls);
}

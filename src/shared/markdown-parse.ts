import MarkdownIt, { type Delimiter, type StateBlock, type StateCore, type StateInline, type Token } from "markdown-it";
import { readFrontmatter } from "./frontmatter";
import { commentLength, commentText, detailsOpenLine, inlineTag, isDetailsClose, summaryLine, type InlineTag } from "./html-tags";
import { embedPath, resolveRelative, wikilinkPath, searchLinkQuery } from "./links";
import { parseDate } from "./values";
import { widgetKind } from "./widgets";
import { isListFence, parseListLine } from "./list-block";
import { taskState, type TaskState } from "./task-state";
import { mathBlockRule, mathInlineRule } from "./math";
import { iconAt } from "./icons";

/**
 * The Markdown parser shared by the client (rendering, markdown.ts) and the server (the index):
 * CommonMark plus GFM (tables, strikethrough, autolinks, task lists), with wikilinks, embeds
 * (`![[file]]`), hashtags,
 * attributes (`[name: value]`), icons (`icon:car`, icons.ts) and `==highlights==`. A new line inside a paragraph is a line break (`breaks`). Raw HTML is
 * not parsed as HTML (`html: false`), so it is shown as text, except a few tags (html-tags.ts):
 * `html_tag` tokens for the inline ones, `details_*` and `summary_*` for folded sections, and
 * `html_comment`. Each must be closed (inline ones in their paragraph) or it is text again.
 * YAML frontmatter at the top (frontmatter.ts) is a paragraph of its attributes and hashtags.
 * Math (math.ts): `$…$` is a `math_inline` token and `$$ … $$` a `math_block`, nothing inside them
 * a link, a tag or formatting, whether math is on or off.
 */
export function createParser() {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
  md.inline.ruler.before("image", "embed", embedRule);
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  md.inline.ruler.before("link", "hashtag", hashtagRule);
  md.inline.ruler.before("link", "attribute", attributeRule);
  md.inline.ruler.before("linkify", "icon", iconRule);
  md.inline.ruler.at("linkify", linkifyRule);
  md.inline.ruler.before("emphasis", "mark", markTokenize);
  md.inline.ruler2.before("emphasis", "mark", markPostProcess);
  md.inline.ruler.before("html_inline", "html_tag", htmlTagRule);
  md.inline.ruler.after("escape", "math_inline", mathInlineRule);
  md.block.ruler.before("paragraph", "math_block", mathBlockRule, { alt: ["paragraph", "reference", "blockquote", "list"] });
  md.block.ruler.before("table", "frontmatter", frontmatterRule);
  md.renderer.rules.frontmatter = () => "";
  md.block.ruler.before("html_block", "details", detailsRule, { alt: ["paragraph", "reference", "blockquote", "list"] });
  md.core.ruler.after("block", "split_lists", splitListsRule);
  md.core.ruler.after("split_lists", "details_balance", detailsBalanceRule);
  md.core.ruler.after("inline", "task_list", taskListRule);
  md.core.ruler.after("inline", "html_balance", htmlBalanceRule);
  return md;
}

/**
 * The inline Markdown a list block's item may hold (Requirements: 49): `**bold**`, `*italic*`
 * (and `_`), `~~struck~~`, `` `code` `` and `==highlight==`, with `\` escapes, and links as in
 * the note: wikilinks, `[text](address)`, `<address>` and bare addresses. Nothing else: no images
 * or embeds, tags, attributes, icons, math or HTML, so an item stays a line of text (`[due: …]`
 * is words). Drawn by createItemRenderer (client/markdown.ts), its output holds only `strong`,
 * `em`, `s`, `code`, `mark` and `a`.
 */
export function createItemParser() {
  const md = new MarkdownIt("zero", { html: false, linkify: true });
  md.enable(["emphasis", "strikethrough", "backticks", "escape", "link", "autolink", "linkify"]);
  md.inline.ruler.at("linkify", linkifyRule);
  // The `![` of an image or an embed is text, and what follows it no wikilink.
  md.inline.ruler.before("link", "no_image", (state, silent) => {
    if (!state.src.startsWith("![", state.pos)) return false;
    if (!silent) state.pending += "![";
    state.pos += 2;
    return true;
  });
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  md.inline.ruler.before("emphasis", "mark", markTokenize);
  md.inline.ruler2.before("emphasis", "mark", markPostProcess);
  return md;
}

/**
 * Two lists separated by a blank line stay two lists (Requirements: 8). CommonMark joins them
 * into one loose list: the items of both spaced apart, and a numbered list after a blank line
 * counting on from the first (1, 2, then 3, 4). Here a list is split wherever a blank line comes
 * between two of its items, at any depth; each part keeps its own numbering (`start`) and is
 * tight unless blank lines separate the blocks inside its items. A line of only `>` counts as
 * blank, for lists in quotes.
 */
function splitListsRule(state: StateCore): void {
  const lines = state.src.split("\n");
  const blank = (n: number) => n >= 0 && n < lines.length && /^[ \t>]*$/.test(lines[n]!);
  state.tokens = splitLists(state.tokens, blank);
}

function splitLists(tokens: Token[], blank: (line: number) => boolean): Token[] {
  const out: Token[] = [];
  /** The index of the token closing the one opened at `i`. */
  const closing = (i: number, end: number) => {
    const type = tokens[i]!.type.replace(/_open$/, "_close");
    let j = i + 1;
    while (j < end && !(tokens[j]!.type === type && tokens[j]!.level === tokens[i]!.level)) j++;
    return j;
  };
  for (let i = 0; i < tokens.length; i++) {
    const list = tokens[i]!;
    if (list.type !== "bullet_list_open" && list.type !== "ordered_list_open") {
      out.push(list);
      continue;
    }
    const end = closing(i, tokens.length);
    // Its items, as [open, close] indexes, grouped at each blank line before an item.
    const groups: [number, number][][] = [[]];
    for (let k = i + 1; k < end; k++) {
      if (tokens[k]!.type !== "list_item_open" || tokens[k]!.level !== list.level + 1) continue;
      const close = closing(k, end);
      if (groups[0]!.length && blank((tokens[k]!.map?.[0] ?? 0) - 1)) groups.push([]);
      groups.at(-1)!.push([k, close]);
      k = close;
    }
    if (groups.length === 1) {
      out.push(list, ...splitLists(tokens.slice(i + 1, end), blank), tokens[end]!);
      i = end;
      continue;
    }
    for (const group of groups) {
      const [first] = group[0]!;
      const [lastOpen, last] = group.at(-1)!;
      const open = cloneToken(list);
      open.map = [tokens[first]!.map![0], tokens[lastOpen]!.map![1]];
      if (list.type === "ordered_list_open") {
        const start = Number.parseInt(tokens[first]!.info, 10);
        open.attrs = (list.attrs ?? []).filter(([name]) => name !== "start");
        if (Number.isFinite(start) && start !== 1) open.attrs.push(["start", String(start)]);
      }
      const items = tokens.slice(first, last + 1);
      // The whole list was loose (a blank line between items); this part may not be.
      const tight = group.every(([a, b]) => itemTight(tokens, a, b, blank));
      for (const t of items) {
        if ((t.type === "paragraph_open" || t.type === "paragraph_close") && t.level === list.level + 2) t.hidden = tight;
      }
      out.push(open, ...splitLists(items, blank), cloneToken(tokens[end]!));
    }
    i = end;
  }
  return out;
}

/** Whether the item between `open` and `close` has no blank line between the blocks in it. */
function itemTight(tokens: Token[], open: number, close: number, blank: (line: number) => boolean): boolean {
  const level = tokens[open]!.level + 1;
  let seen = false;
  for (let k = open + 1; k < close; k++) {
    const t = tokens[k]!;
    if (t.level !== level || t.nesting === -1 || !t.map) continue;
    if (seen && blank(t.map[0] - 1)) return false;
    seen = true;
  }
  return true;
}

function cloneToken(t: Token): Token {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(t) as object) as Token, t);
  copy.attrs = t.attrs ? t.attrs.map(([name, value]) => [name, value] as [string, string]) : null;
  return copy;
}

/** The configured markdown-it instance. */
export type Parser = ReturnType<typeof createParser>;

let itemParser: ReturnType<typeof createItemParser> | null = null;

/** A list block's items as inline tokens, each at its source line: their formatting and links read as a paragraph's. */
function listItemTokens(fence: Token): Token[] {
  itemParser ??= createItemParser();
  const first = (fence.map?.[0] ?? 0) + 1;
  return fence.content.split("\n").flatMap((line, i) => {
    const item = parseListLine(line);
    if (!item) return [];
    const tokens = itemParser!.parseInline(item.text, {});
    for (const token of tokens) token.map = [first + i, first + i + 1];
    return tokens;
  });
}

/** A link from a note to another note, or to a file (an image, an attachment), found in its Markdown. */
export interface NoteLink {
  /**
   * `wiki`: a wikilink; `md`: a relative link to a note; `file`: a relative link or image to any
   * other file; `embed`: a file embedded by name (`![[seedlings.png]]`).
   */
  kind: "wiki" | "md" | "file" | "embed";
  /**
   * Wikilink: the target as written, without `#heading` or `.md`. Markdown link: the resolved
   * note path. File: the resolved path inside the notes folder, with its extension. Embed: the
   * file as written (embedPath), resolved against the files that exist (resolveEmbed).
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

/** An attribute, `[name: value]` (Requirements: 19). */
export interface NoteAttribute {
  /** Lowercased. */
  name: string;
  /** As written, trimmed. */
  value: string;
  line: number;
  /** The first line of the list item it belongs to, or null when it belongs to the note. */
  itemLine: number | null;
  /** Its line as plain text. */
  context: string;
}

/** A task: a GFM task-list item (`- [ ] text`). */
export interface NoteTask {
  /** The item's first line, as `itemLine` of its attributes. */
  line: number;
  /** The first line of the task it is nested in, if any. */
  parentLine: number | null;
  /** Its text (first paragraph) as plain text, without its attributes. */
  text: string;
  state: TaskState;
  /** Its own `[due: …]` as a date (values.ts), or null. */
  due: string | null;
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
  /** For each line of `text`, the source line (from 0) it comes from. */
  textLines: number[];
  /**
   * What the note holds but does not show as text, still worth finding: the addresses of images
   * and links (decoded, so `attachments/hills-at-sunset.png`, `seed-list.txt`), and the text of
   * comments (`<!-- … -->`). One per line.
   */
  hidden: string;
  links: NoteLink[];
  tags: NoteTag[];
  attributes: NoteAttribute[];
  tasks: NoteTask[];
}

/**
 * A note's plain text, links, hashtags, attributes and tasks, from its parsed tokens, so they follow exactly the
 * rules of the rendered view: nothing inside code (blocks or inline) is a link or a tag. Links
 * to the note's own headings (`[[#Heading]]`) and to other sites are left out. `path` is the note's own path, to resolve relative links.
 */
export function extractNote(md: Parser, source: string, path: string): NoteText {
  const links: NoteLink[] = [];
  const tags: NoteTag[] = [];
  /** The plain text, line by line, with the source line of each. */
  const out: { text: string; line: number }[] = [];
  const hidden: string[] = [];
  const attributes: NoteAttribute[] = [];
  const tasks: NoteTask[] = [];
  /** The list items around the current block, innermost last; `task` when it is one. */
  const items: { line: number; task: NoteTask | null }[] = [];
  /** Table cells of the current row, joined into one line when the row ends. */
  let row: string[] | null = null;
  let rowLine = 0;
  let blockLine = 0;
  // A list block's items are the note's words, found by a search, and their links its links, but
  // they are not tasks: no state, no due date (list-block.ts). One line each, at its source line.
  const blocks = md.parse(source, {}).flatMap((token) => (token.type === "fence" && isListFence(token.info) ? listItemTokens(token) : token));
  for (const block of blocks) {
    // Inline tokens in table cells have no line of their own: they use their row's.
    if (block.map) blockLine = block.map[0];
    if (block.type === "frontmatter") hidden.push(block.content);
    if (block.type === "list_item_open") {
      items.push({ line: block.map?.[0] ?? blockLine, task: null });
      continue;
    }
    if (block.type === "list_item_close") {
      items.pop();
      continue;
    }
    if (block.type === "tr_open") {
      row = [];
      rowLine = blockLine;
    } else if (block.type === "tr_close" && row) {
      out.push({ text: row.filter(Boolean).join("  "), line: rowLine });
      row = null;
    } else if (block.type === "fence" && widgetKind(block.info)) {
      // A widget's text is a search or a setting, not the note's content: searching for its
      // words must not find the note that holds it (widgets.ts).
    } else if (block.type === "math_block") {
      // Its lines as written, without the `$$`.
      block.markup.split("\n").forEach((text, i) => {
        text = text.replace(/^\$\$|\$\$$/g, "").trim();
        if (text) out.push({ text, line: blockLine + i });
      });
    } else if (block.type === "fence" || block.type === "code_block") {
      // A fence's code starts on the line after its opening ```.
      const first = blockLine + (block.type === "fence" ? 1 : 0);
      block.content
        .replace(/\n$/, "")
        .split("\n")
        .forEach((text, i) => out.push({ text, line: first + i }));
    }
    if (block.type !== "inline" || !block.children) continue;

    // The block's text, line by line (soft and hard breaks), and what each line holds. `bare`
    // is the same text without attributes: a task's text.
    const lines = [""];
    const bare = [""];
    const item = items.at(-1) ?? null;
    // The first paragraph of a task item starts with its checkbox (taskListRule).
    const box = block.children[0];
    if (item && !item.task && box?.type === "html_inline" && box.content.includes("task-checkbox")) {
      const parent = items.slice(0, -1).findLast((i) => i.task);
      item.task = { line: item.line, parentLine: parent?.line ?? null, text: "", state: boxState(box.content), due: null };
      tasks.push(item.task);
    }
    const startsTask = item?.task?.text === "" && box?.type === "html_inline";
    const found: { item: { context: string }; at: number }[] = [];
    let line = blockLine;
    for (const token of block.children) {
      const at = lines.length - 1;
      const before = lines[at]!.length;
      switch (token.type) {
        case "text":
        case "text_special":
        case "code_inline":
        case "math_inline":
          lines[at] += token.content;
          break;
        case "softbreak":
        case "hardbreak":
        case "comment_break":
          lines.push("");
          bare.push("");
          line++;
          break;
        case "html_tag":
          // The allowed tags add no text; a line break inside a line (a table cell) separates words.
          if (token.tag === "br") lines[at] += " ";
          break;
        case "html_comment":
          // Not shown, so not in the text or a snippet, but still found by a search.
          hidden.push(commentText(token.content));
          // Its own lines are source lines too: empty ones in the text, which are left out.
          for (let n = token.content.split("\n").length - 1; n > 0; n--) {
            lines.push("");
            bare.push("");
            line++;
          }
          break;
        case "attribute": {
          const { name, value } = token.meta as { name: string; value: string };
          lines[at] += `${name}: ${value}`;
          const attribute = { name: name.toLowerCase(), value, line, itemLine: item?.line ?? null, context: "" };
          attributes.push(attribute);
          found.push({ item: attribute, at });
          continue; // Not in `bare`.
        }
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
        case "search_link":
          // Its text as shown; a search is no link to a note.
          lines[at] += (token.meta as { text: string }).text;
          break;
        case "embed": {
          // As an image: its alternative text, or its file name.
          const meta = token.meta as EmbedMeta;
          const target = embedPath(meta.target);
          lines[at] += meta.alt || target.slice(target.lastIndexOf("/") + 1);
          hidden.push(target);
          if (target) {
            const item: NoteLink = { kind: "embed", target, line, context: "" };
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
      bare[bare.length - 1] += lines[at]!.slice(before);
    }
    const text = lines.map((l) => l.replace(/\s+/g, " ").trim());
    if (startsTask) item!.task!.text = bare.join(" ").replace(/\s+/g, " ").trim();
    for (const { item, at } of found) item.context = text[at]!;
    if (row) row.push(text.filter(Boolean).join("\n"));
    else text.forEach((t, i) => t && out.push({ text: t, line: blockLine + i }));
  }
  for (const task of tasks) {
    const due = attributes.find((a) => a.itemLine === task.line && a.name === "due");
    task.due = due ? parseDate(due.value) : null;
  }
  return {
    text: out.map((o) => o.text).join("\n"),
    textLines: out.map((o) => o.line),
    hidden: hidden.filter(Boolean).join("\n"),
    links,
    tags,
    attributes,
    tasks,
  };
}

function decoded(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

/**
 * `[name: value]` at the current position: the name (a letter, then letters, digits, `_` or
 * `-`), a colon right after it, a value without `]` or a line break, not empty once trimmed.
 */
const ATTRIBUTE = /^\[(\p{L}[\p{L}\p{N}_-]*):([^\]\n]*)\]/u;

/**
 * Attributes (Requirements: 19): `[name: value]`. Not inside code, and not when a link follows
 * (`[name: x](url)` or `[name: x][ref]` stay links) or inside a link's text. `[x]` and `[ ]`
 * have no colon, so task checkboxes are not attributes. The token keeps the name and value as
 * written (the value trimmed).
 */
function attributeRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  // Silent: markdown-it is scanning a link's text (`[see [a: b]](url)`). Consuming the
  // attribute there would read as a nested link and cancel the outer one.
  if (silent || state.src.charCodeAt(start) !== 0x5b || state.linkLevel > 0) return false;
  const m = ATTRIBUTE.exec(state.src.slice(start, state.posMax));
  if (!m || !m[2]!.trim()) return false;
  const next = state.src.charCodeAt(start + m[0].length);
  if (next === 0x28 || next === 0x5b) return false;
  state.push("attribute", "", 0).meta = { name: m[1], value: m[2]!.trim(), ...touching(state.src, start, start + m[0].length) };
  state.pos = start + m[0].length;
  return true;
}

/**
 * Whether text touches the pill drawn for `src[start, end)` (a hashtag or an attribute) on
 * either side, with no space between: the pill then keeps within its characters on that side,
 * or it would paint over the character before it (markdown.ts, styles.css).
 */
function touching(src: string, start: number, end: number): { touchesStart: boolean; touchesEnd: boolean } {
  // Emphasis and highlight marks (`**#tag**`, `==[a: b]==`) are not shown: they touch nothing.
  const text = (i: number) => i >= 0 && i < src.length && !/[\s*_~=]/.test(src[i]!);
  return { touchesStart: text(start - 1), touchesEnd: text(end) };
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
  if (!silent) state.push("hashtag", "", 0).meta = { tag, ...touching(state.src, start, start + 1 + tag.length) };
  state.pos = start + 1 + tag.length;
  return true;
}

const COLON = 0x3a;

/**
 * Web addresses written bare (`https://example.com`) become links: markdown-it's own linkify rule,
 * but an address ends before a `~` run at its end, as GFM's autolinks do, and before a closing
 * `==` when a highlight was opened earlier in the paragraph, so `~~see https://example.com~~` and
 * `==see https://example.com==` keep their strike-through and highlight (the marks were taken as
 * part of the address, and the formatting never closed). Trailing `*` are left out as before; an
 * address ending in `==` outside a highlight (`?t=YWJj==`) keeps them. `_see https://example.com_`
 * links the address too, which linkify-it alone refuses.
 */
function linkifyRule(state: StateInline, silent: boolean): boolean {
  if (!state.md.options.linkify || state.linkLevel > 0) return false;
  const pos = state.pos;
  if (pos + 3 > state.posMax || state.src.charCodeAt(pos) !== COLON || state.src.slice(pos + 1, pos + 3) !== "//") return false;
  const protoMin = pos - Math.min(10, state.pending.length, pos);
  let protoStart = pos;
  while (protoStart > protoMin && /[A-Za-z0-9+.-]/.test(state.src[protoStart - 1]!)) protoStart--;
  if (protoStart === pos || !/[A-Za-z]/.test(state.src[protoStart]!)) return false;
  const protoLength = pos - protoStart;
  // With `_` closing emphasis right after it, linkify-it finds no address at all (`example.com_`
  // is no host): looked for again without the marks that end the word.
  const word = /^\S*/.exec(state.src.slice(protoStart))![0];
  const link = state.md.linkify.matchAtStart(state.src.slice(protoStart)) ?? state.md.linkify.matchAtStart(word.replace(/[_*~]+$/, ""));
  if (!link) return false;
  let url = link.url;
  if (url.length <= protoLength) return false;
  url = url.replace(/[*~]+$/, "");
  if (url.endsWith("==") && state.src.slice(0, protoStart).includes("==")) url = url.replace(/=+$/, "");
  if (url.length <= protoLength + 2) return false;
  const fullUrl = state.md.normalizeLink(url);
  if (!state.md.validateLink(fullUrl)) return false;
  if (!silent) {
    state.pending = state.pending.slice(0, -protoLength);
    const open = state.push("link_open", "a", 1);
    open.attrs = [["href", fullUrl]];
    open.markup = "linkify";
    open.info = "auto";
    state.push("text", "", 0).content = state.md.normalizeLinkText(url);
    const close = state.push("link_close", "a", -1);
    close.markup = "linkify";
    close.info = "auto";
  }
  state.pos += url.length - protoLength;
  return true;
}

/**
 * Icons (Requirements: 51): `icon:car`, `icon:bell/outline` (icons.ts, iconAt, for the rule). The
 * text rule reads `icon` as plain text up to the colon, where this rule takes it back, as
 * markdown-it's linkify does with a scheme. Never inside code, escapes (`icon\:car`), wikilinks,
 * tags or attributes, read by their own rules first. Allowed in a link's text. The token keeps
 * the name and whether it is the outline style; it adds no text to the note (extractNote).
 */
function iconRule(state: StateInline, silent: boolean): boolean {
  const pos = state.pos;
  if (state.src.charCodeAt(pos) !== COLON || !state.pending.endsWith("icon")) return false;
  const icon = iconAt(state.src, pos - 4);
  if (!icon || icon.end > state.posMax) return false;
  if (!silent) {
    state.pending = state.pending.slice(0, -4);
    state.push("icon", "", 0).meta = { name: icon.name, outline: icon.outline };
  }
  state.pos = icon.end;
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

/** What an embed token carries (embedRule). */
export type EmbedMeta = {
  /** The file as written, before `|`. */
  target: string;
  /** The text after `|`, or "" (also when it is a size). */
  alt: string;
  /** A size after `|` (`|300`, `|300x200`, as in Obsidian), in pixels, or null. */
  width: number | null;
  height: number | null;
};

/**
 * `![[file]]`, `![[file|alt text]]` and `![[file|300]]` (`|300x200`): a file embedded by name
 * (Requirements: 12), on one line. What follows `|` is the alternative text, or a size in pixels
 * when it is a number (or two, with `x`), as Obsidian reads it.
 */
function embedRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x21 || state.src.charCodeAt(start + 1) !== 0x5b || state.src.charCodeAt(start + 2) !== 0x5b) {
    return false;
  }
  const end = state.src.indexOf("]]", start + 3);
  if (end < 0 || end > state.posMax) return false;
  const inner = state.src.slice(start + 3, end);
  if (/[\n[\]]/.test(inner)) return false;
  const bar = inner.indexOf("|");
  const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
  // `![[?…]]` embeds nothing: a `!`, then a link to a search.
  if (!target || searchLinkQuery(target) !== null) return false;
  if (!silent) {
    const after = bar < 0 ? "" : inner.slice(bar + 1).trim();
    const size = /^(\d{1,5})(?:x(\d{1,5}))?$/.exec(after);
    const meta: EmbedMeta = {
      target,
      alt: size ? "" : after,
      width: size ? Number(size[1]) : null,
      height: size?.[2] ? Number(size[2]) : null,
    };
    state.push("embed", "", 0).meta = meta;
  }
  state.pos = end + 2;
  return true;
}

/** `[[target]]` and `[[target|text]]`, on one line; `[[?query]]` and `[[?query|text]]` link to a search (Requirements: 61). */
function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b || state.src.charCodeAt(start + 1) !== 0x5b) return false;
  const end = state.src.indexOf("]]", start + 2);
  if (end < 0) return false;
  const inner = state.src.slice(start + 2, end);
  if (!inner.trim() || /[\n[\]]/.test(inner)) return false;
  const bar = inner.indexOf("|");
  const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
  const query = searchLinkQuery(target);
  if (query === "") return false;
  if (!silent && query !== null) {
    const text = (bar < 0 ? "" : inner.slice(bar + 1)).trim() || query;
    state.push("search_link", "", 0).meta = { query, text };
  } else if (!silent) {
    const text = (bar < 0 ? inner : inner.slice(bar + 1)).trim() || target;
    const token = state.push("wikilink", "", 0);
    token.meta = { target, text };
  }
  state.pos = end + 2;
  return true;
}

/**
 * GFM task list items: `- [ ]`, `* [x]`, `1. [ ]`, and `[/]` (in progress) and `[-]` (cancelled),
 * shared/task-state.ts. The checkbox carries the item's source line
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
    const match = first?.type === "text" ? /^\[([ xX/-])\](?: |$)/.exec(first.content) : null;
    if (!first || !match) continue;
    first.content = first.content.slice(match[0].length);
    const box = new state.Token("html_inline", "", 0);
    const line = tokens[i - 2]!.map?.[0] ?? -1;
    const task = taskState(match[1]!);
    // Checked: closed (done or cancelled). In progress and cancelled are told apart by `data-state`.
    const closed = task === "done" || task === "cancelled";
    const marked = task === "doing" || task === "cancelled" ? ` data-state="${task}"` : "";
    box.content = `<input type="checkbox" class="task-checkbox" data-line="${line}"${marked}${closed ? " checked" : ""}> `;
    inline.children!.unshift(box);
    if (task === "cancelled") {
      // Its text, without its sub-items, struck through (styles.css).
      const open = new state.Token("html_inline", "", 0);
      open.content = '<span class="task-cancelled-text">';
      const close = new state.Token("html_inline", "", 0);
      close.content = "</span>";
      inline.children!.splice(1, 0, open);
      inline.children!.push(close);
    }
    addClass(tokens[i - 2]!, "task-list-item");
    if (marked) addClass(tokens[i - 2]!, `task-${task}`);
    for (let j = i - 3; j >= 0; j--) {
      const t = tokens[j]!;
      if ((t.type === "bullet_list_open" || t.type === "ordered_list_open") && t.level === tokens[i - 2]!.level - 1) {
        addClass(t, "contains-task-list");
        break;
      }
    }
  }
}

/** A task's state from the checkbox taskListRule made for it. */
function boxState(html: string): TaskState {
  const marked = /data-state="(doing|cancelled)"/.exec(html);
  if (marked) return marked[1] as TaskState;
  return html.includes(" checked") ? "done" : "open";
}

function addClass(token: Token, cls: string): void {
  const current = token.attrGet("class") === null ? null : String(token.attrGet("class"));
  if (!current?.split(" ").includes(cls)) token.attrSet("class", current ? `${current} ${cls}` : cls);
}

/** An allowed inline tag (`html_tag`, its InlineTag in `meta`) or a comment (`html_comment`); other HTML stays text. */
function htmlTagRule(state: StateInline, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false;
  const rest = state.src.slice(state.pos, state.posMax);
  const comment = commentLength(rest);
  const tag = comment ? null : inlineTag(rest);
  const length = comment || tag?.length;
  if (!length) return false;
  if (!silent) {
    const token = state.push(tag ? "html_tag" : "html_comment", tag?.name ?? "", 0);
    token.content = rest.slice(0, length);
    token.meta = tag;
  }
  state.pos += length;
  return true;
}

/**
 * Inline tags pair up within their paragraph, as delimiters do: a closing tag closes the last
 * open one of its name, and the tags opened after that one and still open are text; a closing
 * tag with nothing to close, and a tag left open, are text (as they are in the editor,
 * markdown-syntax.ts). A paragraph of comments only is hidden, so it leaves no gap.
 */
function htmlBalanceRule(state: StateCore): void {
  const asText = (t: Token) => {
    t.type = "text";
    t.tag = "";
    t.meta = null;
  };
  state.tokens.forEach((block, i) => {
    if (block.type !== "inline" || !block.children) return;
    const open: Token[] = [];
    for (const t of block.children) {
      if (t.type !== "html_tag" || t.tag === "br") continue;
      if (!(t.meta as InlineTag).closing) open.push(t);
      else {
        const at = open.findLastIndex((o) => o.tag === t.tag);
        if (at < 0) asText(t);
        else open.splice(at).slice(1).forEach(asText);
      }
    }
    open.forEach(asText);
    // A comment on lines of its own inside a paragraph hides one of the line breaks around it
    // (`comment_break`, still a new line for the index), so it leaves no empty line.
    const isBreak = (t?: Token) => t?.type === "softbreak" || t?.type === "hardbreak";
    const children = block.children;
    children.forEach((t, k) => {
      const [before, after] = [children[k - 1], children[k + 1]];
      if (t.type !== "html_comment" || !(before === undefined || isBreak(before)) || !(after === undefined || isBreak(after))) return;
      const hide = after ?? before;
      if (hide) hide.type = "comment_break";
    });
    const kinds = new Set(children.map((t) => t.type));
    kinds.delete("softbreak");
    kinds.delete("hardbreak");
    kinds.delete("comment_break");
    if (kinds.size === 1 && kinds.has("html_comment") && state.tokens[i - 1]?.type === "paragraph_open" && state.tokens[i + 1]?.type === "paragraph_close") {
      for (const t of children) if (isBreak(t)) t.type = "comment_break";
      state.tokens[i - 1]!.hidden = true;
      state.tokens[i + 1]!.hidden = true;
    }
  });
}

/**
 * A folded section: a `<details>` line (`<details open>` opens it unfolded), with its
 * `<summary>…</summary>` on the same line or the next, and a `</details>` line. Markdown in
 * between is parsed as usual. The tokens leave the nesting level alone (the list rules count on
 * it), and detailsBalanceRule pairs them.
 */
function detailsRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const lineText = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]);
  const text = lineText(startLine);
  if (text.charCodeAt(0) !== 0x3c /* < */) return false;
  const close = isDetailsClose(text);
  const open = close ? null : detailsOpenLine(text);
  if (!close && !open) return false;
  if (silent) return true;
  const push = (type: string, tag: string, nesting: 1 | 0 | -1, map: [number, number]) => {
    const token = new state.Token(type, tag, nesting);
    token.level = state.level;
    token.block = true;
    token.map = map;
    state.tokens.push(token);
    return token;
  };
  let next = startLine + 1;
  if (close) push("details_close", "details", -1, [startLine, next]);
  else {
    let summary = open!.summary;
    let summaryLineNo = startLine;
    if (summary === undefined && next < endLine && state.sCount[next]! >= state.blkIndent && state.sCount[next]! - state.blkIndent < 4) {
      const s = summaryLine(lineText(next));
      if (s) {
        summary = s.text;
        summaryLineNo = next++;
      }
    }
    const details = push("details_open", "details", 1, [startLine, next]);
    if (open!.open) details.attrSet("open", "");
    if (summary !== undefined) {
      push("summary_open", "summary", 1, [summaryLineNo, summaryLineNo + 1]);
      const inline = push("inline", "", 0, [summaryLineNo, summaryLineNo + 1]);
      inline.block = false;
      inline.content = summary.trim();
      inline.children = [];
      push("summary_close", "summary", -1, [summaryLineNo, summaryLineNo + 1]);
    }
  }
  state.line = next;
  return true;
}

/**
 * YAML frontmatter (frontmatter.ts), at the very top of the note: a `frontmatter` token holding
 * the values that are neither attributes nor tags (for the search only), then one paragraph of
 * its attributes and hashtags, as if written on a line of their own (`attribute` and `hashtag`
 * tokens, so the index and the view read them as written in the note), with no paragraph when
 * there are none. Each property keeps its key's line for the index: the lines between are
 * `comment_break`s, new lines for extractNote that the renderer leaves out, so the pills wrap
 * as one block. Its values are data: never parsed as Markdown.
 */
function frontmatterRule(state: StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
  if (startLine !== 0 || state.level !== 0 || state.bMarks[0] !== 0 || state.sCount[0] !== 0) return false;
  const front = readFrontmatter(state.src);
  if (!front) return false;
  if (silent) return true;
  const map: [number, number] = [0, front.lines];
  const marker = state.push("frontmatter", "", 0);
  marker.map = map;
  marker.block = true;
  marker.content = front.hidden.join("\n");
  if (front.properties.length) {
    const open = state.push("paragraph_open", "p", 1);
    open.map = map;
    open.attrSet("class", "frontmatter");
    const inline = state.push("inline", "", 0);
    inline.map = map;
    inline.content = "";
    const children: Token[] = (inline.children = []);
    const sides = { touchesStart: false, touchesEnd: false };
    const text = (content: string) => children.push(Object.assign(new state.Token("text", "", 0), { content }));
    let line = 0;
    for (const property of front.properties) {
      if (children.length) text(" ");
      for (; line < property.line; line++) children.push(new state.Token("comment_break", "", 0));
      property.values.forEach((value, i) => {
        if (i) text(" ");
        const token = new state.Token(property.kind === "tags" ? "hashtag" : "attribute", "", 0);
        token.meta = property.kind === "tags" ? { tag: value, ...sides } : { name: property.name, value, ...sides };
        children.push(token);
      });
    }
    state.push("paragraph_close", "p", -1);
  }
  state.line = front.lines;
  return true;
}

/**
 * `<details>` and `</details>` pair up inside the same block (the note, a list item, a quote):
 * a section left open is closed at the end of that block, and a `</details>` with nothing to
 * close is a paragraph showing it as text.
 */
function detailsBalanceRule(state: StateCore): void {
  const out: Token[] = [];
  /** For each block the tokens are in, innermost last, the sections open in it. */
  const frames: Token[][] = [[]];
  const closeAll = (frame: Token[], before: Token) => {
    for (const open of frame.reverse()) {
      const close = new state.Token("details_close", "details", -1);
      close.level = before.level;
      close.block = true;
      close.map = open.map;
      out.push(close);
    }
  };
  for (const token of state.tokens) {
    if (token.type === "details_open") frames.at(-1)!.push(token);
    else if (token.type === "details_close") {
      if (!frames.at(-1)!.pop()) {
        const p = new state.Token("paragraph_open", "p", 1);
        const inline = new state.Token("inline", "", 0);
        const pc = new state.Token("paragraph_close", "p", -1);
        for (const t of [p, inline, pc]) {
          t.level = token.level;
          t.map = token.map;
          t.block = t !== inline;
        }
        inline.content = "</details>";
        inline.children = [];
        out.push(p, inline, pc);
        continue;
      }
    } else if (token.type.startsWith("summary_")) {
      // Part of its section's opening.
    } else if (token.nesting === 1) frames.push([]);
    else if (token.nesting === -1 && frames.length > 1) closeAll(frames.pop()!, token);
    out.push(token);
  }
  closeAll(frames[0]!, out.at(-1) ?? new state.Token("", "", 0));
  state.tokens = out;
}

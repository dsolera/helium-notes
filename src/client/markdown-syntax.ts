/** Markdown syntax the editor's parser (@lezer/markdown) needs on top of GFM. */
import { searchLinkQuery } from "../shared/links";
import { styleTags, Tag, tags as t } from "@lezer/highlight";
import type { BlockContext, Element, MarkdownConfig } from "@lezer/markdown";
import { readFrontmatter } from "../shared/frontmatter";
import { commentLength, detailsOpenLine, INLINE_TAGS, inlineTag, isDetailsClose, summaryLine } from "../shared/html-tags";
import { inlineMathEnd } from "../shared/math";
import { iconAt } from "../shared/icons";

/** Text inside `==highlight==`. */
export const highlightTag = Tag.define();

/** A `#hashtag`. */
export const hashtagTag = Tag.define();

/** A formula's TeX, between `$` or on `$$` lines. */
export const mathTag = Tag.define();

/**
 * Math (Requirements: 48) for the editor's Markdown parser, as view mode reads it (math.ts):
 * `$…$` by Pandoc's rules, its dollars dimmed; a `$$` dimmed too, the formula's lines between
 * `$$` lines left plain. Coloured whether math is on or off: the text is the same.
 */
export const InlineMath: MarkdownConfig = {
  defineNodes: [
    { name: "InlineMath", style: { "InlineMath/...": mathTag } },
    { name: "MathMark", style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: "InlineMath",
      parse(cx, next, pos) {
        if (next !== 36) return -1;
        if (cx.char(pos + 1) === 36) return cx.addElement(cx.elt("MathMark", pos, pos + 2));
        if (pos > cx.offset && cx.char(pos - 1) === 36) return -1;
        const text = cx.slice(pos, cx.end);
        const end = inlineMathEnd(text, 0, text.length);
        if (end < 0) return -1;
        return cx.addElement(cx.elt("InlineMath", pos, pos + end + 1, [cx.elt("MathMark", pos, pos + 1), cx.elt("MathMark", pos + end, pos + end + 1)]));
      },
      before: "Emphasis",
    },
  ],
};

const PUNCTUATION = /[\p{P}\p{S}]/u;

/** One shared object: Lezer pairs opening and closing delimiters by identity. */
const HighlightDelimiter = { resolve: "Highlight", mark: "HighlightMark" };

/**
 * `==highlight==` for the editor's Markdown parser, with the same delimiter rules as `~~`
 * (modelled on @lezer/markdown's Strikethrough), matching view mode (markdown.ts).
 */
export const Highlight: MarkdownConfig = {
  defineNodes: [
    { name: "Highlight", style: { "Highlight/...": highlightTag } },
    { name: "HighlightMark", style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: "Highlight",
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        const pBefore = PUNCTUATION.test(before);
        const pAfter = PUNCTUATION.test(after);
        return cx.addDelimiter(
          HighlightDelimiter,
          pos,
          pos + 2,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter),
        );
      },
      after: "Emphasis",
    },
  ],
};

/** The same rule as view mode's (hashtagRule in markdown-parse.ts). */
const TAG_BODY = /^[\p{L}\p{N}_][\p{L}\p{N}_/-]*/u;
const BEFORE_TAG = /[\p{L}\p{N}_&/#]/u;

/**
 * `#hashtags` for the editor's Markdown parser, with view mode's rule (markdown-parse.ts): `#`
 * not after a letter, digit, `_`, `&`, `/` or `#`, then letters, digits, `_`, `-` and `/`, not
 * digits only, without a trailing `-` or `/`. Code, escapes and entities are parsed by their
 * own rules first, and a `#` inside a link's text is not a tag.
 */
export const Hashtag: MarkdownConfig = {
  defineNodes: [{ name: "Hashtag", style: hashtagTag }],
  parseInline: [
    {
      name: "Hashtag",
      parse(cx, next, pos) {
        if (next !== 35 || cx.hasOpenLink) return -1;
        if (pos > cx.offset && BEFORE_TAG.test(cx.slice(pos - 1, pos))) return -1;
        const tag = TAG_BODY.exec(cx.slice(pos + 1, cx.end))?.[0].replace(/[/-]+$/, "");
        if (!tag || !/\D/.test(tag)) return -1;
        return cx.addElement(cx.elt("Hashtag", pos, pos + 1 + tag.length));
      },
    },
  ],
};

/** An icon, `icon:car`. */
export const iconTag = Tag.define();

/**
 * `icon:car` and `icon:bell/outline` for the editor's Markdown parser, with view mode's rule
 * (iconAt in icons.ts, markdown-parse.ts): not inside a word, a path or an address. Code and
 * escapes (`icon\:car`) are parsed by their own rules first.
 */
export const Icon: MarkdownConfig = {
  defineNodes: [{ name: "Icon", style: iconTag }],
  parseInline: [
    {
      name: "Icon",
      parse(cx, next, pos) {
        if (next !== 105 || cx.slice(pos, pos + 5) !== "icon:") return -1;
        const text = cx.slice(cx.offset, cx.end);
        const icon = iconAt(text, pos - cx.offset);
        return icon ? cx.addElement(cx.elt("Icon", pos, cx.offset + icon.end)) : -1;
      },
    },
  ],
};

/** An attribute, `[name: value]`, its opening and closing brackets and `name:` inside it. */
export const attributeTag = Tag.define();
export const attributeNameTag = Tag.define();
export const attributeOpenTag = Tag.define();
export const attributeCloseTag = Tag.define();

/** The same rule as view mode's (attributeRule in markdown-parse.ts). */
const ATTRIBUTE = /^\[(\p{L}[\p{L}\p{N}_-]*):([^\]\n]*)\]/u;

/**
 * `[name: value]` attributes for the editor's Markdown parser, with view mode's rule
 * (markdown-parse.ts): a name, a colon right after it, a value that is not empty, and no link
 * after it (`[a: b](url)` stays a link) or around it. The node covers the whole attribute, with
 * the brackets (`AttributeOpen`, `AttributeClose`) and `name:` (`AttributeName`) as parts, so
 * the editor can dim them, and round the pill's two ends only (styles.css).
 */
export const Attribute: MarkdownConfig = {
  defineNodes: [
    { name: "Attribute", style: { "Attribute/...": attributeTag } },
    { name: "AttributeName", style: attributeNameTag },
    { name: "AttributeOpen", style: attributeOpenTag },
    { name: "AttributeClose", style: attributeCloseTag },
  ],
  parseInline: [
    {
      name: "Attribute",
      parse(cx, next, pos) {
        if (next !== 91 || cx.hasOpenLink) return -1;
        const m = ATTRIBUTE.exec(cx.slice(pos, cx.end));
        if (!m || !m[2]!.trim()) return -1;
        const end = pos + m[0].length;
        const after = cx.char(end);
        if (after === 40 || after === 91) return -1;
        const nameEnd = pos + 1 + m[1]!.length + 1;
        return cx.addElement(
          cx.elt("Attribute", pos, end, [
            cx.elt("AttributeOpen", pos, pos + 1),
            cx.elt("AttributeName", pos + 1, nameEnd),
            cx.elt("AttributeClose", end - 1, end),
          ]),
        );
      },
      before: "Link",
    },
  ],
};

/**
 * The inside of a wikilink or embed, as view mode reads it: on one line, no bracket in it, not
 * empty (an embed's target before `|` not empty either).
 */
function linkInner(inner: string, embed: boolean): boolean {
  const query = searchLinkQuery(inner.split("|")[0]!);
  // `![[?…]]` is a `!` and a link to a search, and `[[?]]` text.
  if (embed ? query !== null : query === "") return false;
  return !/[\n[\]]/.test(inner) && !!(embed ? inner.split("|")[0]! : inner).trim();
}

/**
 * `[[Note]]` wikilinks for the editor's Markdown parser, with view mode's rule (wikilinkRule in
 * markdown-parse.ts): `[[`, a target that is not empty, `]]` on the same line, no bracket in
 * between. One `Link` node with `[[` and `]]` as its marks, so the brackets are coloured as a
 * pair; without it the parser reads a link `[Note]` between two plain brackets. The inside is
 * not parsed further: a `#` after `|` is not a tag, as in view mode.
 */
export const Wikilink: MarkdownConfig = {
  parseInline: [
    {
      name: "Wikilink",
      parse(cx, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const close = cx.slice(pos + 2, cx.end).indexOf("]]");
        if (close < 0 || !linkInner(cx.slice(pos + 2, pos + 2 + close), false)) return -1;
        const end = pos + 2 + close + 2;
        return cx.addElement(cx.elt("Link", pos, end, [cx.elt("LinkMark", pos, pos + 2), cx.elt("LinkMark", end - 2, end)]));
      },
      before: "Link",
    },
  ],
};

/**
 * `![[file]]` embeds for the editor's Markdown parser, with view mode's rule (embedRule in
 * markdown-parse.ts), as Wikilink: one `Image` node with `![[` and `]]` as its marks. Without
 * it the parser reads an image.
 */
export const Embed: MarkdownConfig = {
  parseInline: [
    {
      name: "Embed",
      parse(cx, next, pos) {
        if (next !== 33 || cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91) return -1;
        const close = cx.slice(pos + 3, cx.end).indexOf("]]");
        if (close < 0) return -1;
        const inner = cx.slice(pos + 3, pos + 3 + close);
        // A `!` before a link to a search is text: passed over, or the parser reads an image.
        if (searchLinkQuery(inner.split("|")[0]!) && linkInner(inner, false)) return pos + 1;
        if (!linkInner(inner, true)) return -1;
        const end = pos + 3 + close + 2;
        return cx.addElement(cx.elt("Image", pos, end, [cx.elt("LinkMark", pos, pos + 3), cx.elt("LinkMark", end - 2, end)]));
      },
      before: "Image",
    },
  ],
};

/**
 * Tasks in progress (`[/]`) and cancelled (`[-]`) (shared/task-state.ts): the same Task and
 * TaskMarker nodes as GFM's `[ ]` and `[x]`, so their boxes are coloured alike. GFM's TaskList
 * parser takes the rest.
 */
export const TaskStates: MarkdownConfig = {
  parseBlock: [
    {
      name: "TaskStates",
      before: "TaskList",
      leaf(cx, leaf) {
        if (!/^\[[/-]\][ \t]/.test(leaf.content) || cx.parentType().name !== "ListItem") return null;
        return {
          nextLine: () => false,
          finish(cx, leaf) {
            cx.addLeafElement(
              leaf,
              cx.elt("Task", leaf.start, leaf.start + leaf.content.length, [
                cx.elt("TaskMarker", leaf.start, leaf.start + 3),
                ...cx.parser.parseInline(leaf.content.slice(3), leaf.start + 3),
              ]),
            );
            return true;
          },
        };
      },
    },
  ],
};

/**
 * The text of a code block (fenced or indented) is plain content, not `monospace`: @lezer/markdown
 * tags it as inline code, so a block without a language of its own (a widget's search, ``` alone)
 * had the inline-code pill on each line, which on a computer also hid the drawn selection. Inline
 * code keeps its pill. Blocks in a known language are coloured by that language, as before.
 */
export const PlainCodeBlocks: MarkdownConfig = {
  props: [styleTags({ "FencedCode/CodeText CodeBlock/CodeText": t.content })],
};

/** One delimiter type per inline tag: Lezer pairs delimiters of the same type only. */
const TAG_DELIMITERS = new Map(INLINE_TAGS.map((name) => [name, { resolve: "HTMLPair", mark: "AllowedTag" }]));

/** An autolink, `<https://…>` or `<me@example.com>`: left to @lezer/markdown's own rule. */
const AUTOLINK = /^<(?:[a-z][-\w+.]+:[^\s>]+|[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*)>/i;

/**
 * HTML as view mode reads it (markdown-parse.ts, html-tags.ts): only the allowed tags are marked
 * (dimmed, as Markdown's own markers), and only when they pair up within their paragraph, as
 * delimiters (an opening tag left open is text); comments are marked as comments; `<details>`,
 * `</details>` and `<summary>…</summary>` lines are marked. Any other HTML is plain text, so it
 * is not coloured: @lezer/markdown's HTML blocks are removed, and its inline HTML rule only
 * still sees autolinks. Without this, the HTML language coloured every tag, as if it would work.
 */
export const HtmlTags: MarkdownConfig = {
  defineNodes: [
    { name: "HTMLPair" },
    { name: "AllowedTag", style: t.processingInstruction },
    { name: "DetailsLine", block: true },
  ],
  remove: ["HTMLBlock"],
  parseInline: [
    {
      name: "AllowedHTML",
      parse(cx, next, pos) {
        if (next !== 60 /* < */) return -1;
        const rest = cx.slice(pos, cx.end);
        if (AUTOLINK.test(rest)) return -1;
        const comment = commentLength(rest);
        if (comment) return cx.addElement(cx.elt("Comment", pos, pos + comment));
        const tag = inlineTag(rest);
        // Anything else: the `<` is text, and what follows is read as usual.
        if (!tag) return pos + 1;
        const end = pos + tag.length;
        if (tag.name === "br") return cx.addElement(cx.elt("AllowedTag", pos, end));
        return cx.addDelimiter(TAG_DELIMITERS.get(tag.name)!, pos, end, !tag.closing, tag.closing);
      },
      before: "HTMLTag",
    },
  ],
  parseBlock: [
    {
      name: "DetailsLine",
      parse(cx, line) {
        if (line.next !== 60 /* < */ || line.indent - line.baseIndent >= 4) return false;
        const text = line.text.slice(line.pos);
        const from = cx.lineStart + line.pos;
        const marks: Element[] = [];
        let end = cx.lineStart + line.text.length;
        if (isDetailsClose(text)) marks.push(cx.elt("AllowedTag", from, from + text.trimEnd().length));
        else {
          const open = detailsOpenLine(text);
          if (!open) return false;
          marks.push(cx.elt("AllowedTag", from, from + open.length));
          if (open.summary !== undefined) marks.push(...summaryMarks(cx, from + open.length, text.slice(open.length)));
          else if (cx.nextLine()) {
            // Its summary may be the next line, as in view mode.
            const next = line.text.slice(line.pos);
            if (line.indent - line.baseIndent < 4 && summaryLine(next)) {
              marks.push(...summaryMarks(cx, cx.lineStart + line.pos, next));
              end = cx.lineStart + line.text.length;
            } else {
              cx.addElement(cx.elt("DetailsLine", from, end, marks));
              return true;
            }
          } else {
            cx.addElement(cx.elt("DetailsLine", from, end, marks));
            return true;
          }
        }
        cx.nextLine();
        cx.addElement(cx.elt("DetailsLine", from, end, marks));
        return true;
      },
    },
  ],
};

/** `<summary>text</summary>` at `from`: its two tags dimmed, and its text parsed as Markdown. */
function summaryMarks(cx: BlockContext, from: number, text: string): Element[] {
  const s = summaryLine(text)!;
  const close = text.lastIndexOf("</summary>");
  return [
    cx.elt("AllowedTag", from, from + s.textAt),
    ...cx.parser.parseInline(s.text, from + s.textAt),
    cx.elt("AllowedTag", from + close, from + close + "</summary>".length),
  ];
}

/** The most of the note read to find where a frontmatter ends. */
const FRONTMATTER_READ = 200_000;

/**
 * YAML frontmatter at the top of the note, found by view mode's rule (shared/frontmatter.ts),
 * so a block that is not one stays Markdown in both: a `Frontmatter` block, its `---` lines
 * (`FrontmatterMark`) and its top-level keys (`FrontmatterKey`) dimmed, its values plain text.
 */
export const Frontmatter: MarkdownConfig = {
  defineNodes: [
    { name: "Frontmatter", block: true },
    { name: "FrontmatterMark", style: t.processingInstruction },
    { name: "FrontmatterKey", style: t.meta },
  ],
  parseBlock: [
    {
      name: "Frontmatter",
      before: "HorizontalRule",
      parse(cx, line) {
        // Depth 1: in the document itself, not in a quote or a list.
        if (cx.lineStart !== 0 || cx.depth !== 1 || line.next !== 45 /* - */) return false;
        // The parser's input is not public; the whole frontmatter is needed to know it is one.
        const input = (cx as unknown as { input: { length: number; read(from: number, to: number): string } }).input;
        const front = readFrontmatter(input.read(0, Math.min(input.length, FRONTMATTER_READ)));
        if (!front) return false;
        const marks: Element[] = [];
        let end = 0;
        for (let n = 0; n < front.lines; n++) {
          if (n && !cx.nextLine()) break;
          const from = cx.lineStart;
          end = from + line.text.length;
          const key = /^([^\s#:-][^:]*):(?=\s|$)/.exec(line.text);
          if (n === 0 || n === front.lines - 1) marks.push(cx.elt("FrontmatterMark", from, end));
          else if (key) marks.push(cx.elt("FrontmatterKey", from, from + key[0].length));
        }
        cx.nextLine();
        cx.addElement(cx.elt("Frontmatter", 0, end, marks));
        return true;
      },
    },
  ],
};

/** Markdown syntax the editor's parser (@lezer/markdown) needs on top of GFM. */
import { Tag, tags as t } from "@lezer/highlight";
import type { MarkdownConfig } from "@lezer/markdown";

/** Text inside `==highlight==`. */
export const highlightTag = Tag.define();

/** A `#hashtag`. */
export const hashtagTag = Tag.define();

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

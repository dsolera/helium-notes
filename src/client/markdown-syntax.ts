/** Markdown syntax the editor's parser (@lezer/markdown) needs on top of GFM. */
import { Tag, tags as t } from "@lezer/highlight";
import type { MarkdownConfig } from "@lezer/markdown";

/** Text inside `==highlight==`. */
export const highlightTag = Tag.define();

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


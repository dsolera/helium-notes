import { describe, expect, test } from "bun:test";
import { Text } from "@codemirror/state";
import { GFM, parser } from "@lezer/markdown";
import { noteSpacing } from "./editor-spacing";
import { Attribute, Embed, Hashtag, Highlight } from "./markdown-syntax";

const md = parser.configure([GFM, Highlight, Hashtag, Attribute, Embed]);
const spacing = (src: string) => noteSpacing(md.parse(src), Text.of(src.split("\n")));
const brief = (src: string) => spacing(src).gaps.map((g) => `${g.line} ${g.type} ${g.above}/${g.below}`);

describe("editor spacing", () => {
  test("a blank line knows the blocks above and below it", () => {
    expect(brief("# Title\n\nText\n\n- a\n- b\n\n***\n\n## Part\n\n> quote")).toEqual([
      "2 blank heading/block",
      "4 blank block/block",
      "7 blank block/rule",
      "9 blank rule/heading",
      "11 blank heading/block",
    ]);
  });

  test("a block right after another, with no blank line, is set apart too", () => {
    expect(brief("# Title\nText\n- a\n- b\n* c\n## Part\n### Sub")).toEqual([
      "2 start heading/block",
      "3 start block/block",
      "5 start block/block",
      "6 start block/heading",
      "7 start heading/heading",
    ]);
  });

  test("lines of one block are not apart: paragraphs, tight lists, nested lists, setext headings", () => {
    expect(brief("One\ntwo\n\n- a\n  - b\n- c\n\nTitle\n===")).toEqual(["3 blank block/block", "7 blank block/heading"]);
  });

  test("a quote's line holding only > separates its paragraphs", () => {
    expect(brief("> one\n>\n> two")).toEqual(["2 blank block/block"]);
  });

  test("heading lines, setext headings included", () => {
    expect(spacing("# One\n\nText\n\nTwo\n===\n\n### Three").headings).toEqual([1, 5, 6, 8]);
  });

  test("blank lines in code stay code; none before the first block or after the last", () => {
    const src = "\n\nText\n\n```ts\na\n\nb\n```\n\n    indented\n\n    code\n\nEnd\n\n";
    expect(spacing(src).gaps.map((g) => g.line)).toEqual([4, 10, 14]);
  });

  test("a code block counts as a block for the lines around it", () => {
    expect(brief("Text\n\n```\nx\n```\n\n## H")).toEqual(["2 blank block/block", "6 blank block/heading"]);
  });
});

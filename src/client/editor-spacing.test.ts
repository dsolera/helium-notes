import { describe, expect, test } from "bun:test";
import { ensureSyntaxTree, LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, Text } from "@codemirror/state";
import { GFM, parser } from "@lezer/markdown";
import { noteSpacing } from "./editor-spacing";
import { Attribute, Embed, Hashtag, Highlight, HtmlTags } from "./markdown-syntax";

const md = parser.configure([GFM, Highlight, Hashtag, Attribute, Embed, HtmlTags]);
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

test("code in a language coloured by an older-style mode stays code (```q)", () => {
  // Such modes (StreamLanguage) mount a tree of their own in the block; from inside it, the walk
  // up never reached the Markdown block, so its lines were taken for blocks of their own.
  const q = LanguageDescription.of({
    name: "Q",
    alias: ["q"],
    support: new LanguageSupport(StreamLanguage.define({ token: (s) => (s.skipToEnd(), "keyword") })),
  });
  const src = "End\n\n```q\na: 1\n\nAfter.\n```\n\nText";
  const state = EditorState.create({ doc: src, extensions: markdown({ base: markdownLanguage, codeLanguages: [q] }) });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  expect(noteSpacing(tree, state.doc).gaps.map((g) => `${g.line} ${g.type}`)).toEqual(["2 blank", "8 blank"]);
});

test("HTML that is text, and comments, do not split a paragraph; a folded section's lines are blocks", () => {
  expect(brief("text\n<div>\nmore\n</div>")).toEqual([]);
  expect(brief("text\n<!-- note -->\nmore")).toEqual([]);
  expect(brief("text\n<details>\n<summary>S</summary>\n\nin\n</details>")).toEqual(["2 start block/block", "4 blank block/block", "6 start block/block"]);
});

import { describe, expect, test } from "bun:test";
import { Text } from "@codemirror/state";
import { GFM, parser } from "@lezer/markdown";
import { hangingIndents } from "./editor-indent";
import { Attribute, Embed, Hashtag, Highlight, TaskStates } from "./markdown-syntax";

const md = parser.configure([GFM, Highlight, Hashtag, Attribute, Embed, TaskStates]);
const hangs = (src: string) => [...hangingIndents(md.parse(src), Text.of(src.split("\n")))];

describe("editor hanging indent", () => {
  test("a list item wraps under its text, past the marker", () => {
    expect(hangs("- Apples\n* Pears\n1. One\n10) Ten")).toEqual([
      [1, 2],
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
  });

  test("and past its task box, whatever its state", () => {
    expect(hangs("- [ ] Buy\n- [x] Done\n- [/] Doing\n- [-] Dropped")).toEqual([
      [1, 6],
      [2, 6],
      [3, 6],
      [4, 6],
    ]);
  });

  test("nested items, continuation lines and tabs keep their indentation", () => {
    expect(hangs("- Garden\n  - [ ] Seeds\n  more about it\n\t- Tabbed")).toEqual([
      [1, 2],
      [2, 8],
      [3, 2],
      [4, 6],
    ]);
  });

  test("lists in quotes", () => {
    expect(hangs("> - Quoted item")).toEqual([[1, 4]]);
  });

  test("not paragraphs, headings, code, nor a marker alone", () => {
    expect(hangs("Text\n# Garden\n\n```\n- code\n```\n\n-\n- ")).toEqual([]);
  });

  test("not a code block inside a list item", () => {
    expect(hangs("- Item\n\n  ```\n  - code\n  ```")).toEqual([[1, 2]]);
  });
});

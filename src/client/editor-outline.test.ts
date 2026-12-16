import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { outline, plainHeadingText } from "./editor-outline";

const outlineOf = (doc: string) =>
  outline(EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) })).map((h) => [h.level, h.text, h.line, h.top]);

describe("outline", () => {
  test("lists # and underlined headings with their lines", () => {
    expect(outlineOf("# Plan\n\nText\n\n## Layout ##\n\nSetext\n------\n\n### Beds\n")).toEqual([
      [1, "Plan", 0, true],
      [2, "Layout", 4, false],
      [2, "Setext", 6, false],
      [3, "Beds", 9, false],
    ]);
  });

  test("the title is only the first thing in the note", () => {
    expect(outlineOf("\n\n# Plan\n## A")[0]).toEqual([1, "Plan", 2, true]);
    expect(outlineOf("Intro\n\n# Plan")[0]).toEqual([1, "Plan", 2, false]);
  });

  test("a # in a code block is not a heading", () => {
    expect(outlineOf("```sh\n# not a heading\n```\n\n## Real\n")).toEqual([[2, "Real", 4, false]]);
  });

  test("none in a note without headings", () => {
    expect(outlineOf("Just text\n\n- a list\n")).toEqual([]);
  });
});

describe("plainHeadingText", () => {
  test("drops marks, emphasis, code and link syntax", () => {
    expect(plainHeadingText("## **Soil** and `pH` ##")).toBe("Soil and pH");
    expect(plainHeadingText("# See [the guide](https://x.y) and [[Notes#Part|part]]")).toBe("See the guide and part");
    expect(plainHeadingText("#")).toBe("");
  });

  test("drops icons, as view mode shows no text for them", () => {
    expect(plainHeadingText("## icon:seedling Garden plan")).toBe("Garden plan");
    expect(plainHeadingText("## Plan icon:bell/outline")).toBe("Plan");
    expect(plainHeadingText("## favicon:x")).toBe("favicon:x");
  });
});

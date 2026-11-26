import { describe, expect, test } from "bun:test";
import { createParser, extractLinksAndTags } from "./markdown-parse";

const md = createParser();
const extract = (source: string, path = "projects/Plan") => extractLinksAndTags(md, source, path);

describe("links", () => {
  test("wikilinks and relative links to notes, with their lines", () => {
    const { links } = extract(
      "# Plan\n\nSee [[Ideas]] and [[work/Ideas|work]].\nAlso [the list](../Reading%20list.md) and [[Garden plan.md#Layout]].\n",
    );
    expect(links).toEqual([
      { kind: "wiki", target: "Ideas", line: 2 },
      { kind: "wiki", target: "work/Ideas", line: 2 },
      { kind: "md", target: "Reading list", line: 3 },
      { kind: "wiki", target: "Garden plan", line: 3 },
    ]);
  });

  test("lines inside lists, tables and after line breaks", () => {
    const { links } = extract("- one\n- two [[A]]\n  more [[B]]\n\n| x |\n| - |\n| [[C]] |\n");
    expect(links.map((l) => [l.target, l.line])).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", 6],
    ]);
  });

  test("not in code, not to headings of the same note, not to other files or sites", () => {
    const { links } = extract(
      "`[[Inline]]`\n\n```\n[[Fenced]]\n```\n\n    [[Indented]]\n\n[[#Heading]] [x](photo.png) [y](https://a.b/c.md) [z](/abs.md)\n",
    );
    expect(links).toEqual([]);
  });
});

describe("tags", () => {
  test("anywhere in the text, lowercased, nested", () => {
    const { tags } = extract("# Title\n\nA #Garden note.\n- item #project/Veg, done\n\n#a #b\n");
    expect(tags).toEqual([
      { tag: "garden", line: 2 },
      { tag: "project/veg", line: 3 },
      { tag: "a", line: 5 },
      { tag: "b", line: 5 },
    ]);
  });

  test("in headings, emphasis, table cells and tasks, but not in link text", () => {
    const { tags } = extract("## Plan #todo\n\n*#em* [#label](https://a.b)\n\n| #cell |\n| - |\n\n- [ ] #task\n");
    expect(tags.map((t) => t.tag)).toEqual(["todo", "em", "cell", "task"]);
  });

  test("not headings, numbers, words, URLs, entities or code", () => {
    const { tags } = extract("## Heading\n\nissue #12, c#sharp, https://a.b/#frag, &#35;x \\#escaped\n\n`#code`\n\n```\n#fenced\n```\n");
    expect(tags).toEqual([]);
  });
});

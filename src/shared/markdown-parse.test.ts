import { describe, expect, test } from "bun:test";
import { createParser, extractNote } from "./markdown-parse";

const md = createParser();
const extract = (source: string, path = "projects/Plan") => extractNote(md, source, path);

describe("links", () => {
  test("wikilinks and relative links to notes, with their lines", () => {
    const { links } = extract(
      "# Plan\n\nSee [[Ideas]] and [[work/Ideas|work]].\nAlso [the list](../Reading%20list.md) and [[Garden plan.md#Layout]].\n",
    );
    expect(links).toEqual([
      { kind: "wiki", target: "Ideas", line: 2, context: "See Ideas and work." },
      { kind: "wiki", target: "work/Ideas", line: 2, context: "See Ideas and work." },
      { kind: "md", target: "Reading list", line: 3, context: "Also the list and Garden plan.md#Layout." },
      { kind: "wiki", target: "Garden plan", line: 3, context: "Also the list and Garden plan.md#Layout." },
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

  test("not in code, not to headings of the same note, not to other sites or outside the folder", () => {
    const { links } = extract(
      "`[[Inline]]`\n\n```\n[[Fenced]]\n```\n\n    [[Indented]]\n\n[[#Heading]] [y](https://a.b/c.md) [z](/abs.md) [w](../../out.png)\n",
    );
    expect(links).toEqual([]);
  });

  test("links and images to other files, resolved against the note's folder", () => {
    const { links } = extract("![Tray](attachments/seedlings.png)\n\nList: [seeds](attachments/seed%20list.txt), [up](../top.pdf)\n");
    expect(links).toEqual([
      { kind: "file", target: "projects/attachments/seedlings.png", line: 0, context: "Tray" },
      { kind: "file", target: "projects/attachments/seed list.txt", line: 2, context: "List: seeds, up" },
      { kind: "file", target: "top.pdf", line: 2, context: "List: seeds, up" },
    ]);
  });
});

describe("tags", () => {
  test("anywhere in the text, lowercased, nested", () => {
    const { tags } = extract("# Title\n\nA #Garden note.\n- item #project/Veg, done\n\n#a #b\n");
    expect(tags).toEqual([
      { tag: "garden", line: 2, context: "A #Garden note." },
      { tag: "project/veg", line: 3, context: "item #project/Veg, done" },
      { tag: "a", line: 5, context: "#a #b" },
      { tag: "b", line: 5, context: "#a #b" },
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

describe("plain text", () => {
  const text = (source: string) => extract(source).text;

  test("reads as in view mode: no markers, link targets or heading and list marks", () => {
    expect(
      text(
        "# Garden plan\n\n[status: active]\n\nPlan the **vegetable** garden, *next* ==spring==, ~~not~~ now.\n" +
          "See [[projects/Ideas]], [[work/Ideas|work ideas]], [the list](attachments/seed-list.txt) and https://example.com.\n",
      ),
    ).toBe(
      "Garden plan\n[status: active]\nPlan the vegetable garden, next spring, not now.\n" +
        "See projects/Ideas, work ideas, the list and https://example.com.",
    );
  });

  test("images read as their alternative text, or their file name; addresses are kept apart", () => {
    const note = extract(
      "Before\n\n![Seedlings in the tray](attachments/seedlings.png)\n\nAfter ![](attachments/my%20photo.jpg) [list](my%20list.txt)",
    );
    expect(note.text).toBe("Before\nSeedlings in the tray\nAfter my photo.jpg list");
    expect(note.hidden).toBe("attachments/seedlings.png\nattachments/my photo.jpg\nmy list.txt");
  });

  test("lists, tasks, quotes and tables: one line each, without their syntax", () => {
    expect(text("- one\n- [x] done #todo\n1. first\n\n> quoted\n\n| a | b |\n| - | - |\n| 1 | **2** |\n\n---\n")).toBe(
      "one\ndone #todo\nfirst\nquoted\na  b\n1  2",
    );
  });

  test("code keeps its text; escapes and entities read as their characters", () => {
    expect(text("Run `bun test`.\n\n```ts\nconst a = 1;\n```\n\n\\#not-a-tag &amp; &#35;x")).toBe(
      "Run bun test.\nconst a = 1;\n#not-a-tag & #x",
    );
  });

  test("line breaks inside a paragraph stay, extra spaces do not", () => {
    expect(text("one   two\nthree  \nfour")).toBe("one two\nthree\nfour");
  });
});

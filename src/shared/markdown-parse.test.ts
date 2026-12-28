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

describe("embeds, ![[file]]", () => {
  test("files embedded by name, as written; read as their alternative text or file name", () => {
    const { links, text, hidden } = extract("![[seedlings.png]]\n\nSee ![[/attachments/seed list.txt|the list]] and ![[plan.pdf|300]].\n");
    expect(links).toEqual([
      { kind: "embed", target: "seedlings.png", line: 0, context: "seedlings.png" },
      { kind: "embed", target: "attachments/seed list.txt", line: 2, context: "See the list and plan.pdf." },
      { kind: "embed", target: "plan.pdf", line: 2, context: "See the list and plan.pdf." },
    ]);
    expect(text).toBe("seedlings.png\nSee the list and plan.pdf.");
    expect(hidden).toBe("seedlings.png\nattachments/seed list.txt\nplan.pdf");
  });

  test("not in code, not escaped (then a wikilink), not empty or across lines", () => {
    const { links } = extract("`![[a.png]]`\n\n```\n![[b.png]]\n```\n\n\\![[Ideas]] ![[ ]] ![[|x]] ![[c\nd.png]]\n");
    expect(links.map((l) => [l.kind, l.target])).toEqual([["wiki", "Ideas"]]);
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
      "Garden plan\nstatus: active\nPlan the vegetable garden, next spring, not now.\n" +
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

  test("each line of the text knows its source line", () => {
    const note = extract("# T\n\nOne\ntwo\n\n- item\n\n```\na\n\nb\n```\n\n| x |\n| - |\n| 1 |\n\n![Pic](p.png)\n");
    expect(note.text.split("\n")).toEqual(["T", "One", "two", "item", "a", "", "b", "x", "1", "Pic"]);
    expect(note.textLines).toEqual([0, 2, 3, 5, 8, 9, 10, 13, 15, 17]);
  });

  test("line breaks inside a paragraph stay, extra spaces do not", () => {
    expect(text("one   two\nthree  \nfour")).toBe("one two\nthree\nfour");
  });
});

describe("attributes", () => {
  test("on a line of their own or inside a sentence: the note's", () => {
    const { attributes } = extract("# Plan\n\n[status: active]\n[Due: 2027-03-15]\n\nMet [with: Anna B] today.\n");
    expect(attributes).toEqual([
      { name: "status", value: "active", line: 2, itemLine: null, context: "status: active" },
      { name: "due", value: "2027-03-15", line: 3, itemLine: null, context: "Due: 2027-03-15" },
      { name: "with", value: "Anna B", line: 5, itemLine: null, context: "Met with: Anna B today." },
    ]);
  });

  test("in a list item: that item's, nested items their own", () => {
    const { attributes } = extract("- one [prio: 1]\n  more [who: me]\n  - inner [prio: 2]\n- two\n\n> quoted [q: 1]\n");
    expect(attributes.map((a) => [a.name, a.value, a.line, a.itemLine])).toEqual([
      ["prio", "1", 0, 0],
      ["who", "me", 1, 0],
      ["prio", "2", 2, 2],
      ["q", "1", 5, null],
    ]);
  });

  test("not links, checkboxes, wikilinks, code, empty values or names that do not start with a letter", () => {
    const { attributes } = extract(
      "- [x] done\n- [ ] open\n\n[a: b](https://x.y) [c: d][ref] [[e: f]] `[g: h]` [i: ] [1a: b] [j :k] [see [k: l]](u)\n\n[ref]: https://x.y\n",
    );
    expect(attributes).toEqual([]);
  });
});

describe("tasks", () => {
  test("text without attributes, checked or not, own due date, nesting", () => {
    const { tasks } = extract(
      "# T\n\n- [ ] Buy compost [due: 2027-02-01] #garden\n- [x] Order seeds\n  - [ ] Pick [due: 2026-02-30] varieties\n- not a task [due: 2026-01-01]\n1. [ ] Numbered\n",
    );
    expect(tasks).toEqual([
      { line: 2, parentLine: null, text: "Buy compost #garden", state: "open", due: "2027-02-01" },
      { line: 3, parentLine: null, text: "Order seeds", state: "done", due: null },
      { line: 4, parentLine: 3, text: "Pick varieties", state: "open", due: null }, // Not a real date.
      { line: 6, parentLine: null, text: "Numbered", state: "open", due: null },
    ]);
  });

  test("in progress and cancelled", () => {
    const { tasks } = extract("- [/] Half done\n- [-] Dropped [due: 2027-01-01]\n- [X] Done too\n- [?] not a task\n");
    expect(tasks).toEqual([
      { line: 0, parentLine: null, text: "Half done", state: "doing", due: null },
      { line: 1, parentLine: null, text: "Dropped", state: "cancelled", due: "2027-01-01" },
      { line: 2, parentLine: null, text: "Done too", state: "done", due: null },
    ]);
  });

  test("a note's due is not its tasks'", () => {
    const { tasks } = extract("[due: 2027-01-01]\n\n- [ ] A task\n");
    expect(tasks[0]!.due).toBeNull();
  });
});

describe("HTML tags", () => {
  test("the allowed tags add no text, a line break separates words, other HTML is text", () => {
    const { text } = extract("Press <kbd>Ctrl</kbd>, H<sub>2</sub>O | x<br>y <span>z</span>");
    expect(text).toBe("Press Ctrl, H2O | x y <span>z</span>");
  });

  test("a section's summary is text; comments are hidden but found, keeping the lines right", () => {
    const note = extract("<details><summary>Fold **me**</summary>\n\nin\n</details>\na\n<!-- secret\nwords -->\nb #tag");
    expect(note.text).toBe("Fold me\nin\na\nb #tag");
    expect(note.textLines).toEqual([0, 2, 4, 7]);
    expect(note.tags).toEqual([{ tag: "tag", line: 7, context: "b #tag" }]);
    expect(note.hidden).toBe("secret\nwords");
  });
});

describe("frontmatter", () => {
  test("its keys are the note's attributes, its tags hashtags, on their own lines; nested values hidden", () => {
    const note = extract("---\ntitle: Garden plan\ntags: [garden, projects/veg]\ndue: 2027-01-10\nauthor:\n  name: Anna\n---\n# Plan\n\n- [ ] Dig #beds\n");
    expect(note.attributes).toEqual([
      { name: "title", value: "Garden plan", line: 1, itemLine: null, context: "title: Garden plan" },
      { name: "due", value: "2027-01-10", line: 3, itemLine: null, context: "due: 2027-01-10" },
    ]);
    expect(note.tags).toEqual([
      { tag: "garden", line: 2, context: "#garden #projects/veg" },
      { tag: "projects/veg", line: 2, context: "#garden #projects/veg" },
      { tag: "beds", line: 9, context: "Dig #beds" },
    ]);
    expect(note.text).toBe("title: Garden plan\n#garden #projects/veg\ndue: 2027-01-10\nPlan\nDig #beds");
    expect(note.textLines).toEqual([1, 2, 3, 7, 9]);
    expect(note.hidden).toBe("author\nname\nAnna");
    expect(note.tasks.map((t) => t.due)).toEqual([null]);
  });

  test("its values are data: no links, tags or Markdown inside them", () => {
    const note = extract("---\nrelated: '[[Ideas]]'\nnote: '**bold** #word'\n---\n");
    expect(note.links).toEqual([]);
    expect(note.tags).toEqual([]);
    expect(note.attributes.map((a) => a.value)).toEqual(["[[Ideas]]", "**bold** #word"]);
  });

  test("not one: Markdown as before", () => {
    const note = extract("---\n\nSome text #tag\n\n---\n");
    expect(note.text).toBe("Some text #tag");
    expect(note.tags.map((t) => t.tag)).toEqual(["tag"]);
  });
});

describe("icons", () => {
  test("add no text, to the note or a task", () => {
    const { text, tasks } = extract("icon:seedling Plan\n\n- [ ] icon:cart-shopping Buy icon:bell/outline compost\n");
    expect(text).toBe("Plan\nBuy compost");
    expect(tasks[0]!.text).toBe("Buy compost");
  });
});

test("a link to a search is text, not a link to a note, nor its tags the note's", () => {
  const { links, tags, text } = extract("See [[?is:open #garden]], [[?#work|the work]] and [[Ideas]].\n\n```list\n* [[?is:open]]\n```\n");
  expect(links.map((l) => l.target)).toEqual(["Ideas"]);
  expect(tags).toEqual([]);
  expect(text).toBe("See is:open #garden, the work and Ideas.\nis:open");
});

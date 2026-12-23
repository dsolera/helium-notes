import { describe, expect, test } from "bun:test";
import { createItemParser, createParser, extractNote } from "./markdown-parse";
import { applyListOp, parseListItems, parseListLine, parseListSettings, plainItemText, readListOp, shownOrder, type ListOp } from "./list-block";

const md = createParser();
const apply = (source: string, op: ListOp, block = 0) => applyListOp(md, source, block, op);
const content = (source: string, op: ListOp, block = 0) => {
  const r = apply(source, op, block);
  if (!r.ok) throw new Error(r.error);
  return r.content;
};

const NOTE = "# Shop\n\n```list\n- [ ] Milk\n* [x] Bread\nApples\n\n- Tea\n```\n\nAfter\n";

describe("list items", () => {
  test("a line is an item: boxed, marked or bare; blank lines are not", () => {
    expect(parseListLine("- [ ] Milk")).toEqual({ text: "Milk", checked: false });
    expect(parseListLine("  * [X] Bread ")).toEqual({ text: "Bread", checked: true });
    expect(parseListLine("+ Tea")).toEqual({ text: "Tea", checked: false });
    expect(parseListLine("Apples")).toEqual({ text: "Apples", checked: false });
    expect(parseListLine("- [x]")).toBeNull();
    expect(parseListLine("   ")).toBeNull();
    // Attributes are words: never a due date, never a done date.
    expect(parseListLine("- [ ] Milk [due: 2026-12-15]")).toEqual({ text: "Milk [due: 2026-12-15]", checked: false });
    expect(parseListItems("- [ ] Milk\n\n- [x] Bread\n").map((i) => i.text)).toEqual(["Milk", "Bread"]);
  });

  test("shown: open first, then ticked, as written or by name", () => {
    const items = parseListItems("- [x] b\n- [ ] C\n- [ ] a\n- [x] A");
    expect(shownOrder(items, null)).toEqual({ open: [1, 2], done: [0, 3] });
    expect(shownOrder(items, "name")).toEqual({ open: [2, 1], done: [3, 0] });
  });

  test("settings, with their defaults, or an error", () => {
    expect(parseListSettings("list")).toEqual({ settings: { title: null, done: "fold", add: true, sort: null } });
    expect(parseListSettings('list title="Dairy" done=hide add=no sort=name')).toEqual({ settings: { title: "Dairy", done: "hide", add: false, sort: "name" } });
    expect(parseListSettings("list done=later")).toEqual({ error: "done must be fold, show or hide" });
    expect(parseListSettings("list qty=yes")).toHaveProperty("error");
  });
});

describe("changes to a list block", () => {
  test("ticking changes only the box, or writes one on an item without", () => {
    expect(content(NOTE, { op: "check", item: 0, text: "Milk" })).toBe(NOTE.replace("- [ ] Milk", "- [x] Milk"));
    expect(content(NOTE, { op: "uncheck", item: 1, text: "Bread" })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    // A bare item gets the marker of the block's last item.
    expect(content(NOTE, { op: "check", item: 2, text: "Apples" })).toBe(NOTE.replace("\nApples\n", "\n- [x] Apples\n"));
    expect(content(NOTE, { op: "check", item: 3, text: "Tea" })).toBe(NOTE.replace("- Tea", "- [x] Tea"));
    // Never a done date, even with a due date in the text.
    expect(content("```list\n- [ ] Pay [due: 2026-12-01]\n```", { op: "check", item: 0, text: "Pay [due: 2026-12-01]" })).toBe("```list\n- [x] Pay [due: 2026-12-01]\n```");
  });

  test("an item moved since is found by its text; one gone changes nothing, and says so", () => {
    const moved = NOTE.replace("- [ ] Milk\n", "- [ ] Eggs\n- [ ] Milk\n");
    expect(content(moved, { op: "check", item: 0, text: "Milk" })).toBe(moved.replace("- [ ] Milk", "- [x] Milk"));
    expect(apply(NOTE, { op: "check", item: 0, text: "Cheese" })).toEqual({ ok: true, content: NOTE, gone: true });
    expect(apply(NOTE, { op: "check", item: 0, text: "Milk" }, 1)).toEqual({ ok: false, error: "not_found" });
  });

  test("adding: at the end of the block, as its last item is written; an item there already is unticked", () => {
    expect(content(NOTE, { op: "add", text: "  Rice\n 1 kg " })).toBe(NOTE.replace("- Tea\n", "- Tea\n- [ ] Rice 1 kg\n"));
    expect(content(NOTE, { op: "add", text: "bread" })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    expect(apply(NOTE, { op: "add", text: "milk" })).toEqual({ ok: true, content: NOTE, existing: true });
    expect(content("```list\n```", { op: "add", text: "Rice" })).toBe("```list\n* [ ] Rice\n```");
    expect(content("```list\n  * [ ] Eggs\n```", { op: "add", text: "Rice" })).toBe("```list\n  * [ ] Eggs\n  * [ ] Rice\n```");
  });

  test("editing an item's text keeps its marker and box", () => {
    expect(content(NOTE, { op: "edit", item: 0, text: "Milk", newText: " Oat  milk " })).toBe(NOTE.replace("- [ ] Milk", "- [ ] Oat milk"));
    expect(content(NOTE, { op: "edit", item: 1, text: "Bread", newText: "Rye bread" })).toBe(NOTE.replace("* [x] Bread", "* [x] Rye bread"));
    expect(content(NOTE, { op: "edit", item: 2, text: "Apples", newText: "Pears" })).toBe(NOTE.replace("\nApples\n", "\nPears\n"));
    expect(content("```list\r\n  - [ ] A  \r\n```", { op: "edit", item: 0, text: "A", newText: "B" })).toBe("```list\r\n  - [ ] B\r\n```");
    expect(apply(NOTE, { op: "edit", item: 0, text: "Milk", newText: "Milk" })).toEqual({ ok: true, content: NOTE });
    expect(apply(NOTE, { op: "edit", item: 0, text: "Cheese", newText: "Brie" })).toEqual({ ok: true, content: NOTE, gone: true });
    expect(readListOp({ op: "edit", item: 0, text: "Milk", newText: "Oat milk" })).toEqual({ op: "edit", item: 0, text: "Milk", newText: "Oat milk" });
    expect(readListOp({ op: "edit", item: 0, text: "Milk", newText: "  " })).toBeNull();
  });

  test("a block left open, a note without a final line break, CRLF", () => {
    expect(content("```list\n- [ ] A", { op: "add", text: "B" })).toBe("```list\n- [ ] A\n- [ ] B");
    expect(content("```list\n- [ ] A\n", { op: "add", text: "B" })).toBe("```list\n- [ ] A\n- [ ] B\n");
    expect(content("```list", { op: "add", text: "B" })).toBe("```list\n* [ ] B");
    expect(content("```list\r\n- [ ] A\r\n```\r\n", { op: "add", text: "B" })).toBe("```list\r\n- [ ] A\r\n- [ ] B\r\n```\r\n");
    expect(content("```list\r\n- [ ] A\r\n```\r\n", { op: "check", item: 0, text: "A" })).toBe("```list\r\n- [x] A\r\n```\r\n");
  });

  test("removing, clearing the ticked ones, and putting them back", () => {
    const one = apply(NOTE, { op: "remove", item: 2, text: "Apples" });
    expect(one).toEqual({ ok: true, content: NOTE.replace("Apples\n", ""), removed: [{ at: 2, line: "Apples" }] });
    const note = NOTE.replace("- Tea", "- [x] Tea");
    const cleared = apply(note, { op: "clear" });
    expect(cleared).toEqual({ ok: true, content: NOTE.replace("* [x] Bread\n", "").replace("- Tea\n", ""), removed: [{ at: 1, line: "* [x] Bread" }, { at: 3, line: "- [x] Tea" }] });
    if (!cleared.ok) return;
    // Undo: each back at its place, the last one after the blank line, as it was.
    expect(content(cleared.content, { op: "restore", items: cleared.removed! })).toBe(note);
  });

  test("moving an item: its line goes before or after another, the lines between staying", () => {
    expect(content(NOTE, { op: "move", item: 3, text: "Tea", to: 0, toText: "Milk", after: false })).toBe(NOTE.replace("- [ ] Milk\n", "- Tea\n- [ ] Milk\n").replace("\n- Tea\n```", "\n```"));
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 2, toText: "Apples", after: true })).toBe(NOTE.replace("- [ ] Milk\n", "").replace("Apples\n", "Apples\n- [ ] Milk\n"));
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 3, toText: "Tea", after: false })).toBe(NOTE.replace("- [ ] Milk\n", "").replace("- Tea", "- [ ] Milk\n- Tea"));
    // Found by text when moved meanwhile; nothing done when either is gone.
    expect(content(NOTE, { op: "move", item: 9, text: "Tea", to: 9, toText: "Milk", after: false })).toStartWith("# Shop\n\n```list\n- Tea\n- [ ] Milk");
    expect(apply(NOTE, { op: "move", item: 0, text: "Milk", to: 1, toText: "Cheese", after: false })).toEqual({ ok: true, content: NOTE, gone: true });
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 0, toText: "Milk", after: true })).toBe(NOTE);
    expect(readListOp({ op: "move", item: 0, text: "Milk", to: 2, toText: "Tea", after: true })).toEqual({ op: "move", item: 0, text: "Milk", to: 2, toText: "Tea", after: true });
    expect(readListOp({ op: "move", item: 0, text: "Milk", to: 2, toText: "Tea" })).toBeNull();
  });

  test("unticking every ticked item", () => {
    expect(content(NOTE.replace("- Tea", "- [x] Tea"), { op: "reset" })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread").replace("- Tea", "- [ ] Tea"));
  });

  test("blocks are numbered among those at the top of the note; quoted ones are not changed", () => {
    const source = "> ```list\n> - [ ] Soap\n> ```\n\n```list\n- [ ] Milk\n```\n\n```list\n- [ ] Nails\n```\n";
    expect(content(source, { op: "check", item: 0, text: "Nails" }, 1)).toBe(source.replace("- [ ] Nails", "- [x] Nails"));
    expect(content(source, { op: "check", item: 0, text: "Milk" }, 0)).toBe(source.replace("- [ ] Milk", "- [x] Milk"));
    expect(apply(source, { op: "check", item: 0, text: "Milk" }, 2)).toEqual({ ok: false, error: "not_found" });
    // A ```list inside another code block is text.
    expect(apply("````md\n```list\n- [ ] A\n```\n````", { op: "add", text: "B" })).toEqual({ ok: false, error: "not_found" });
  });

  test("what a client sends is checked", () => {
    expect(readListOp({ op: "add", text: "Milk" })).toEqual({ op: "add", text: "Milk" });
    expect(readListOp({ op: "add", text: "  " })).toBeNull();
    expect(readListOp({ op: "check", item: 2, text: "Milk", extra: 1 })).toEqual({ op: "check", item: 2, text: "Milk" });
    expect(readListOp({ op: "check", item: -1, text: "Milk" })).toBeNull();
    expect(readListOp({ op: "remove", item: 1.5, text: "Milk" })).toBeNull();
    expect(readListOp({ op: "clear" })).toEqual({ op: "clear" });
    expect(readListOp({ op: "reset", seen: [{ item: 1, text: "Bread", x: 2 }] })).toEqual({ op: "reset", seen: [{ item: 1, text: "Bread" }] });
    expect(readListOp({ op: "clear", seen: [{ item: -1, text: "Bread" }] })).toBeNull();
    expect(readListOp({ op: "clear", seen: "Bread" })).toBeNull();
    expect(readListOp({ op: "restore", items: [{ at: 0, line: "- [x] Milk" }] })).toEqual({ op: "restore", items: [{ at: 0, line: "- [x] Milk" }] });
    expect(readListOp({ op: "restore", items: [{ at: 0, line: "- [x] Milk\n```" }] })).toBeNull();
    expect(readListOp({ op: "restore", items: [] })).toBeNull();
    expect(readListOp({ op: "delete-note" })).toBeNull();
    expect(readListOp(null)).toBeNull();
  });
});

describe("each change made twice does nothing more (a change sent again, or replayed)", () => {
  const twice = (source: string, op: ListOp, fence?: string) => {
    const once = applyListOp(md, source, 0, op, fence);
    if (!once.ok) throw new Error(once.error);
    const again = applyListOp(md, once.content, 0, op, fence);
    if (!again.ok) throw new Error(again.error);
    return [once.content, again.content];
  };
  const ops: [string, ListOp][] = [
    ["add", { op: "add", text: "Rice" }],
    ["check", { op: "check", item: 0, text: "Milk" }],
    ["uncheck", { op: "uncheck", item: 1, text: "Bread" }],
    ["remove", { op: "remove", item: 2, text: "Apples" }],
    ["move", { op: "move", item: 3, text: "Tea", to: 0, toText: "Milk", after: false }],
    ["edit", { op: "edit", item: 0, text: "Milk", newText: "Oat milk" }],
    ["clear", { op: "clear", seen: [{ item: 1, text: "Bread" }] }],
    ["reset", { op: "reset", seen: [{ item: 1, text: "Bread" }] }],
    ["restore", { op: "restore", items: [{ at: 1, line: "- [x] Butter" }] }],
  ];
  for (const [name, op] of ops) {
    test(name, () => {
      const [once, again] = twice(NOTE, op);
      expect(once).not.toBe(NOTE);
      expect(again).toBe(once);
    });
  }

  test("a removal made already is not made again, and says the item is gone", () => {
    const r = applyListOp(md, NOTE, 0, { op: "remove", item: 2, text: "Apples" });
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(applyListOp(md, r.content, 0, { op: "remove", item: 2, text: "Apples" })).toEqual({ ok: true, content: r.content, gone: true });
  });

  test("Remove ticked and Untick all act only on the items seen ticked", () => {
    // Tea ticked on another device after this one drew the list: it stays.
    const later = NOTE.replace("- Tea", "- [x] Tea");
    const seen = [{ item: 1, text: "Bread" }];
    expect(content(later, { op: "clear", seen })).toBe(later.replace("* [x] Bread\n", ""));
    expect(content(later, { op: "reset", seen })).toBe(later.replace("* [x] Bread", "* [ ] Bread"));
    // An item seen ticked but unticked elsewhere since is left open, not removed.
    expect(content(NOTE.replace("* [x] Bread", "* [ ] Bread"), { op: "clear", seen })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    // Without `seen` (MCP, scripts): every ticked item.
    expect(content(later, { op: "clear" })).toBe(later.replace("* [x] Bread\n", "").replace("- [x] Tea\n", ""));
  });

  test("a block is found by its opening line when one was added above it", () => {
    const two = '```list title="Hardware"\n- [ ] Nails\n```\n\n' + NOTE;
    // Block 0 as the client numbered it (before Hardware was added), named by its opening line.
    const r = applyListOp(md, two, 0, { op: "check", item: 0, text: "Milk" }, "list");
    expect(r).toMatchObject({ ok: true, content: two.replace("- [ ] Milk", "- [x] Milk") });
    // Several blocks with that opening line: as numbered.
    const same = "```list\n- [ ] A\n```\n\n```list\n- [ ] B\n```\n";
    expect(applyListOp(md, same, 1, { op: "check", item: 0, text: "B" }, "list")).toMatchObject({ ok: true, content: same.replace("- [ ] B", "- [x] B") });
  });
});

test("the index: a list block's items are the note's words, never tasks", () => {
  const note = extractNote(md, "# Shop\n\n```list\n- [ ] Milk [due: 2026-12-01]\n- [x] #bread\n```\n", "Shop");
  expect(note.text.split("\n")).toEqual(["Shop", "Milk [due: 2026-12-01]", "#bread"]);
  expect(note.textLines).toEqual([0, 3, 4]);
  expect(note.tasks).toEqual([]);
  expect(note.attributes).toEqual([]);
  expect(note.tags).toEqual([]);
});

test("the index: links in items are the note's links, at their lines, their text without marks", () => {
  const note = extractNote(md, "# Shop\n\n```list\n* [ ] **Paint** for [[Garden plan|the shed]]\n\n* [x] [seeds](Attachments/seed%20list.txt) `[[Not one]]`\nhttps://example.com ![[photo.jpg]]\n```\n", "Projects/Shop");
  expect(note.links).toEqual([
    { kind: "wiki", target: "Garden plan", line: 3, context: "Paint for the shed" },
    { kind: "file", target: "Projects/Attachments/seed list.txt", line: 5, context: "seeds [[Not one]]" },
  ]);
  expect(note.textLines).toEqual([0, 3, 5, 6]);
  expect(note.tasks).toEqual([]);
});

describe("inline formatting in items", () => {
  const render = (text: string) => createItemParser().renderInline(text);

  test("bold, italic, struck, code and highlight are drawn", () => {
    expect(render("**Milk** and *eggs*, _fresh_")).toBe("<strong>Milk</strong> and <em>eggs</em>, <em>fresh</em>");
    expect(render("~~Bread~~ `2 kg` ==now==")).toBe("<s>Bread</s> <code>2 kg</code> <mark>now</mark>");
    expect(render("\\*not italic\\*")).toBe("*not italic*");
  });

  test("nothing else: no tags, attributes, images, embeds, HTML or headings, nor a link that runs a script", () => {
    expect(render("# Title #tag [due: 2026-12-24] icon:car $x$")).toBe("# Title #tag [due: 2026-12-24] icon:car $x$");
    expect(render('<b onclick="x()">Hi</b> & ![img](a.png) ![[photo.jpg]]')).toBe("&lt;b onclick=&quot;x()&quot;&gt;Hi&lt;/b&gt; &amp; ![img](a.png) ![[photo.jpg]]");
    expect(render("[x](javascript:alert(1))")).toBe("[x](javascript:alert(1))");
  });

  test("a link is its text, for sorting and for finding an item already there", () => {
    expect(plainItemText("See [[Work/Plan|the plan]], [[Ideas]] and [the *shop*](https://example.com/a_b 'Shop')")).toBe("See the plan, Ideas and the shop");
    expect(plainItemText("<https://example.com>")).toBe("https://example.com");
  });

  test("their text without the marks", () => {
    expect(plainItemText("**Milk** and *eggs*, _fresh_")).toBe("Milk and eggs, fresh");
    expect(plainItemText("~~Bread~~ `2 kg` ==now==")).toBe("Bread 2 kg now");
    expect(plainItemText("snake_case 2*3 \\*star")).toBe("snake_case 2*3 *star");
  });

  test("sorted by name and found when added again without the marks", () => {
    const items = parseListItems("- [ ] **Milk**\n- [ ] Apples\n- [ ] *Bananas*");
    expect(shownOrder(items, "name").open).toEqual([1, 2, 0]);
    const added = applyListOp(createParser(), "```list\n- [x] **Milk**\n```", 0, { op: "add", text: "milk" });
    expect(added).toMatchObject({ ok: true, existing: true, content: "```list\n- [ ] **Milk**\n```" });
  });
});

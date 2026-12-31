import { describe, expect, test } from "bun:test";
import { createParser, extractNote } from "./markdown-parse";
import { applyListOp, checklists, parseChecklistOptions, parseItemLine, plainItemText, readListOp, shownOrder, type ListOp } from "./checklist";

const md = createParser();
const found = (source: string) => checklists(md.parse(source, {}));
const texts = (source: string) => found(source).map((c) => c.items.map((i) => i.text));
const apply = (source: string, op: ListOp, block = 0) => applyListOp(md, source, block, op);
const content = (source: string, op: ListOp, block = 0) => {
  const r = apply(source, op, block);
  if (!r.ok) throw new Error(r.error);
  return r.content;
};

/** Two markers, a blank line, an item without a box, a sub-item and a further paragraph. */
const BREAD = "* [x] Bread\n  * [ ] Rye\n";
const NOTE = `# Shop\n\n## Food [list: checklist]\n\n- [ ] Milk\n${BREAD}- Apples\n\n- Tea\n\nAfter\n`;

describe("where a checklist is", () => {
  test("under a marked heading, or a marker on a line of its own", () => {
    expect(texts("## Food [list: checklist]\n* [ ] A\n* [x] B\n")).toEqual([["A", "B"]]);
    expect(texts("[list: checklist]\n\n* [ ] A\n")).toEqual([["A"]]);
    expect(texts("[list: checklist]\n* [ ] A\n")).toEqual([["A"]]);
    expect(texts("Food [LIST: Checklist , by name]\n---\n\n* [ ] A\n")).toEqual([["A"]]);
  });

  test("up to the next thing that is not a bulleted list: blank lines and other markers do not end it", () => {
    expect(texts(NOTE)).toEqual([["Milk", "Bread", "Apples", "Tea"]]);
    expect(texts("## Food [list: checklist]\n\n* [ ] A\n\nText\n\n* [ ] A task\n")).toEqual([["A"]]);
    expect(texts("## Food [list: checklist]\n\nText\n\n* [ ] A task\n")).toEqual([[]]);
    expect(texts("## Food [list: checklist]\n\n1. [ ] A task\n")).toEqual([[]]);
  });

  test("not any other attribute, nor beside text, in code, a quote, a list item or the note's properties", () => {
    for (const source of [
      "## Food [list: groceries]\n\n* [ ] A",
      "See [list: checklist]\n\n* [ ] A",
      "## Food `[list: checklist]`\n\n* [ ] A",
      "> [list: checklist]\n>\n> * [ ] A",
      "* [list: checklist]\n  * [ ] A",
      "---\nlist: checklist\n---\n\n* [ ] A",
      "```list\n* [ ] A\n```",
    ]) expect(found(source)).toEqual([]);
  });

  test("an item's lines: its sub-items and further text, not the blank lines after it", () => {
    const [list] = found("## F [list: checklist]\n\n* [x] A\n  more\n\n  * [ ] Sub\n  1. [x] Two\n\n* [ ]\n* [-] C\n");
    expect(list).toMatchObject({ head: "## F [list: checklist]", line: 0, after: 1, options: "checklist" });
    expect(list!.items).toEqual([
      { text: "A", checked: true, line: 2, end: 7, subs: [{ text: "Sub", checked: false, line: 5 }, { text: "Two", checked: true, line: 6 }] },
      { text: "C", checked: true, line: 9, end: 10, subs: [] },
    ]);
  });

  test("options, or what is wrong with them", () => {
    expect(parseChecklistOptions("checklist")).toEqual({ settings: { done: "fold", foldFrom: 2, add: true, sort: null }, error: null });
    expect(parseChecklistOptions("checklist, Hide  done, by name,no adding")).toEqual({ settings: { done: "hide", foldFrom: 2, add: false, sort: "name" }, error: null });
    expect(parseChecklistOptions("checklist, show done, later")).toEqual({
      settings: { done: "show", foldFrom: 2, add: true, sort: null },
      error: "“later” is not an option of a checklist: use show done, hide done, fold done 5, by name or no adding.",
    });
  });

  test("the number of ticked items that folds them", () => {
    expect(parseChecklistOptions("checklist, Fold  done 12, by name")).toEqual({ settings: { done: "fold", foldFrom: 12, add: true, sort: "name" }, error: null });
    expect(parseChecklistOptions("checklist, fold done 1").settings.foldFrom).toBe(1);
    for (const wrong of ["fold done", "fold done 0", "fold done -1", "fold done 2.5", "fold done x"]) {
      const { settings, error } = parseChecklistOptions(`checklist, ${wrong}`);
      expect(settings).toMatchObject({ done: "fold", foldFrom: 2 });
      expect(error).toStartWith(`“${wrong}” is not an option`);
    }
  });

  test("an item's first line", () => {
    expect(parseItemLine("- [ ] Milk")).toEqual({ text: "Milk", checked: false });
    expect(parseItemLine("  * [X] Bread ")).toEqual({ text: "Bread", checked: true });
    expect(parseItemLine("+ Tea")).toEqual({ text: "Tea", checked: false });
    expect(parseItemLine("- [/] Half")).toEqual({ text: "Half", checked: false });
  });

  test("shown: open first, then ticked, as written or by name", () => {
    const items = ["- [x] b", "- [ ] **C**", "- [ ] a", "- [x] A"].map(parseItemLine);
    expect(shownOrder(items, null)).toEqual({ open: [1, 2], done: [0, 3] });
    expect(shownOrder(items, "name")).toEqual({ open: [2, 1], done: [3, 0] });
  });
});

describe("changes to a checklist", () => {
  test("ticking changes only the box, or writes one on an item without", () => {
    expect(content(NOTE, { op: "check", item: 0, text: "Milk" })).toBe(NOTE.replace("- [ ] Milk", "- [x] Milk"));
    expect(content(NOTE, { op: "uncheck", item: 1, text: "Bread" })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    expect(content(NOTE, { op: "check", item: 2, text: "Apples" })).toBe(NOTE.replace("- Apples", "- [x] Apples"));
  });

  test("an item with a due date: done on the device's date, its next occurrence added, once", () => {
    const M = "[list: checklist]\n\n";
    const pay = "Pay [due: 2026-12-01]";
    const tick: ListOp = { op: "check", item: 0, text: pay, date: "2026-12-28" };
    const paid = `${M}* [x] ${pay} [done: 2026-12-28]\n* [ ] Milk\n`;
    expect(content(`${M}* [ ] ${pay}\n* [ ] Milk\n`, tick)).toBe(paid);
    expect(content(`${M}* ${pay}\n* [ ] Milk\n`, tick)).toBe(paid);
    // Made again: found without its done date, and left as it is.
    expect(apply(paid, tick)).toEqual({ ok: true, content: paid });
    expect(content(paid, { op: "uncheck", item: 0, text: `${pay} [done: 2026-12-28]` })).toBe(`${M}* [ ] ${pay}\n* [ ] Milk\n`);
    // No due date, no done date.
    // Due at a time: done at a time, and made again a minute later, nothing changes.
    const call: ListOp = { op: "check", item: 0, text: "Call [due: 2026-12-28 14:30]", date: "2026-12-28 14:41" };
    const called = `${M}* [x] Call [due: 2026-12-28 14:30] [done: 2026-12-28 14:41]`;
    expect(content(`${M}* [ ] Call [due: 2026-12-28 14:30]`, call)).toBe(called);
    expect(content(called, { ...call, date: "2026-12-28 14:42" })).toBe(called);
    expect(readListOp(call)).toEqual(call);
    expect(readListOp({ ...call, date: "2026-12-28" })).toEqual({ ...call, date: "2026-12-28" });
    expect(readListOp({ ...call, date: "2026-12-28 14:41]" })).toBeNull();
    expect(content(`${M}* [ ] Milk`, { op: "check", item: 0, text: "Milk", date: "2026-12-28" })).toBe(`${M}* [x] Milk`);

    const water = "Water [due: 2026-12-27] [repeat: weekly]";
    const again: ListOp = { op: "check", item: 0, text: water, date: "2026-12-28" };
    const once = content(`${M}* [ ] ${water}\n  * [ ] Ferns\n* [x] Milk\n`, again);
    expect(once).toBe(`${M}* [x] ${water} [done: 2026-12-28]\n  * [ ] Ferns\n* [ ] Water [due: 2027-01-03] [repeat: weekly]\n* [x] Milk\n`);
    expect(content(once, again)).toBe(once);
    // Untick all starts the list again: what is done of a repeating item stays done.
    expect(content(once, { op: "reset" })).toBe(once.replace("[x] Milk", "[ ] Milk"));
    expect(readListOp({ ...again, date: "today" })).toBeNull();
    // Nested in an item too.
    expect(content(`${M}* [ ] Plants\n  * [ ] ${water}\n`, { op: "check", item: 0, text: "Plants", sub: 0, subText: water, date: "2026-12-28" })).toBe(
      `${M}* [ ] Plants\n  * [x] ${water} [done: 2026-12-28]\n  * [ ] Water [due: 2027-01-03] [repeat: weekly]\n`,
    );
  });

  test("a box nested in an item, by its place or its text", () => {
    const ticked = NOTE.replace("* [ ] Rye", "* [x] Rye");
    expect(content(NOTE, { op: "check", item: 1, text: "Bread", sub: 0, subText: "Rye" })).toBe(ticked);
    expect(content(NOTE, { op: "check", item: 5, text: "Bread", sub: 3, subText: "Rye" })).toBe(ticked);
    expect(apply(NOTE, { op: "check", item: 1, text: "Bread", sub: 0, subText: "White" })).toEqual({ ok: true, content: NOTE, gone: true });
  });

  test("an item moved since is found by its text; one gone changes nothing, and says so", () => {
    const moved = NOTE.replace("- [ ] Milk\n", "- [ ] Eggs\n- [ ] Milk\n");
    expect(content(moved, { op: "check", item: 0, text: "Milk" })).toBe(moved.replace("- [ ] Milk", "- [x] Milk"));
    expect(apply(NOTE, { op: "check", item: 0, text: "Cheese" })).toEqual({ ok: true, content: NOTE, gone: true });
    expect(apply(NOTE, { op: "check", item: 0, text: "Milk" }, 1)).toEqual({ ok: false, error: "not_found" });
  });

  test("adding: after the last item, sub-items included, written as it is; an item there already is unticked", () => {
    expect(content(NOTE, { op: "add", text: "  Rice\n 1 kg " })).toBe(NOTE.replace("- Tea\n", "- Tea\n- [ ] Rice 1 kg\n"));
    expect(content(NOTE, { op: "add", text: "bread" })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    expect(apply(NOTE, { op: "add", text: "milk" })).toEqual({ ok: true, content: NOTE, existing: true });
    expect(content("[list: checklist]\n  * [ ] Eggs\n    * Brown\n\nAfter", { op: "add", text: "Rice" })).toBe("[list: checklist]\n  * [ ] Eggs\n    * Brown\n  * [ ] Rice\n\nAfter");
    expect(apply("[list: checklist]\n- [x] **Milk**", { op: "add", text: "milk" })).toMatchObject({ existing: true, content: "[list: checklist]\n- [ ] **Milk**" });
  });

  test("adding the first item: blank lines around it, so it joins nothing", () => {
    const add: ListOp = { op: "add", text: "B" };
    expect(content("## F [list: checklist]", add)).toBe("## F [list: checklist]\n\n* [ ] B");
    expect(content("## F [list: checklist]\n", add)).toBe("## F [list: checklist]\n\n* [ ] B\n");
    expect(content("## F [list: checklist]\n\n", add)).toBe("## F [list: checklist]\n\n* [ ] B\n");
    expect(content("## F [list: checklist]\nText\n", add)).toBe("## F [list: checklist]\n\n* [ ] B\n\nText\n");
    expect(content("## F [list: checklist]\n\n## G\n", add)).toBe("## F [list: checklist]\n\n* [ ] B\n\n## G\n");
    expect(content("[list: checklist]\r\n\r\nText\r\n", add)).toBe("[list: checklist]\r\n\r\n* [ ] B\r\n\r\nText\r\n");
  });

  test("editing an item's text keeps its marker, box and further lines", () => {
    expect(content(NOTE, { op: "edit", item: 0, text: "Milk", newText: " Oat  milk " })).toBe(NOTE.replace("- [ ] Milk", "- [ ] Oat milk"));
    expect(content(NOTE, { op: "edit", item: 1, text: "Bread", newText: "Loaf" })).toBe(NOTE.replace("* [x] Bread", "* [x] Loaf"));
    expect(content("[list: checklist]\r\n  - [ ] A  \r\n", { op: "edit", item: 0, text: "A", newText: "B" })).toBe("[list: checklist]\r\n  - [ ] B\r\n");
    // Without a box, one is written: a text that starts as a list does stays a text.
    const edited = content(NOTE, { op: "edit", item: 2, text: "Apples", newText: "- Pears" });
    expect(edited).toBe(NOTE.replace("- Apples", "- [ ] - Pears"));
    expect(texts(edited)[0]).toEqual(["Milk", "Bread", "- Pears", "Tea"]);
    expect(apply(NOTE, { op: "edit", item: 0, text: "Milk", newText: "Milk" })).toEqual({ ok: true, content: NOTE });
    expect(apply(NOTE, { op: "edit", item: 0, text: "Cheese", newText: "Brie" })).toEqual({ ok: true, content: NOTE, gone: true });
    // A text longer than what can be added is not cut to that.
    const long = "word ".repeat(200).trim();
    expect(content(`[list: checklist]\n* [ ] ${long}`, { op: "edit", item: 0, text: long, newText: long.replace("word", "Word") })).toBe(`[list: checklist]\n* [ ] ${long.replace("word", "Word")}`);
    expect(readListOp({ op: "edit", item: 0, text: "Milk", newText: "  " })).toBeNull();
    // Invisible spaces go too, at the ends only; one alone is no text.
    expect(content(NOTE, { op: "edit", item: 0, text: "Milk", newText: "\u200b Oat\u200bmilk \u2060" })).toBe(NOTE.replace("- [ ] Milk", "- [ ] Oat\u200bmilk"));
    expect(readListOp({ op: "add", text: "\u200b\u00a0 " })).toBeNull();
  });

  test("a note without a final line break, CRLF", () => {
    expect(content("[list: checklist]\n- [ ] A", { op: "add", text: "B" })).toBe("[list: checklist]\n- [ ] A\n- [ ] B");
    expect(content("[list: checklist]\r\n- [ ] A", { op: "add", text: "B" })).toBe("[list: checklist]\r\n- [ ] A\r\n- [ ] B");
    expect(content("[list: checklist]\r\n- [ ] A\r\n- [ ] B", { op: "move", item: 1, text: "B", to: 0, toText: "A", after: false })).toBe("[list: checklist]\r\n- [ ] B\r\n- [ ] A");
    expect(content("[list: checklist]\r\n- [ ] A\r\n", { op: "check", item: 0, text: "A" })).toBe("[list: checklist]\r\n- [x] A\r\n");
  });

  test("removing takes the sub-items along; clearing the ticked ones; and putting them back", () => {
    const one = apply(NOTE, { op: "remove", item: 1, text: "Bread" });
    expect(one).toEqual({ ok: true, content: NOTE.replace(BREAD, ""), removed: [{ at: 1, line: "* [x] Bread\n  * [ ] Rye", joined: true }] });
    if (!one.ok) return;
    expect(content(one.content, { op: "restore", items: one.removed! })).toBe(NOTE);
    const note = NOTE.replace("- Apples", "- [x] Apples");
    const cleared = apply(note, { op: "clear" });
    expect(cleared).toMatchObject({ content: note.replace(BREAD, "").replace("- [x] Apples\n", ""), removed: [{ at: 1 }, { at: 2, line: "- [x] Apples" }] });
    if (!cleared.ok) return;
    expect(content(cleared.content, { op: "restore", items: cleared.removed! })).toBe(note);
    // The last one, after a blank line: back after it.
    const tea = apply(NOTE, { op: "remove", item: 3, text: "Tea" });
    if (!tea.ok) return;
    expect(content(tea.content, { op: "restore", items: tea.removed! })).toBe(NOTE);
    // The only item, back in an empty checklist.
    const only = apply("## F [list: checklist]\n\n* [x] A\n\nText\n", { op: "clear" });
    if (!only.ok) return;
    expect(texts(content(only.content, { op: "restore", items: only.removed! }))).toEqual([["A"]]);
  });

  test("moving an item: its lines go before or after another, the lines between staying", () => {
    expect(content(NOTE, { op: "move", item: 1, text: "Bread", to: 0, toText: "Milk", after: false })).toBe(NOTE.replace(BREAD, "").replace("- [ ] Milk\n", `${BREAD}- [ ] Milk\n`));
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 1, toText: "Bread", after: true })).toBe(NOTE.replace("- [ ] Milk\n", "").replace(BREAD, `${BREAD}- [ ] Milk\n`));
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 3, toText: "Tea", after: false })).toBe(NOTE.replace("- [ ] Milk\n", "").replace("- Tea", "- [ ] Milk\n- Tea"));
    expect(apply(NOTE, { op: "move", item: 0, text: "Milk", to: 1, toText: "Cheese", after: false })).toEqual({ ok: true, content: NOTE, gone: true });
    expect(content(NOTE, { op: "move", item: 0, text: "Milk", to: 0, toText: "Milk", after: true })).toBe(NOTE);
    expect(readListOp({ op: "move", item: 0, text: "Milk", to: 2, toText: "Tea" })).toBeNull();
  });

  test("moved among items indented otherwise, it is never nested in one of them", () => {
    const source = "[list: checklist]\n   * [ ] A\n     * [ ] Sub\n* [ ] B\n";
    expect(texts(source)).toEqual([["A", "B"]]);
    const moved = content(source, { op: "move", item: 0, text: "A", to: 1, toText: "B", after: true });
    expect(moved).toBe("[list: checklist]\n* [ ] B\n* [ ] A\n  * [ ] Sub\n");
  });

  test("unticking every ticked item, and the boxes nested in them", () => {
    const note = NOTE.replace("* [ ] Rye", "* [x] Rye").replace("- Tea", "- [x] Tea");
    expect(content(note, { op: "reset" })).toBe(note.replaceAll("[x]", "[ ]"));
  });

  test("numbered in the note's order", () => {
    const source = "> [list: checklist]\n> * [ ] Soap\n\n## F [list: checklist]\n* [ ] Milk\n\n## H [list: checklist]\n* [ ] Nails\n";
    expect(content(source, { op: "check", item: 0, text: "Nails" }, 1)).toBe(source.replace("* [ ] Nails", "* [x] Nails"));
    expect(apply(source, { op: "check", item: 0, text: "Milk" }, 2)).toEqual({ ok: false, error: "not_found" });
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
    expect(readListOp({ op: "restore", items: [{ at: 0, line: "- [x] Milk\n  - [ ] Oat" }] })).not.toBeNull();
    expect(readListOp({ op: "restore", items: [{ at: 0, line: "# Not an item" }] })).toBeNull();
    expect(readListOp({ op: "check", item: 0, text: "Milk", sub: 1, subText: "Oat" })).toEqual({ op: "check", item: 0, text: "Milk", sub: 1, subText: "Oat" });
    expect(readListOp({ op: "check", item: 0, text: "Milk", sub: 1 })).toBeNull();
    expect(readListOp({ op: "restore", items: [] })).toBeNull();
    expect(readListOp({ op: "delete-note" })).toBeNull();
    expect(readListOp(null)).toBeNull();
  });
});

describe("each change made twice does nothing more (a change sent again, or replayed)", () => {
  const twice = (source: string, op: ListOp, head?: string) => {
    const once = applyListOp(md, source, 0, op, head);
    if (!once.ok) throw new Error(once.error);
    const again = applyListOp(md, once.content, 0, op, head);
    if (!again.ok) throw new Error(again.error);
    return [once.content, again.content];
  };
  const ops: [string, ListOp][] = [
    ["add", { op: "add", text: "Rice" }],
    ["check a sub-item", { op: "check", item: 1, text: "Bread", sub: 0, subText: "Rye" }],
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
    expect(content(later, { op: "clear", seen })).toBe(later.replace(BREAD, ""));
    expect(content(later, { op: "reset", seen })).toBe(later.replace("* [x] Bread", "* [ ] Bread"));
    // An item seen ticked but unticked elsewhere since is left open, not removed.
    expect(content(NOTE.replace("* [x] Bread", "* [ ] Bread"), { op: "clear", seen })).toBe(NOTE.replace("* [x] Bread", "* [ ] Bread"));
    // Without `seen` (MCP, scripts): every ticked item.
    expect(content(later, { op: "clear" })).toBe(later.replace(BREAD, "").replace("- [x] Tea\n", ""));
  });

  test("a checklist is found by its marker's line when one was added above it", () => {
    const two = "## Hardware [list: checklist]\n\n- [ ] Nails\n\n" + NOTE;
    const r = applyListOp(md, two, 0, { op: "check", item: 0, text: "Milk" }, "## Food [list: checklist]");
    expect(r).toMatchObject({ ok: true, content: two.replace("- [ ] Milk", "- [x] Milk") });
    // Several with that line: as numbered.
    const same = "[list: checklist]\n- [ ] A\n\n[list: checklist]\n- [ ] B\n";
    expect(applyListOp(md, same, 1, { op: "check", item: 0, text: "B" }, "[list: checklist]")).toMatchObject({ ok: true, content: same.replace("- [ ] B", "- [x] B") });
  });
});

test("the index: a checklist's items are the note's words, tags and links, tasks only with a due date, sub-items too", () => {
  const source = "## Shop [list: checklist]\n\n* [ ] Milk [due: 2026-12-01]\n  * [ ] Oat\n* [x] #bread for [[Garden plan|the shed]]\n\nText\n\n* [ ] A task\n";
  const note = extractNote(md, source, "Shop");
  expect(note.text.split("\n")).toEqual(["Shop", "Milk due: 2026-12-01", "Oat", "#bread for the shed", "Text", "A task"]);
  expect(note.textLines).toEqual([0, 2, 3, 4, 6, 8]);
  expect(note.tasks.map((task) => [task.text, task.due, task.line])).toEqual([["Milk", "2026-12-01", 2], ["A task", null, 8]]);
  const nested = extractNote(md, "[list: checklist]\n* [ ] A\n  * [x] B [due: 2026-12-02]\n* [ ] C [due: soon]\n", "Shop");
  expect(nested.tasks).toEqual([{ line: 2, parentLine: null, text: "B", state: "done", due: "2026-12-02" }]);
  expect(note.tags.map((tag) => tag.tag)).toEqual(["bread"]);
  expect(note.links).toEqual([{ kind: "wiki", target: "Garden plan", line: 4, context: "#bread for the shed" }]);
  // `has:list` finds the note.
  expect(note.attributes[0]).toEqual({ name: "list", value: "checklist", line: 0, itemLine: null, context: "Shop" });
});

test("an item's text without its marks, for sorting and for finding one already there", () => {
  expect(plainItemText("**Milk** and *eggs*, _fresh_ ~~Bread~~ `2 kg` ==now==")).toBe("Milk and eggs, fresh Bread 2 kg now");
  expect(plainItemText("snake_case 2*3 \\*star")).toBe("snake_case 2*3 *star");
  expect(plainItemText("See [[Work/Plan|the plan]], [[Ideas]] and [the *shop*](https://example.com/a_b 'Shop')")).toBe("See the plan, Ideas and the shop");
  expect(plainItemText("<https://example.com>")).toBe("https://example.com");
  expect(plainItemText("icon:car Fuel")).toBe("Fuel");
});

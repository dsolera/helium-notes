import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { insertDue, insertLink, insertTag, insertWikilink, today, toggleTask, toggleWrap } from "./editor-commands";

/** Applies a command to `doc`, where `|` marks the cursor and `^…^` a selection. */
function run(doc: string, command: (s: EditorState) => TransactionSpec): string {
  let selection: EditorSelection;
  const sel = doc.indexOf("^");
  if (sel >= 0) {
    const end = doc.indexOf("^", sel + 1) - 1;
    doc = doc.replaceAll("^", "");
    selection = EditorSelection.create([EditorSelection.range(sel, end)]);
  } else {
    const at = doc.indexOf("|");
    doc = doc.replace("|", "");
    selection = EditorSelection.create([EditorSelection.cursor(at)]);
  }
  const state = EditorState.create({ doc, selection, extensions: EditorState.allowMultipleSelections.of(true) });
  const next = state.update(command(state)).state;
  const out = next.doc.toString();
  const r = next.selection.main;
  if (r.empty) return out.slice(0, r.head) + "|" + out.slice(r.head);
  return out.slice(0, r.from) + "^" + out.slice(r.from, r.to) + "^" + out.slice(r.to);
}

describe("task", () => {
  test("plain text, list items and empty lines become tasks", () => {
    expect(run("Buy milk|", toggleTask)).toBe("- [ ] Buy milk|");
    expect(run("- Buy milk|", toggleTask)).toBe("- [ ] Buy milk|");
    expect(run("1. Buy milk|", toggleTask)).toBe("1. [ ] Buy milk|");
    expect(run("|", toggleTask)).toBe("- [ ] |");
    expect(run("  nested|", toggleTask)).toBe("  - [ ] nested|");
    expect(run("> quoted|", toggleTask)).toBe("> - [ ] quoted|");
  });

  test("a task becomes a plain list item again, checked or not", () => {
    expect(run("- [ ] Buy milk|", toggleTask)).toBe("- Buy milk|");
    expect(run("* [x] Done|", toggleTask)).toBe("* Done|");
    expect(run("- [/] Half|", toggleTask)).toBe("- Half|");
    expect(run("- [-] Gone|", toggleTask)).toBe("- Gone|");
  });

  test("every selected line, only once", () => {
    expect(run("^a\nb^\nc", toggleTask)).toBe("- [ ] ^a\n- [ ] b^\nc");
  });
});

describe("wikilink, tag and due date", () => {
  test("wikilink: empty puts the cursor inside, a selection is wrapped", () => {
    expect(run("See |", insertWikilink)).toBe("See [[|]]");
    expect(run("See ^Garden plan^ now", insertWikilink)).toBe("See [[Garden plan]]| now");
  });

  test("tag: adds a space when stuck to a word", () => {
    expect(run("idea|", insertTag)).toBe("idea #|");
    expect(run("idea |", insertTag)).toBe("idea #|");
    expect(run("|", insertTag)).toBe("#|");
  });

  test("due: today's date, selected so typing replaces it", () => {
    expect(run("- [ ] Call|", (s) => insertDue(s, "2026-11-26"))).toBe("- [ ] Call [due: ^2026-11-26^]");
    expect(run("|", (s) => insertDue(s, "2026-11-26"))).toBe("[due: ^2026-11-26^]");
  });

  test("today is the local date", () => {
    expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("bold, italic and code", () => {
  const bold = (s: EditorState) => toggleWrap(s, "**");
  const italic = (s: EditorState) => toggleWrap(s, "*");
  const code = (s: EditorState) => toggleWrap(s, "`");

  test("wrap the selection, keeping it selected", () => {
    expect(run("a ^word^ b", bold)).toBe("a **^word^** b");
    expect(run("a ^word^ b", italic)).toBe("a *^word^* b");
    expect(run("a ^x = 1^ b", code)).toBe("a `^x = 1^` b");
  });

  test("unwrap a selection that is already wrapped", () => {
    expect(run("a **^word^** b", bold)).toBe("a ^word^ b");
    expect(run("a *^word^* b", italic)).toBe("a ^word^ b");
    expect(run("a `^x^` b", code)).toBe("a ^x^ b");
  });

  test("italic and bold are told apart by the number of stars", () => {
    expect(run("**^word^**", italic)).toBe("***^word^***");
    expect(run("***^word^***", italic)).toBe("**^word^**");
    expect(run("***^word^***", bold)).toBe("*^word^*");
    expect(run("*^word^*", bold)).toBe("***^word^***");
  });

  test("strikethrough uses two tildes, and one tilde alone is not taken for it", () => {
    const strike = (s: EditorState) => toggleWrap(s, "~~");
    expect(run("a ^gone^ b", strike)).toBe("a ~~^gone^~~ b");
    expect(run("a ~~^gone^~~ b", strike)).toBe("a ^gone^ b");
    expect(run("~^x^~", strike)).toBe("~~~^x^~~~");
    expect(run("a |", strike)).toBe("a ~~|~~");
  });

  test("no selection: a pair of markers around the cursor, and out of an empty pair", () => {
    expect(run("a |", bold)).toBe("a **|**");
    expect(run("a **|**", bold)).toBe("a |");
    expect(run("a |", code)).toBe("a `|`");
  });
});

describe("link", () => {
  test("selected text becomes the link's text, the cursor goes to the address", () => {
    expect(run("see ^the docs^ now", insertLink)).toBe("see [the docs](|) now");
  });

  test("a selected address becomes the link's address, the cursor goes to the text", () => {
    expect(run("^https://example.com/a^", insertLink)).toBe("[|](https://example.com/a)");
  });

  test("nothing selected: an empty link, the cursor in the text", () => {
    expect(run("a |", insertLink)).toBe("a [|]()");
  });
});

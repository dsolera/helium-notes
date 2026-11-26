import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { insertDue, insertTag, insertWikilink, today, toggleTask } from "./editor-commands";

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

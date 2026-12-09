import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { addColumn, addRow, cycleAlign, deleteColumn, deleteRow, displayWidth, insertTable, moveCell, moveRow, tableContext, tableEnter, tidyTable } from "./editor-table";

/** `doc` with `‸` for the cursor or `«…»` for a selection (`|` is a table's pipe). */
function stateOf(doc: string): EditorState {
  let selection: EditorSelection;
  const open = doc.indexOf("«");
  if (open >= 0) {
    const close = doc.indexOf("»") - 1;
    doc = doc.replace("«", "").replace("»", "");
    selection = EditorSelection.create([EditorSelection.range(open, close)]);
  } else {
    const at = doc.indexOf("‸");
    doc = doc.replace("‸", "");
    selection = EditorSelection.create([EditorSelection.cursor(at)]);
  }
  return EditorState.create({ doc, selection, extensions: markdown({ base: markdownLanguage }) });
}

/** Applies a command to `doc` (see stateOf) and gives the text back, marked the same way. */
function run(doc: string, command: (s: EditorState) => TransactionSpec | null): string {
  const state = stateOf(doc);
  const next = state.update(command(state) ?? {}).state;
  const out = next.doc.toString();
  const r = next.selection.main;
  if (r.empty) return out.slice(0, r.head) + "‸" + out.slice(r.head);
  return out.slice(0, r.from) + "«" + out.slice(r.from, r.to) + "»" + out.slice(r.to);
}

const T = (...lines: string[]) => lines.join("\n");

describe("insert a table", () => {
  test("after a line of text, apart from it, the cursor in the first header cell", () => {
    expect(run("Text‸", insertTable)).toBe(T("Text", "", "| ‸ |  |", "| --- | --- |", "|  |  |"));
  });

  test("in place of an empty line, blank lines kept around it", () => {
    expect(run(T("a", "‸", "b"), insertTable)).toBe(T("a", "", "| ‸ |  |", "| --- | --- |", "|  |  |", "", "b"));
    expect(run("‸", insertTable)).toBe(T("| ‸ |  |", "| --- | --- |", "|  |  |"));
  });

  test("the inserted table is a table", () => {
    const state = stateOf(T("| ‸ |  |", "| --- | --- |", "|  |  |"));
    expect(tableContext(state)).toEqual({ align: null });
  });
});

describe("rows", () => {
  const table = (body: string) => T("| A | B |", "| - | - |", body);

  test("below, shaped like the cursor's row, the cursor in the same column", () => {
    expect(run(table("| 1 | 2‸ |"), (s) => addRow(s, true))).toBe(T("| A | B |", "| - | - |", "| 1 | 2 |", "|   | ‸  |"));
  });

  test("above", () => {
    expect(run(table("| 1‸ | 2 |"), (s) => addRow(s, false))).toBe(T("| A | B |", "| - | - |", "| ‸  |   |", "| 1 | 2 |"));
  });

  test("never above the header; below it, the first body row", () => {
    expect(run(table("| 1 | 2 |").replace("A", "A‸"), (s) => addRow(s, false))).toBe(table("| 1 | 2 |").replace("A", "A‸"));
    expect(run(table("| 1 | 2 |").replace("A", "A‸"), (s) => addRow(s, true))).toBe(T("| A | B |", "| - | - |", "| ‸  |   |", "| 1 | 2 |"));
  });

  test("delete: the cursor goes to the row taking its place, or to the header", () => {
    expect(run(T("| A | B |", "| - | - |", "| 1‸ | 2 |", "| 3 | 4 |"), deleteRow)).toBe(T("| A | B |", "| - | - |", "| ‸3 | 4 |"));
    expect(run(table("| 1 | 2‸ |"), deleteRow)).toBe(T("| A | ‸B |", "| - | - |"));
    expect(run(table("| 1 | 2 |").replace("A", "A‸"), deleteRow)).toBe(table("| 1 | 2 |").replace("A", "A‸"));
  });

  test("in a quote, rows keep the quote", () => {
    expect(run(T("> | A |", "> | - |", "> | 1‸ |"), (s) => addRow(s, true))).toBe(T("> | A |", "> | - |", "> | 1 |", "> | ‸  |"));
  });
});

describe("columns", () => {
  const table = T("| A | B |", "| - | - |", "| 1‸ | 2 |");

  test("right and left of the cursor's, the cursor in it", () => {
    expect(run(table, (s) => addColumn(s, true))).toBe(T("| A |  | B |", "| - | --- | - |", "| 1 | ‸ | 2 |"));
    expect(run(table, (s) => addColumn(s, false))).toBe(T("|  | A | B |", "| --- | - | - |", "| ‸ | 1 | 2 |"));
  });

  test("delete, but never the only one", () => {
    expect(run(table, deleteColumn)).toBe(T("| B |", "| - |", "| ‸2 |"));
    expect(run(T("| A |", "| - |", "| 1‸ |"), deleteColumn)).toBe(T("| A |", "| - |", "| 1‸ |"));
  });

  test("an escaped pipe stays in its cell", () => {
    expect(run(T("| A | B |", "| - | - |", "| a \\| b | c‸ |"), deleteColumn)).toBe(T("| A |", "| - |", "| ‸a \\| b |"));
  });

  test("rows without the outer pipes", () => {
    expect(run(T("A | B", "-- | --", "1 | 2‸"), deleteColumn)).toBe(T("|A |", "|-- |", "|‸1 |"));
    expect(run(T("A | B‸", "-- | --"), (s) => addColumn(s, true))).toBe(T("A | B| ‸ ", "-- | --| --- "));
  });
});

describe("align", () => {
  test("none, left, centre, right, none, the delimiter as wide as it was", () => {
    const steps = ["| --- |", "| :-- |", "| :-: |", "| --: |", "| --- |"];
    for (let i = 0; i + 1 < steps.length; i++) {
      expect(run(T("| A‸ |", steps[i]!, "| 1 |"), cycleAlign)).toBe(T("| A‸ |", steps[i + 1]!, "| 1 |"));
    }
  });

  test("the toolbar is told the column's alignment", () => {
    expect(tableContext(stateOf(T("| A | B‸ |", "| - | :-: |")))).toEqual({ align: "center" });
    expect(tableContext(stateOf(T("Text‸", "", "| A |", "| - |")))).toBeNull();
  });
});

describe("tidy", () => {
  test("pads cells so the pipes line up, as each column is aligned; the cursor keeps its place", () => {
    const before = T("| Name | Qty |", "|:-|-:|", "| Ap‸ple | 3 |", "| 柿 | 12 |", "| x |");
    expect(run(before, tidyTable)).toBe(T("| Name  | Qty |", "| :---- | --: |", "| Ap‸ple |   3 |", "| 柿    |  12 |", "| x     |     |"));
  });

  test("an empty cell in a right-aligned column", () => {
    expect(run(T("| Count |", "| -: |", "| ‸ |"), tidyTable)).toBe(T("| Count |", "| ----: |", "| ‸      |"));
  });

  test("wide characters count twice, marks not at all", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("日本")).toBe(4);
    expect(displayWidth("é")).toBe(1);
    expect(displayWidth("👍")).toBe(2);
  });
});

describe("Tab and Shift+Tab", () => {
  const table = (body: string, header = "| A | B |") => T(header, "| - | - |", body);

  test("the next cell, its text selected, past the delimiter row", () => {
    expect(run(table("| 1 | 2 |", "| A‸ | B |"), (s) => moveCell(s, true))).toBe(table("| 1 | 2 |", "| A | «B» |"));
    expect(run(table("| 1 | 2 |", "| A | B‸ |"), (s) => moveCell(s, true))).toBe(table("| «1» | 2 |"));
  });

  test("Tab in the last cell adds a row", () => {
    expect(run(table("| 1 | 2‸ |"), (s) => moveCell(s, true))).toBe(T("| A | B |", "| - | - |", "| 1 | 2 |", "| ‸  |   |"));
  });

  test("the previous cell; nothing before the first, the key still taken", () => {
    expect(run(table("| 1‸ | 2 |"), (s) => moveCell(s, false))).toBe(table("| 1 | 2 |", "| A | «B» |"));
    const first = table("| 1 | 2 |", "| A‸ | B |");
    expect(run(first, (s) => moveCell(s, false))).toBe(first);
    expect(moveCell(stateOf(first), false)).toEqual({});
  });

  test("a row short of cells gets the one moved to", () => {
    expect(run(table("| 1‸ |"), (s) => moveCell(s, true))).toBe(table("| 1 | ‸ |"));
  });

  test("outside a table, nothing: Tab nests list items as before", () => {
    expect(moveCell(stateOf("* item‸"), true)).toBeNull();
  });
});

describe("Enter", () => {
  test("a new row below, the cursor in the same column", () => {
    expect(run(T("| A | B |", "| - | - |", "| 1 | 2‸ |"), tableEnter)).toBe(T("| A | B |", "| - | - |", "| 1 | 2 |", "|   | ‸  |"));
  });

  test("on an empty last row, out of the table", () => {
    expect(run(T("| A |", "| - |", "| 1 |", "| ‸ |"), tableEnter)).toBe(T("| A |", "| - |", "| 1 |", "‸"));
    expect(run(T("> | A |", "> | - |", "> |  ‸|"), tableEnter)).toBe(T("> | A |", "> | - |", ">‸"));
  });

  test("not with a selection, nor outside a table", () => {
    expect(tableEnter(stateOf(T("| «A» |", "| - |")))).toBeNull();
    expect(tableEnter(stateOf("Text‸"))).toBeNull();
  });
});

describe("Alt+↑ and Alt+↓", () => {
  const table = T("| A |", "| - |", "| 1 |", "| 2‸ |", "| 3 |");

  test("body rows change places, the cursor moving with its row", () => {
    expect(run(table, (s) => moveRow(s, true))).toBe(T("| A |", "| - |", "| 2‸ |", "| 1 |", "| 3 |"));
    expect(run(table, (s) => moveRow(s, false))).toBe(T("| A |", "| - |", "| 1 |", "| 3 |", "| 2‸ |"));
  });

  test("never past the delimiter row or out of the table, the keys still taken", () => {
    const top = T("| A |", "| - |", "| 1‸ |", "| 2 |");
    expect(moveRow(stateOf(top), true)).toEqual({});
    const bottom = T("| A |", "| - |", "| 1 |", "| 2‸ |", "", "Text");
    expect(moveRow(stateOf(bottom), false)).toEqual({});
    expect(moveRow(stateOf(T("| A‸ |", "| - |", "| 1 |")), false)).toEqual({});
  });

  test("outside a table, CodeMirror's own line move", () => {
    expect(moveRow(stateOf(T("a‸", "b")), false)).toBeNull();
  });
});

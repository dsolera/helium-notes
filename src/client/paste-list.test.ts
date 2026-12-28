/** Items pasted into a list join it (Requirements: 63). */
import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { pasteIntoList } from "./paste-list";

const extensions = markdown({ base: markdownLanguage });

/** `doc` after pasting `text` at `|`, or over what is between two `^`; null when it is pasted as it is. */
function paste(doc: string, text: string): string | null {
  const [a, b] = doc.includes("^") ? [doc.indexOf("^"), doc.lastIndexOf("^") - 1] : [doc.indexOf("|"), doc.indexOf("|")];
  const state = EditorState.create({ doc: doc.replaceAll("^", "").replace("|", ""), selection: EditorSelection.single(a, b), extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const spec = pasteIntoList(state, text);
  if (!spec) return null;
  const next = state.update(spec).state;
  const at = next.selection.main.head;
  return next.sliceDoc(0, at) + "|" + next.sliceDoc(at);
}

describe("where", () => {
  test("an item with no text is filled by the first one, whatever the markers", () => {
    expect(paste("* Milk\n* |", "- Eggs\n- Bread\n")).toBe("* Milk\n* Eggs\n* Bread|");
    expect(paste("- |\n- Milk", "* Eggs")).toBe("- Eggs|\n- Milk");
    expect(paste("* ^Old^\n* Milk", "• Eggs\n•\tBread")).toBe("* Eggs\n* Bread|\n* Milk");
    expect(paste("*|", "* Eggs")).toBe("* Eggs|");
  });

  test("at the start of an item's text, or before its marker, they go above it", () => {
    expect(paste("* |Milk", "* Eggs\n* Bread")).toBe("* Eggs\n* Bread|\n* Milk");
    expect(paste("* [x] |Milk", "* Eggs")).toBe("* [ ] Eggs|\n* [x] Milk");
    expect(paste("* Tea\n|* Milk", "- Eggs\n")).toBe("* Tea\n* Eggs|\n* Milk");
  });

  test("at the end of an item's text, they go under it", () => {
    expect(paste("* Milk|\n* Tea", "* Eggs\n* Bread")).toBe("* Milk\n* Eggs\n* Bread|\n* Tea");
    expect(paste("* Milk|", "* Eggs")).toBe("* Milk\n* Eggs|");
  });

  test("on an empty line beside a list, they join it", () => {
    expect(paste("* Milk\n|", "- Eggs\n- Bread")).toBe("* Milk\n* Eggs\n* Bread|");
    expect(paste("* Milk\n  * Skimmed\n|", "- Eggs")).toBe("* Milk\n  * Skimmed\n* Eggs|");
    expect(paste("# Shop\n|\n1. Milk", "- Eggs")).toBe("# Shop\n1. Eggs|\n2. Milk");
  });

  test("a selection that starts inside an item, its first marker left out", () => {
    expect(paste("* [ ] |", "Eggs\n- [x] Bread\n- Tea")).toBe("* [ ] Eggs\n* [x] Bread\n* [ ] Tea|");
    expect(paste("* Fresh |", "eggs\n- Bread")).toBe("* Fresh eggs\n* Bread|");
  });
});

test("tasks: their own boxes kept, given to items without one in a list of tasks", () => {
  expect(paste("* [ ] |", "* [ ] Eggs")).toBe("* [ ] Eggs|");
  expect(paste("* [ ] |", "- [x] Eggs\n- Bread\n- [/] Tea")).toBe("* [x] Eggs\n* [ ] Bread\n* [/] Tea|");
  expect(paste("* |", "* [ ] Eggs\n* [x] Bread")).toBe("* [ ] Eggs\n* [x] Bread|");
  expect(paste("* [x] Milk|", "* Eggs")).toBe("* [x] Milk\n* [ ] Eggs|");
});

test("numbers go on, and the items after them are numbered again", () => {
  expect(paste("1. Milk\n2. |\n3. Tea", "* Eggs\n* Bread")).toBe("1. Milk\n2. Eggs\n3. Bread|\n4. Tea");
  expect(paste("1. Milk|\n2. Tea", "1. Eggs\n2. Bread")).toBe("1. Milk\n2. Eggs\n3. Bread|\n4. Tea");
  expect(paste("1. Milk\n1. |\n1. Tea", "* Eggs\n* Bread")).toBe("1. Milk\n1. Eggs\n1. Bread|\n1. Tea");
  expect(paste("* |", "1. Eggs\n2. Bread")).toBe("* Eggs\n* Bread|");
});

describe("nesting", () => {
  test("sub-items stay under their item, at its text's column, with their own markers", () => {
    expect(paste("* |", "- Eggs\n    - Brown\n    - White\n- Bread")).toBe("* Eggs\n  - Brown\n  - White\n* Bread|");
    expect(paste("1. |", "- Eggs\n\t- Brown\n- Bread")).toBe("1. Eggs\n   - Brown\n2. Bread|");
    expect(paste("* Shop\n  * |", "* Eggs\n  * Brown\n* Bread")).toBe("* Shop\n  * Eggs\n    * Brown\n  * Bread|");
    expect(paste("* |", "    * Eggs\n    * Bread")).toBe("* Eggs\n* Bread|");
  });

  test("an item's other lines and code move with it", () => {
    expect(paste("1. |", "- Run\n  this:\n\n  ```\n  - a\n  ```\n- Stop")).toBe("1. Run\n   this:\n\n   ```\n   - a\n   ```\n2. Stop|");
  });

  test("in a quote, and in a list block, where items are flat", () => {
    expect(paste("> * |", "- Eggs\n  - Brown")).toBe("> * Eggs\n>   - Brown|");
    expect(paste("```list\n* [ ] |\n```", "- Eggs\n  - Brown")).toBe("```list\n* [ ] Eggs\n* [ ] Brown|\n```");
  });
});

test("text after the pasted list stays as it is", () => {
  expect(paste("* |", "- Eggs\n\nThen - go home\n- now")).toBe("* Eggs\n\nThen - go home\n- now|");
});

test("pasted as it is: not items, not in a list, in code, inside a text", () => {
  expect(paste("* |", "Eggs")).toBeNull();
  expect(paste("* |", "**Eggs** and -5")).toBeNull();
  expect(paste("Text|", "* Eggs")).toBeNull();
  expect(paste("|", "* Eggs")).toBeNull();
  expect(paste("* Milk\n\n|", "- Eggs")).toBeNull();
  expect(paste("* Mi|lk", "* Eggs")).toBeNull();
  expect(paste("* Temperature: |", "- 5 degrees")).toBeNull();
  expect(paste("```\n* |\n```", "* Eggs")).toBeNull();
});

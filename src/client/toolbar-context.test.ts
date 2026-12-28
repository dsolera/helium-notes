import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { describe, expect, test } from "bun:test";
import { NOTE_SYNTAX } from "./markdown-code";
import { insertDue, insertRepeat } from "./editor-commands";
import { atAttributePlace, attributeOnLine, DESKTOP_SWAPS, dimmed, editContext, PHONE_SWAPS, swapped, type EditContext } from "./toolbar-context";

/** An editor's state with the cursor at `|`. */
function stateOf(text: string): EditorState {
  const at = text.indexOf("‸");
  const state = EditorState.create({ doc: text.replace("‸", ""), selection: { anchor: at }, extensions: [markdown({ base: markdownLanguage, extensions: NOTE_SYNTAX })] });
  ensureSyntaxTree(state, state.doc.length, 1000);
  return state;
}
const at = (text: string) => editContext(stateOf(text));

describe("where the cursor is", () => {
  test("text, a list, a task, its due date", () => {
    expect(at("Text‸")).toMatchObject({ place: "text", task: false });
    expect(at("# Title‸").place).toBe("text");
    expect(at("* a‸")).toMatchObject({ place: "list", task: false });
    expect(at("1. ‸").place).toBe("list");
    expect(at("* a\n\n  more‸")).toMatchObject({ place: "list", task: false });
    expect(at("* a\n‸").place).toBe("text");
    expect(at("> * [ ] a‸")).toMatchObject({ place: "list", task: true, due: false });
    expect(at("* [ ] ‸").task).toBe(true);
    expect(at("* [ ] a‸ [due: 2026-12-30]").due).toBe(true);
    expect(at("* [ ] a‸ [due: soon]").due).toBe(false);
    expect(at("* [ ] a‸ `[due: 2026-12-30]`").due).toBe(false);
  });

  test("a table, code, a widget", () => {
    expect(at("| a |\n| :- |\n| ‸ |")).toMatchObject({ place: "table", table: { align: "left" } });
    expect(at("```\n* [ ] a‸\n```")).toMatchObject({ place: "code", task: false, widget: false });
    expect(at("```query\nis:open‸\n```")).toMatchObject({ place: "code", widget: true });
    expect(at("```\na\n```\n\nText‸").place).toBe("text");
    expect(at("Some `code‸`").place).toBe("text");
  });

  test("the attribute Due and Repeat change", () => {
    const state = stateOf("* [ ] ‸a [due: 2026-12-30] `[repeat: daily]`");
    const due = attributeOnLine(state, "due")!;
    expect(state.sliceDoc(due.from, due.to)).toBe("2026-12-30");
    expect(attributeOnLine(state, "repeat")).toBeNull();
  });
});

test("Due goes at the task's end, Repeat right after the due date, wherever the cursor is", () => {
  const written = (text: string, name: "due" | "repeat") => {
    const state = stateOf(text);
    const spec = name === "due" ? insertDue(atAttributePlace(state, name), "2026-12-30") : insertRepeat(atAttributePlace(state, name));
    return state.update(spec).state.doc.toString();
  };
  expect(written("* [ ] Buy‸ milk", "due")).toBe("* [ ] Buy milk [due: 2026-12-30]");
  expect(written("* [ ] ‸", "due")).toBe("* [ ] [due: 2026-12-30]");
  expect(written("* [ ] Buy [due: 2026‸-12-30] #shop", "repeat")).toBe("* [ ] Buy [due: 2026-12-30] [repeat: weekly] #shop");
});

describe("the buttons", () => {
  const shown = (c: EditContext, phone: boolean) => (phone ? PHONE_SWAPS : DESKTOP_SWAPS).map((s) => s[swapped(s, c, phone) ? 1 : 0]).map((a) => (dimmed(a, c) ? `(${a})` : a));
  test("on a computer", () => {
    expect(shown(at("Text‸"), false)).toEqual(["quote", "codeblock", "(table)", "(widget)"]);
    expect(shown(at("Text\n\n‸"), false)).toEqual(["quote", "codeblock", "table", "widget"]);
    expect(shown(at("* a‸"), false)).toEqual(["indent", "outdent", "(due)", "(repeat)"]);
    expect(shown(at("* [ ] a‸"), false)).toEqual(["indent", "outdent", "due", "(repeat)"]);
    expect(shown(at("* [ ] a‸ [due: 2026-12-30]"), false)).toEqual(["indent", "outdent", "due", "repeat"]);
    expect(shown(at("```\na‸\n```"), false)).toEqual(["indent", "outdent", "(table)", "(widget)"]);
    expect(shown(at("```query\na‸\n```"), false)).toEqual(["indent", "outdent", "(table)", "widget"]);
  });
  test("on a phone", () => {
    expect(shown(at("Text‸"), true)).toEqual(["quote", "codeblock", "heading", "bullets"]);
    expect(shown(at("* a‸"), true)).toEqual(["indent", "outdent", "(heading)", "bullets"]);
    expect(shown(at("* [ ] a‸ [due: 2026-12-30]"), true)).toEqual(["indent", "outdent", "due", "repeat"]);
    expect(shown(at("| a |\n| - |\n| ‸ |"), true)).toEqual(["indent", "outdent", "(heading)", "(bullets)"]);
  });
});

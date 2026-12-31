import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { describe, expect, test } from "bun:test";
import { checklistCompletion, toggleChecklist } from "./checklist-completion";
import { NOTE_SYNTAX } from "./markdown-code";

/** An editor's state with the cursor at `|`. */
function stateOf(text: string): EditorState {
  const at = text.indexOf("|");
  return EditorState.create({ doc: text.slice(0, at) + text.slice(at + 1), selection: { anchor: at }, extensions: [markdown({ base: markdownLanguage, extensions: NOTE_SYNTAX })] });
}

describe("the Checklist button", () => {
  const run = (text: string) => {
    const state = stateOf(text);
    const next = state.update(toggleChecklist(state)).state;
    const at = next.selection.main.head;
    return next.sliceDoc(0, at) + "|" + next.sliceDoc(at);
  };
  const doc = (text: string) => run(text).replace("|", "");

  test("marks the heading, from it or from the list right under it", () => {
    expect(doc("## Food|\n\n* [ ] A")).toBe("## Food [list: checklist]\n\n* [ ] A");
    expect(doc("## Food ##|")).toBe("## Food [list: checklist] ##");
    expect(doc("## Food\n\n* [ ] A\n\n* [ ] B|")).toBe("## Food [list: checklist]\n\n* [ ] A\n\n* [ ] B");
  });

  test("a list under anything else gets a line of its own", () => {
    expect(doc("* [ ] A|")).toBe("[list: checklist]\n\n* [ ] A");
    expect(doc("Text\n* [ ] A|")).toBe("Text\n\n[list: checklist]\n\n* [ ] A");
  });

  test("takes the marker away, from it or from an item", () => {
    expect(doc("## Food [list: checklist, by name]|\n\n* [ ] A")).toBe("## Food\n\n* [ ] A");
    expect(doc("[list: checklist]\n\n* [ ] A|")).toBe("* [ ] A");
    expect(doc("Text\n\n[list: checklist]|")).toBe("Text\n\n");
  });

  test("starts a new one on an empty line, or under the text", () => {
    expect(run("|")).toBe("[list: checklist]\n\n* [ ] |");
    expect(run("Text|\nmore\n\nAfter")).toBe("Text\nmore\n\n[list: checklist]\n\n* [ ] |\n\nAfter");
    expect(run("Text\n|\nAfter")).toBe("Text\n\n[list: checklist]\n\n* [ ] |\n\nAfter");
  });

  test("nothing in code, a quote or a numbered list", () => {
    for (const text of ["```\na|\n```", "> a|", "1. a|"]) expect(run(text)).toBe(text);
  });
});

describe("suggestions in the marker", () => {
  const offered = (text: string, explicit = false) => {
    const state = stateOf(text);
    return checklistCompletion(new CompletionContext(state, state.selection.main.head, explicit))?.options.map((o) => o.label) ?? null;
  };

  test("checklist, then the options not there yet", () => {
    expect(offered("## Food [list:|")).toEqual(["checklist"]);
    expect(offered("## Food [list: che|]")).toEqual(["checklist"]);
    expect(offered("## Food [list: checklist|]")).toBe(null);
    expect(offered("## Food [list: checklist, |]")).toEqual(["show done", "hide done", "fold done 5", "by name", "no adding"]);
    expect(offered("## Food [list: checklist, by name, |]")).toEqual(["show done", "hide done", "fold done 5", "no adding"]);
    expect(offered("## Food [list: checklist, fold done 3, |]")).toEqual(["show done", "hide done", "by name", "no adding"]);
    expect(offered("## Food [list: checklist, fold done|]")).toEqual(["fold done 5"]);
    expect(offered("## Food [list: checklist, fold done 3|]")).toBe(null);
    expect(offered("## Food [list: checklist, h|")).toEqual(["hide done"]);
  });

  test("not in another list attribute", () => {
    expect(offered("[list: groceries|]")).toBe(null);
  });
});

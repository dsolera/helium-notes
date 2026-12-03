import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { taskCompletion } from "./task-completion";

/** The suggestions with the cursor at `|`, and where they replace from. */
function suggest(text: string): { from: number; labels: string[] } | null {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", "") });
  const result = taskCompletion(new CompletionContext(state, pos, false));
  return result && { from: result.from, labels: result.options.map((o) => o.label) };
}

describe("task box suggestions", () => {
  test("after a list marker and [", () => {
    expect(suggest("- [|")).toEqual({ from: 2, labels: ["[ ]", "[/]", "[x]", "[-]"] });
    expect(suggest("  1. [/|] text")).toEqual({ from: 5, labels: ["[ ]", "[/]", "[x]", "[-]"] });
    expect(suggest("> * [|")).toEqual({ from: 4, labels: ["[ ]", "[/]", "[x]", "[-]"] });
  });

  test("not elsewhere: text, links, attributes", () => {
    expect(suggest("text [|")).toBeNull();
    expect(suggest("- [[|")).toBeNull();
    expect(suggest("- [d|")).toBeNull();
    expect(suggest("- text [|")).toBeNull();
  });
});

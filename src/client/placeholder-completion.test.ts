import { describe, expect, test } from "bun:test";
import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { placeholderCompletion } from "./placeholder-completion";

function suggest(text: string, folder?: boolean): { from: number; labels: string[] } | null {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", "") });
  const result = placeholderCompletion(new CompletionContext(state, pos, false), folder);
  return result && { from: result.from, labels: result.options.map((o) => o.label) };
}

/** The text once the suggestion `label` is taken, `|` where the cursor is. */
function applied(text: string, label: string): string {
  const pos = text.indexOf("|");
  let state = EditorState.create({ doc: text.replace("|", "") });
  const result = placeholderCompletion(new CompletionContext(state, pos, false))!;
  const option = result.options.find((o) => o.label === label)!;
  const view = { dispatch: (spec: TransactionSpec) => (state = state.update(spec).state) } as unknown as EditorView;
  (option.apply as (view: EditorView, c: Completion, from: number, to: number) => void)(view, option, result.from, pos);
  const at = state.selection.main.head;
  return `${state.sliceDoc(0, at)}|${state.sliceDoc(at)}`;
}

describe("placeholder suggestions", () => {
  const all = ["title", "date", "date+7", "date-1", "weekday", "time", "|"];

  test("after {{, from the word typed after it", () => {
    expect(suggest("## {{|")).toEqual({ from: 5, labels: all });
    expect(suggest("## {{ ti|")).toEqual({ from: 6, labels: all });
    expect(suggest("Due {{date+|}}")?.from).toBe(6);
  });

  test("folder: only at the start of a line; dates and times inside it, closing its own braces", () => {
    expect(suggest("{{|")).toEqual({ from: 2, labels: [...all, "folder: "] });
    expect(suggest("{{|", false)).toEqual({ from: 2, labels: all }); // Journal's.
    const inside = all.filter((name) => name !== "title" && name !== "|");
    expect(suggest("{{folder: Log/{{|}}")).toEqual({ from: 16, labels: inside });
    expect(applied("{{fol|", "folder: ")).toBe("{{folder: |}}");
    expect(applied("{{fol|}}", "folder: ")).toBe("{{folder: |}}");
    expect(applied("{{folder: Log/{{da|}}", "date")).toBe("{{folder: Log/{{date}}|}}");
    expect(applied("{{folder: Log/{{da|}}}}", "date")).toBe("{{folder: Log/{{date}}|}}");
    expect(applied("## {{ti|", "title")).toBe("## {{title}}|");
  });

  test("the cursor's place, also once its bar is typed", () => {
    expect(applied("* {{|", "|")).toBe("* {{|}}|");
    const state = EditorState.create({ doc: "* {{|}}" });
    expect(placeholderCompletion(new CompletionContext(state, 5, false))?.from).toBe(4);
  });

  test("not without the braces", () => {
    expect(suggest("## {|")).toBeNull();
    expect(suggest("## title|")).toBeNull();
    expect(suggest("{{title}} |")).toBeNull();
  });
});

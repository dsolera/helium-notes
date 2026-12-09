import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { placeholderCompletion } from "./placeholder-completion";

function suggest(text: string): { from: number; labels: string[] } | null {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", "") });
  const result = placeholderCompletion(new CompletionContext(state, pos, false));
  return result && { from: result.from, labels: result.options.map((o) => o.label) };
}

describe("placeholder suggestions", () => {
  const all = ["title", "date", "date+7", "date-1", "weekday", "time"];

  test("after {{, from the word typed after it", () => {
    expect(suggest("## {{|")).toEqual({ from: 5, labels: all });
    expect(suggest("## {{ ti|")).toEqual({ from: 6, labels: all });
    expect(suggest("Due {{date+|}}")?.from).toBe(6);
  });

  test("not without the braces", () => {
    expect(suggest("## {|")).toBeNull();
    expect(suggest("## title|")).toBeNull();
    expect(suggest("{{title}} |")).toBeNull();
  });
});

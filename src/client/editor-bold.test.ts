import { expect, test } from "bun:test";
import { ensureSyntaxTree } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { starBold } from "./editor-bold";

function bolds(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, doc.length, 5000);
  return starBold(state).map(([a, b]) => doc.slice(a, b));
}

test("only bold written with ** is marked", () => {
  expect(bolds("**stars** and __lines__, *italic*, ***both*** and `**code**`")).toEqual(["**stars**", "**both**"]);
  expect(bolds("- **in a list**\n\n## **in a heading**")).toEqual(["**in a list**", "**in a heading**"]);
});

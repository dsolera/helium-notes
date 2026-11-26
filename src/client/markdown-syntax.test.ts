import { expect, test } from "bun:test";
import { GFM, parser } from "@lezer/markdown";
import { Highlight } from "./markdown-syntax";

const md = parser.configure([GFM, Highlight]);

/** The text of every Highlight node, as the editor would style it. */
function highlights(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Highlight") found.push(src.slice(node.from, node.to));
    },
  });
  return found;
}

test("the editor parses ==highlight== like view mode", () => {
  expect(highlights("a ==marked== b")).toEqual(["==marked=="]);
  expect(highlights("==**bold** and *italic*==")).toEqual(["==**bold** and *italic*=="]);
  expect(highlights("**==both==**")).toEqual(["==both=="]);
  expect(highlights("one ==a== two ==b==")).toEqual(["==a==", "==b=="]);
});

test("== stays plain in code, with spaces, alone or unclosed", () => {
  expect(highlights("`==code==`")).toEqual([]);
  expect(highlights("```\n==x==\n```")).toEqual([]);
  expect(highlights("a == b == c")).toEqual([]);
  expect(highlights("==open only")).toEqual([]);
  expect(highlights("x = 1")).toEqual([]);
});

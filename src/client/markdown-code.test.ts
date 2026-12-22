import { expect, test } from "bun:test";
import type { Language } from "@codemirror/language";
import { fenceLanguage, noteMarkdown } from "./markdown-code";

/** The nodes named `names` that `language` finds in `src`, with their text. */
function nodes(language: Language, src: string, names: string[]): string[] {
  const found: string[] = [];
  language.parser.parse(src).iterate({
    enter(node) {
      if (names.includes(node.name)) found.push(`${node.name} ${src.slice(node.from, node.to)}`);
    },
  });
  return found;
}

test("a Markdown fence is read as Helium Notes reads notes", () => {
  for (const info of ["markdown", "Markdown"]) expect(fenceLanguage(info)).toBe(noteMarkdown());
  // File extensions name no language (code-languages.ts).
  expect(fenceLanguage("md")).toBeNull();
  expect(nodes(noteMarkdown(), "See [[Garden plan|the plan]], ![[a.png]] #tag [due: 2027-01-01]", ["Link", "Image", "Hashtag", "Attribute"])).toEqual([
    "Link [[Garden plan|the plan]]",
    "Image ![[a.png]]",
    "Hashtag #tag",
    "Attribute [due: 2027-01-01]",
  ]);
  // No frontmatter in a code block: its first line is not the top of a note.
  expect(nodes(noteMarkdown(), "---\na: b\n---\n", ["Frontmatter"])).toEqual([]);
});

test("other fences keep their own language", () => {
  expect((fenceLanguage("js") as { name: string } | null)?.name).toBe("JavaScript");
  expect(fenceLanguage("no such language")).toBeNull();
});

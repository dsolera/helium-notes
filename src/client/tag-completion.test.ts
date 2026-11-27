import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { Attribute, Hashtag, Highlight } from "./markdown-syntax";
import { tagBeforeCursor, tagOptions } from "./tag-completion";

/** Where a tag is being typed, with `|` as the cursor: the text from its `#` to the cursor, or null. */
function at(doc: string): string | null {
  const pos = doc.indexOf("|");
  doc = doc.replace("|", "");
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: [Highlight, Hashtag, Attribute] }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const found = tagBeforeCursor(state, pos);
  return found ? doc.slice(found.from, pos) : null;
}

describe("where tags are suggested", () => {
  test("after # where a tag can start", () => {
    expect(at("Plant #|")).toBe("#");
    expect(at("Plant #gar|")).toBe("#gar");
    expect(at("Plant #garden/v|")).toBe("#garden/v");
    expect(at("- [ ] Buy seeds #|")).toBe("#");
    expect(at("(#gar|")).toBe("#gar");
    expect(at("#gar|")).toBe("#gar");
  });

  test("not where # is glued to a word, a heading starting, or more text after the tag", () => {
    expect(at("c#|")).toBe(null);
    expect(at("&#|")).toBe(null);
    expect(at("##|")).toBe(null);
    expect(at("#|")).toBe(null); // May become a heading.
    expect(at("  #|")).toBe(null);
    expect(at("# Title|")).toBe(null);
    expect(at("#garden more|")).toBe(null);
  });

  test("not in code, addresses or link text", () => {
    expect(at("Use `#gar|` here")).toBe(null);
    expect(at("```\n#gar|\n```")).toBe(null);
    expect(at("    #gar|")).toBe(null);
    expect(at("[see #gar|](x.md)")).toBe(null);
    expect(at("<https://example.com/#gar|>")).toBe(null);
  });
});

test("options: each tag with its number of notes, more notes boosted", () => {
  const [garden, work] = tagOptions([
    { tag: "garden", notes: 12 },
    { tag: "work", notes: 1 },
  ]);
  expect(garden).toMatchObject({ label: "#garden", detail: "12 notes" });
  expect(work).toMatchObject({ label: "#work", detail: "1 note" });
  expect(garden!.boost!).toBeGreaterThan(work!.boost!);
});

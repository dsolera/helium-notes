/** Suggestions in a link to a search, `[[?…]]` (Requirements: 61). */
import { expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { headingBeforeCursor, linkBeforeCursor } from "./link-completion";
import { Hashtag, Wikilink } from "./markdown-syntax";
import { searchLinkBeforeCursor, searchLinkCompletion } from "./search-link-completion";
import { tagCompletion } from "./tag-completion";

const extensions = markdown({ base: markdownLanguage, extensions: [Hashtag, Wikilink] });

/** A state from `doc`, with `‸` as the cursor. */
function stateAt(doc: string): { state: EditorState; pos: number } {
  const pos = doc.indexOf("‸");
  const state = EditorState.create({ doc: doc.replace("‸", ""), extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return { state, pos };
}

const DATA = { tags: [{ tag: "garden", notes: 3 }], folders: [], attributes: [], notes: ["Garden plan"] };

/** What is offered at the cursor, and the text each replaces. */
async function offered(doc: string): Promise<{ labels: string[]; replaces: string } | null> {
  const { state, pos } = stateAt(doc);
  const result = await searchLinkCompletion(async () => DATA)(new CompletionContext(state, pos, false));
  return result && { labels: result.options.map((o) => o.label), replaces: state.sliceDoc(result.from, result.to) };
}

test("the search box's terms, tags and values, in open and closed links", async () => {
  expect(await offered("See [[?is:op‸")).toEqual({ labels: ["is:open"], replaces: "is:op" });
  expect(await offered("See [[?is:open #ga‸]] later")).toEqual({ labels: ["#garden"], replaces: "#ga" });
  expect(await offered("[[?links-to:Gar‸|text]]")).toEqual({ labels: ["links-to:Garden plan"], replaces: "links-to:Gar" });
  expect((await offered("```list\n* [[?is:op‸\n```"))?.labels).toEqual(["is:open"]);
});

test("not elsewhere: another link, its text, code, escaped", () => {
  for (const doc of ["[[is:op‸", "[[?a|is:op‸", "[[?a]] is:op‸", "`[[?is:op‸`", "\\[[?is:op‸", "```\n[[?is:op‸\n```"]) {
    const { state, pos } = stateAt(doc);
    expect({ doc, found: searchLinkBeforeCursor(state, pos) }).toEqual({ doc, found: null });
  }
});

test("the notes, headings and the note's own tags are not suggested there", async () => {
  for (const doc of ["[[?‸", "[[?#ga‸", "[[?is:open #ga‸"]) {
    const { state, pos } = stateAt(doc);
    expect(linkBeforeCursor(state, pos)).toBeNull();
    expect(headingBeforeCursor(state, pos)).toBeNull();
    expect(await tagCompletion(async () => DATA.tags)(new CompletionContext(state, pos, false))).toBeNull();
  }
});

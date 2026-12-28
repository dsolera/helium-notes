/** What the Link dialog lists and writes (Requirements: 64). */
import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { createRenderer } from "./markdown";
import { embeddable, foundRows, linkChange, linkedRow, linkPlace, otherRows, readLink, rowTarget, writeLink, type LinkDraft } from "./link-insert";
import { Embed, Wikilink } from "./markdown-syntax";
import { widgetInsertion } from "./widget-completion";

const extensions = markdown({ base: markdownLanguage, extensions: [Wikilink, Embed] });
const PATH = "Projects/Garden plan";
const TARGETS = {
  notes: ["Welcome", "Projects/Ideas", "Work/Ideas", PATH, "Projects/Garden tools", "Home/Old garden", "Journal/2026-11-24", "Odd [one]", "Odd #2"],
  files: ["Attachments/garden-map.png", "Attachments/Seed list.txt"],
  journal: "Journal",
  modified: new Map([["Work/Ideas", 3], ["Journal/2026-11-24", 9], ["Welcome", 5]]),
};

/** A state from `doc`: `‸` is the cursor, or `^…^` the selection. */
function stateOf(doc: string): EditorState {
  const marks = [...doc.matchAll(/[‸^]/g)].map((m, i) => m.index - i);
  const state = EditorState.create({ doc: doc.replace(/[‸^]/g, ""), selection: { anchor: marks[0]!, head: marks[1] ?? marks[0]! }, extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** The note once `text` is written, `‸` where the cursor ends. */
function written(doc: string, text: string, block = false): string {
  const state = stateOf(doc);
  const next = state.update(linkChange(state, linkPlace(state), text, block)).state;
  const at = next.selection.main.head;
  return next.sliceDoc(0, at) + "‸" + next.sliceDoc(at);
}

const link = (more: Partial<LinkDraft>): LinkDraft => ({ as: "link", target: "", section: "", text: "", ...more });

describe("where the dialog writes", () => {
  test("the link the cursor is in, or selected whole, in its parts", () => {
    expect(linkPlace(stateOf("See [[Work/Id‸eas#Next|mine]] now"))).toMatchObject({ from: 4, to: 28, link: link({ target: "Work/Ideas", section: "Next", text: "mine" }) });
    expect(linkPlace(stateOf("^![[map.png|300]]^")).link).toEqual(link({ as: "embed", target: "map.png", text: "300" }));
    expect(linkPlace(stateOf("[[?is:open #gar‸den|To do]]")).link).toEqual(link({ target: "?is:open #garden", text: "To do" }));
    expect(linkPlace(stateOf("See [[‸]]"))).toMatchObject({ from: 4, to: 8, link: null });
  });

  test("beside a link, escaped or in code: a new one", () => {
    for (const doc of ["[[Ideas]]‸", "‸[[Ideas]]", "\\[[Ide‸as]]", "`[[Ide‸as]]`"]) expect({ doc, link: linkPlace(stateOf(doc)).link }).toEqual({ doc, link: null });
  });

  test("the words selected; a selection over several lines is left alone", () => {
    expect(linkPlace(stateOf("See ^my plan^ now"))).toMatchObject({ from: 4, to: 11, selected: "my plan" });
    const state = stateOf("^a\nb^");
    expect(linkPlace(state)).toMatchObject({ from: 3, to: 3, selected: "" });
  });

  test("no notes embedded in a table or a block, no images in a list block", () => {
    expect(linkPlace(stateOf("| a |\n| - |\n| ‸ |"))).toMatchObject({ table: true, blocks: false, images: true });
    expect(linkPlace(stateOf("```list\n* [ ] ‸x\n```"))).toMatchObject({ blocks: false, images: false });
    expect(linkPlace(stateOf("* item ‸"))).toMatchObject({ table: false, blocks: true, images: true });
  });
});

describe("the text written", () => {
  test("link, embed, section, text; the name alone is not repeated", () => {
    expect(writeLink(link({ target: "Ideas", section: "Next", text: "mine" }))).toBe("[[Ideas#Next|mine]]");
    expect(writeLink(link({ as: "embed", target: "map.png", text: "300" }))).toBe("![[map.png|300]]");
    expect(writeLink(link({ target: "Ideas", text: "Ideas" }))).toBe("[[Ideas]]");
    expect(writeLink(link({ target: "?is:open", text: "a [b] | c" }))).toBe("[[?is:open|a b  c]]");
    expect(writeLink(link({ target: "", section: "Beds" }))).toBe("[[#Beds]]");
  });

  test("in a table, read and written with its bar escaped", () => {
    const parts = readLink("Ideas\\|mine", "link");
    expect(parts).toEqual(link({ target: "Ideas", text: "mine" }));
    expect(writeLink(parts, true)).toBe("[[Ideas\\|mine]]");
  });

  test("in the line, not glued to a word", () => {
    expect(written("See‸", "[[A]]")).toBe("See [[A]]‸");
    expect(written("dell'‸", "[[A]]")).toBe("dell'[[A]]‸");
    expect(written("See ^this^ now", "[[A|this]]")).toBe("See [[A|this]]‸ now");
    expect(written("See [[B‸B]] now", "[[A]]")).toBe("See [[A]]‸ now");
  });

  test("a note embedded: alone on its line, else under it, the text left whole", () => {
    expect(written("a\n\n‸\nb", "![[A]]", true)).toBe("a\n\n![[A]]‸\nb");
    expect(written("[[A‸A]]", "![[A]]", true)).toBe("![[A]]‸");
    expect(written("See [[A‸A]] now\nb", "![[A]]", true)).toBe("See [[AA]] now\n![[A]]‸\nb");
    expect(written("* ‸", "![[A]]", true)).toBe("* ![[A]]‸");
    expect(written("* [ ] te‸xt\n* b", "![[A]]", true)).toBe("* [ ] text\n  ![[A]]‸\n* b");
    expect(written("> te‸xt", "![[A]]", true)).toBe("> text\n> ![[A]]‸");
    expect(written("| a |\n| - |\n| b |\n‸", "![[A]]", true)).toBe("| a |\n| - |\n| b |\n\n![[A]]‸");
  });

  test("and view mode shows it in place there", () => {
    const render = createRenderer();
    const env = { path: PATH, notes: TARGETS.notes, files: [], embeddedIn: [PATH] };
    for (const doc of ["a\n\n‸\nb", "See t‸his\nb", "* ‸", "* [ ] te‸xt\n* b", "1. te‸xt", "> te‸xt", "# Ti‸tle", "| a |\n| - |\n| b |\n‸"]) {
      expect({ doc, shown: render(written(doc, "![[Welcome]]", true).replace("‸", ""), env).includes('class="note-embed"') }).toEqual({ doc, shown: true });
    }
  });
});

describe("the rows", () => {
  const found = (typed: string, show: "all" | "notes" | "files" = "all") => foundRows(TARGETS, PATH, typed, show).map((r) => r.path);

  test("nothing typed: the notes changed last, not this one, journal entries last", () => {
    expect(found("", "notes")).toEqual(["Welcome", "Work/Ideas", "Projects/Garden tools", "Projects/Ideas", "Home/Old garden", "Journal/2026-11-24"]);
  });

  test("the best matches first, by name then folder, notes before files; not those a link cannot name", () => {
    expect(found("garden")).toEqual([PATH, "Projects/Garden tools", "Attachments/garden-map.png", "Home/Old garden"]);
    expect(found("work ide")).toEqual(["Work/Ideas"]);
    expect(found("2026-11-24")).toEqual(["Journal/2026-11-24"]);
    expect(found("odd")).toEqual([]);
    expect(found("garden", "files")).toEqual(["Attachments/garden-map.png"]);
  });

  test("a search, and a note not there yet, when its name is allowed", () => {
    const others = (typed: string, show: "all" | "notes" | "files" = "all") => otherRows(TARGETS, PATH, typed, show).map((r) => `${r.kind} ${r.path}`);
    expect(others("Compost")).toEqual(["search Compost", "missing Compost"]);
    expect(others("is:open")).toEqual(["search is:open"]);
    expect(others("welcome")).toEqual(["search welcome"]);
    expect(others("Compost", "files")).toEqual([]);
    expect(others("a|b")).toEqual([]);
    expect(others(" ")).toEqual([]);
  });

  test("the row a link points to, and the target written back", () => {
    const row = (inner: string, as: "link" | "embed" = "link") => linkedRow(readLink(inner, as), TARGETS, PATH);
    expect(row("Work/Ideas#Next")).toEqual({ kind: "note", path: "Work/Ideas" });
    expect(row("#Beds")).toEqual({ kind: "note", path: PATH });
    expect(row("garden-map.png", "embed")).toEqual({ kind: "file", path: "Attachments/garden-map.png" });
    expect(row("Compost")).toEqual({ kind: "missing", path: "Compost" });
    expect(row("?is:open")).toEqual({ kind: "search", path: "is:open" });
    expect(rowTarget({ kind: "note", path: "Work/Ideas" }, "link", TARGETS, PATH)).toBe("Work/Ideas");
    expect(rowTarget({ kind: "note", path: "Projects/Ideas" }, "embed", TARGETS, PATH)).toBe("Ideas");
    expect(rowTarget({ kind: "note", path: PATH }, "link", TARGETS, PATH, "Beds")).toBe("");
    expect(rowTarget({ kind: "file", path: "Attachments/garden-map.png" }, "embed", TARGETS, PATH)).toBe("garden-map.png");
  });

  test("what can be shown in place", () => {
    expect(embeddable({ kind: "file", path: "a.png" }, PATH)).toBe("image");
    expect(embeddable({ kind: "file", path: "a.txt" }, PATH)).toBeNull();
    expect(embeddable({ kind: "note", path: "Welcome" }, PATH)).toBe("note");
    expect(embeddable({ kind: "note", path: PATH }, PATH)).toBeNull();
  });
});

test("a search handed to the Widget dialog: in place of its link, or under the sentence", () => {
  const insert = (doc: string, title = "") => {
    const state = stateOf(doc);
    const { from, to } = linkPlace(state);
    const at = widgetInsertion(state, { query: "is:open", title, from, to });
    return state.update({ changes: { from: at.from, to: at.to, insert: at.insert } }).state.sliceDoc();
  };
  expect(insert("a\n[[?is:o‸pen]]\nb", "To do")).toBe('a\n```query title="To do"\nis:open\n```\nb');
  expect(insert("See [[?is:o‸pen]] now")).toBe("See [[?is:open]] now\n```query\nis:open\n```");
});

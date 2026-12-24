import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { headingBeforeCursor, headingChoice, headingOptions, linkBeforeCursor, linkChoice, linkCompletion, linkOptions } from "./link-completion";
import { Attribute, Embed, Hashtag, Highlight } from "./markdown-syntax";

const extensions = markdown({ base: markdownLanguage, extensions: [Highlight, Hashtag, Attribute, Embed] });

/** A state from `doc`, with `‸` as the cursor. */
function stateAt(doc: string): { state: EditorState; pos: number } {
  const pos = doc.indexOf("‸");
  const state = EditorState.create({ doc: doc.replace("‸", ""), extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return { state, pos };
}

/** What is typed of a link target at the cursor (`‸`), or null when no link is being typed. */
function at(doc: string): string | null {
  const { state, pos } = stateAt(doc);
  return linkBeforeCursor(state, pos)?.typed ?? null;
}

const TARGETS = {
  notes: ["Welcome", "projects/Ideas", "work/Ideas", "projects/Garden plan", "Journal/2026-11-24"],
  files: ["attachments/hills-at-sunset.png", "projects/attachments/seedlings.png", "projects/attachments/seed-list.txt"],
};

describe("where links are suggested", () => {
  test("right after [[ or ![[, and while typing the target", () => {
    expect(at("See [[‸")).toBe("");
    expect(at("See [[Gar‸")).toBe("Gar");
    expect(at("See [[projects/Gar‸")).toBe("projects/Gar");
    expect(at("![[seed‸")).toBe("seed");
    expect(at("- [ ] Read [[Wel‸")).toBe("Wel");
  });

  test("inside brackets already closed, before | or #", () => {
    expect(at("See [[‸]]")).toBe("");
    expect(at("See [[Gar‸]] later")).toBe("Gar");
    const { state, pos } = stateAt("See [[Gar‸den plan|the plan]]");
    expect(linkBeforeCursor(state, pos)).toMatchObject({ typed: "Gar", closed: true, to: pos + "den plan".length });
  });

  test("not after | or #, after a closed link, escaped, or in code", () => {
    expect(at("[[Garden plan|the pl‸")).toBe(null);
    expect(at("[[Garden plan#Be‸")).toBe(null);
    expect(at("[[Welcome]] and ‸")).toBe(null);
    expect(at("\\[[Wel‸")).toBe(null);
    expect(at("`[[Wel‸`")).toBe(null);
    expect(at("```\n[[Wel‸\n```")).toBe(null);
    // But in a list block, whose items hold links, not embeds.
    expect(at("```list\n* [ ] See [[Wel‸\n```")).toBe("Wel");
    expect(at("```list\n* [ ] ![[Wel‸\n```")).toBe(null);
    expect(at("```listing\n[[Wel‸\n```")).toBe(null);
    expect(at("    [[Wel‸")).toBe(null);
  });
});

describe("options", () => {
  test("notes and files by their shortest link, not the note itself, folder as the detail", () => {
    const options = linkOptions(TARGETS, "projects/Garden plan", false);
    const labels = options.map((o) => o.label);
    expect(labels).toContain("Welcome");
    // From projects/, Ideas reaches projects/Ideas; the other needs its folder.
    expect(labels).toContain("Ideas");
    expect(labels).toContain("work/Ideas");
    expect(labels).toContain("2026-11-24");
    expect(labels).toContain("seedlings.png");
    expect(labels).not.toContain("Garden plan");
    expect(options.find((o) => o.label === "seedlings.png")).toMatchObject({ type: "file", detail: "projects/attachments" });
    expect(options.find((o) => o.label === "Welcome")).toMatchObject({ type: "note", detail: undefined });
  });

  test("journal entries rank after the other notes and the files, other notes in the journal folder do not", () => {
    const boost = (journal: string | null, label: string) =>
      linkOptions({ ...TARGETS, notes: [...TARGETS.notes, "Journal/Ideas for the year"], journal }, "Welcome", false).find((o) => o.label === label)!.boost;
    expect(boost("Journal", "2026-11-24")).toBe(-1);
    expect(boost("Journal", "Ideas for the year")).toBe(1);
    expect(boost("Journal", "work/Ideas")).toBe(1);
    // Journal off, or another folder: an ordinary note.
    expect(boost(null, "2026-11-24")).toBe(1);
    expect(boost("Diary", "2026-11-24")).toBe(1);
  });

  test("an embed offers files first, then notes, with a folder where a file has the name", () => {
    const options = linkOptions({ ...TARGETS, files: [...TARGETS.files, "x/Garden plan"] }, "Welcome", true);
    expect(options.filter((o) => o.type === "file").every((o) => (o.boost ?? 0) === 0)).toBe(true);
    expect(options.filter((o) => o.type === "note").every((o) => o.boost! < 0)).toBe(true);
    expect(options.filter((o) => o.type === "note").map((o) => o.label)).toContain("projects/Garden plan");
  });
});

/** Chooses `label` at the cursor (`‸`) after typing there: the text after, the cursor as `^`. */
function choose(doc: string, label: string): string {
  const { state, pos } = stateAt(doc);
  const from = linkBeforeCursor(state, pos)!.from;
  const next = state.update(linkChoice(state, label, from, pos)).state;
  const text = next.sliceDoc();
  const head = next.selection.main.head;
  return text.slice(0, head) + "^" + text.slice(head);
}

describe("choosing a suggestion", () => {
  test("closes an open link, the cursor after it", () => {
    expect(choose("See [[Gar‸", "Garden plan")).toBe("See [[Garden plan]]^");
    expect(choose("![[seed‸", "seedlings.png")).toBe("![[seedlings.png]]^");
  });

  test("replaces the whole target inside a closed link, keeping its text", () => {
    expect(choose("See [[‸]] later", "Welcome")).toBe("See [[Welcome]]^ later");
    expect(choose("See [[Gar‸den]]", "Garden plan")).toBe("See [[Garden plan]]^");
    expect(choose("See [[Gar‸den|the plan]]", "Garden plan")).toBe("See [[Garden plan^|the plan]]");
  });
});

test("the source offers the targets after [[, none elsewhere", async () => {
  const source = linkCompletion("Welcome", async () => TARGETS);
  const ask = (doc: string) => {
    const { state, pos } = stateAt(doc);
    return source(new CompletionContext(state, pos, false));
  };
  const result = await ask("See [[‸");
  expect(result!.options.map((o) => o.label)).toContain("Garden plan");
  expect(await ask("See ‸")).toBe(null);
});

describe("headings after #", () => {
  const heading = (doc: string) => {
    const { state, pos } = stateAt(doc);
    return headingBeforeCursor(state, pos);
  };

  test("after [[# and [[Note#, open or closed, in embeds too; not escaped or in code", () => {
    expect(heading("See [[#‸")).toMatchObject({ target: "", typed: "", closed: false });
    expect(heading("See [[#Rai‸")).toMatchObject({ target: "", typed: "Rai" });
    expect(heading("See [[Garden plan#Be‸ds]] now")).toMatchObject({ target: "Garden plan", typed: "Be", closed: true });
    expect(heading("[[Garden plan#Beds‸|the beds]]")).toMatchObject({ closed: true });
    expect(heading("![[Garden plan#Be‸")).toMatchObject({ target: "Garden plan", typed: "Be" });
    expect(heading("```list\n* ![[Garden plan#‸\n```")).toBe(null);
    expect(heading("\\[[#‸")).toBe(null);
    expect(heading("`[[#‸`")).toBe(null);
    expect(heading("[[Garden plan|text#‸")).toBe(null);
  });

  test("each text once, in the note's order, without the title or text a link cannot hold", () => {
    const options = headingOptions([
      { level: 2, text: "Garden plan", line: 0, top: true },
      { level: 3, text: "Raised beds", line: 2, top: false },
      { level: 3, text: "Compost", line: 5, top: false },
      { level: 4, text: "raised beds", line: 7, top: false },
      { level: 3, text: "A | B", line: 9, top: false },
    ]);
    expect(options.map((o) => [o.label, o.detail])).toEqual([
      ["Raised beds", "###"],
      ["Compost", "###"],
    ]);
    expect(options[0]!.boost!).toBeGreaterThan(options[1]!.boost!);
  });

  test("choosing one writes its text and closes the link", () => {
    const apply = (doc: string, label: string) => {
      const { state, pos } = stateAt(doc);
      const found = headingBeforeCursor(state, pos)!;
      const next = state.update(headingChoice(state, label, found.from, pos)).state;
      const text = next.doc.toString();
      const at = next.selection.main.head;
      return text.slice(0, at) + "^" + text.slice(at);
    };
    expect(apply("See [[#Ra‸", "Raised beds")).toBe("See [[#Raised beds]]^");
    expect(apply("See [[Garden plan#Ra‸ds]] now", "Raised beds")).toBe("See [[Garden plan#Raised beds]]^ now");
  });

  test("the source offers this note's headings, and another's from the loader", async () => {
    const asked: string[] = [];
    const source = linkCompletion("Welcome", async () => TARGETS, async (path) => {
      asked.push(path);
      return [{ level: 2, text: "Next steps", line: 3, top: false }];
    });
    const ask = async (doc: string) => {
      const { state, pos } = stateAt(doc);
      return (await source(new CompletionContext(state, pos, false)))?.options.map((o) => o.label) ?? null;
    };
    expect(await ask("## Welcome\n\n### Getting started\n\nSee [[#‸")).toEqual(["Getting started"]);
    expect(await ask("See [[Garden plan#‸")).toEqual(["Next steps"]);
    expect(asked).toEqual(["projects/Garden plan"]);
    expect(await ask("See [[Nowhere#‸")).toBe(null);
  });
});

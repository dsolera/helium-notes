import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { continueList, nestList, cycleHeading, insertCodeBlock, insertDue, insertLink, insertTag, insertWikilink, today, toggleList, toggleQuote, toggleTask, toggleWrap } from "./editor-commands";

/** Applies a command to `doc`, where `|` marks the cursor and `^…^` a selection. */
function run(doc: string, command: (s: EditorState) => TransactionSpec | null, extensions: Extension = []): string {
  let selection: EditorSelection;
  const sel = doc.indexOf("^");
  if (sel >= 0) {
    const end = doc.indexOf("^", sel + 1) - 1;
    doc = doc.replaceAll("^", "");
    selection = EditorSelection.create([EditorSelection.range(sel, end)]);
  } else {
    const at = doc.indexOf("|");
    doc = doc.replace("|", "");
    selection = EditorSelection.create([EditorSelection.cursor(at)]);
  }
  const state = EditorState.create({ doc, selection, extensions: [EditorState.allowMultipleSelections.of(true), extensions] });
  const next = state.update(command(state) ?? {}).state;
  const out = next.doc.toString();
  const r = next.selection.main;
  if (r.empty) return out.slice(0, r.head) + "|" + out.slice(r.head);
  return out.slice(0, r.from) + "^" + out.slice(r.from, r.to) + "^" + out.slice(r.to);
}

describe("task", () => {
  test("plain text, list items and empty lines become tasks: new items with *, items keeping their marker", () => {
    expect(run("Buy milk|", toggleTask)).toBe("* [ ] Buy milk|");
    expect(run("- Buy milk|", toggleTask)).toBe("- [ ] Buy milk|");
    expect(run("1. Buy milk|", toggleTask)).toBe("1. [ ] Buy milk|");
    expect(run("|", toggleTask)).toBe("* [ ] |");
    expect(run("  nested|", toggleTask)).toBe("  * [ ] nested|");
    expect(run("> quoted|", toggleTask)).toBe("> * [ ] quoted|");
  });

  test("a task becomes a plain list item again, checked or not", () => {
    expect(run("- [ ] Buy milk|", toggleTask)).toBe("- Buy milk|");
    expect(run("* [x] Done|", toggleTask)).toBe("* Done|");
    expect(run("- [/] Half|", toggleTask)).toBe("- Half|");
    expect(run("- [-] Gone|", toggleTask)).toBe("- Gone|");
  });

  test("every selected line, only once", () => {
    expect(run("^a\nb^\nc", toggleTask)).toBe("* [ ] ^a\n* [ ] b^\nc");
  });
});

describe("wikilink, tag and due date", () => {
  test("wikilink: empty puts the cursor inside, a selection is wrapped", () => {
    expect(run("See |", insertWikilink)).toBe("See [[|]]");
    expect(run("See ^Garden plan^ now", insertWikilink)).toBe("See [[Garden plan]]| now");
  });

  test("tag: adds a space when stuck to a word", () => {
    expect(run("idea|", insertTag)).toBe("idea #|");
    expect(run("idea |", insertTag)).toBe("idea #|");
    expect(run("|", insertTag)).toBe("#|");
  });

  test("due: today's date, selected so typing replaces it", () => {
    expect(run("- [ ] Call|", (s) => insertDue(s, "2026-11-26"))).toBe("- [ ] Call [due: ^2026-11-26^]");
    expect(run("|", (s) => insertDue(s, "2026-11-26"))).toBe("[due: ^2026-11-26^]");
  });

  test("today is the local date", () => {
    expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("bold, italic and code", () => {
  const bold = (s: EditorState) => toggleWrap(s, "**");
  const italic = (s: EditorState) => toggleWrap(s, "*");
  const code = (s: EditorState) => toggleWrap(s, "`");

  test("wrap the selection, keeping it selected", () => {
    expect(run("a ^word^ b", bold)).toBe("a **^word^** b");
    expect(run("a ^word^ b", italic)).toBe("a *^word^* b");
    expect(run("a ^x = 1^ b", code)).toBe("a `^x = 1^` b");
  });

  test("unwrap a selection that is already wrapped", () => {
    expect(run("a **^word^** b", bold)).toBe("a ^word^ b");
    expect(run("a *^word^* b", italic)).toBe("a ^word^ b");
    expect(run("a `^x^` b", code)).toBe("a ^x^ b");
  });

  test("italic and bold are told apart by the number of stars", () => {
    expect(run("**^word^**", italic)).toBe("***^word^***");
    expect(run("***^word^***", italic)).toBe("**^word^**");
    expect(run("***^word^***", bold)).toBe("*^word^*");
    expect(run("*^word^*", bold)).toBe("***^word^***");
  });

  test("strikethrough uses two tildes, and one tilde alone is not taken for it", () => {
    const strike = (s: EditorState) => toggleWrap(s, "~~");
    expect(run("a ^gone^ b", strike)).toBe("a ~~^gone^~~ b");
    expect(run("a ~~^gone^~~ b", strike)).toBe("a ^gone^ b");
    expect(run("~^x^~", strike)).toBe("~~~^x^~~~");
    expect(run("a |", strike)).toBe("a ~~|~~");
  });

  test("no selection: a pair of markers around the cursor, and out of an empty pair", () => {
    expect(run("a |", bold)).toBe("a **|**");
    expect(run("a **|**", bold)).toBe("a |");
    expect(run("a |", code)).toBe("a `|`");
  });
});

describe("link", () => {
  test("selected text becomes the link's text, the cursor goes to the address", () => {
    expect(run("see ^the docs^ now", insertLink)).toBe("see [the docs](|) now");
  });

  test("a selected address becomes the link's address, the cursor goes to the text", () => {
    expect(run("^https://example.com/a^", insertLink)).toBe("[|](https://example.com/a)");
  });

  test("nothing selected: an empty link, the cursor in the text", () => {
    expect(run("a |", insertLink)).toBe("a [|]()");
  });
});

describe("highlight", () => {
  test("wraps and unwraps the selection in ==", () => {
    expect(run("a ^word^ b", (s) => toggleWrap(s, "=="))).toBe("a ==^word^== b");
    expect(run("a ==^word^== b", (s) => toggleWrap(s, "=="))).toBe("a ^word^ b");
    expect(run("a |", (s) => toggleWrap(s, "=="))).toBe("a ==|==");
  });
});

describe("heading", () => {
  test("steps through # , ## , ### and back to text", () => {
    expect(run("Garden plan|", cycleHeading)).toBe("# Garden plan|");
    expect(run("# Garden plan|", cycleHeading)).toBe("## Garden plan|");
    expect(run("## Garden plan|", cycleHeading)).toBe("### Garden plan|");
    expect(run("### Garden plan|", cycleHeading)).toBe("Garden plan|");
    expect(run("##### Deep|", cycleHeading)).toBe("Deep|");
  });

  test("an empty line, a bare marker, a quote", () => {
    expect(run("|", cycleHeading)).toBe("# |");
    expect(run("#|", cycleHeading)).toBe("## |");
    expect(run("> Quoted|", cycleHeading)).toBe("> # Quoted|");
    expect(run("> # Quoted|", cycleHeading)).toBe("> ## Quoted|");
  });

  test("a tag at the start of the line is not a heading", () => {
    expect(run("#garden ideas|", cycleHeading)).toBe("# #garden ideas|");
  });

  test("the cursor at the start of the line stays before the text", () => {
    expect(run("|Garden plan", cycleHeading)).toBe("# |Garden plan");
    expect(run("## |Garden plan", cycleHeading)).toBe("### |Garden plan");
  });

  test("selected lines all take the first line's next level", () => {
    expect(run("^One\n## Two^", cycleHeading)).toBe("# ^One\n# Two^");
  });
});

describe("quote", () => {
  test("quotes the lines, or unquotes them when all are quoted", () => {
    expect(run("Words|", toggleQuote)).toBe("> Words|");
    expect(run("> Words|", toggleQuote)).toBe("Words|");
    expect(run(">Words|", toggleQuote)).toBe("Words|");
    expect(run("> > Deep|", toggleQuote)).toBe("> Deep|");
    expect(run("^One\n> Two^", toggleQuote)).toBe("> ^One\n> > Two^");
    expect(run("^> One\n> Two^", toggleQuote)).toBe("^One\nTwo^");
  });
});

describe("lists", () => {
  const bullet = (s: EditorState) => toggleList(s, "bullet");
  const number = (s: EditorState) => toggleList(s, "number");

  test("text becomes a bulleted list with *, and back (from any bullet)", () => {
    expect(run("Seeds|", bullet)).toBe("* Seeds|");
    expect(run("- Seeds|", bullet)).toBe("Seeds|");
    expect(run("* Seeds|", bullet)).toBe("Seeds|");
    expect(run("  > Seeds|", bullet)).toBe("  > * Seeds|");
    expect(run("^Seeds\nSoil^", bullet)).toBe("* ^Seeds\n* Soil^");
  });

  test("text becomes a numbered list, and back", () => {
    expect(run("^Seeds\nSoil^", number)).toBe("1. ^Seeds\n2. Soil^");
    expect(run("^1. Seeds\n2) Soil^", number)).toBe("^Seeds\nSoil^");
  });

  test("numbers run on from the item above", () => {
    expect(run("1. Seeds\n2. Soil\nWater|", number)).toBe("1. Seeds\n2. Soil\n3. Water|");
    expect(run("1. Seeds\n  Water|", number)).toBe("1. Seeds\n  1. Water|");
  });

  test("one kind of list becomes the other, tasks keeping their box", () => {
    expect(run("^- Seeds\n- [ ] Soil^", number)).toBe("^1. Seeds\n2. [ ] Soil^");
    expect(run("1. [x] Seeds|", bullet)).toBe("* [x] Seeds|");
  });

  test("a mix of text and items all become items", () => {
    expect(run("^- Seeds\nSoil^", bullet)).toBe("^* Seeds\n* Soil^");
  });

  test("taking the list away takes a task's box too", () => {
    expect(run("- [ ] Seeds|", bullet)).toBe("Seeds|");
  });
});

describe("Enter in a list", () => {
  const enter = (doc: string) => run(doc, continueList, markdown({ base: markdownLanguage }));

  test("at the start of an item's text, the item moved down keeps the space after its marker", () => {
    expect(enter("* Seeds\n* |Soil")).toBe("* Seeds\n* \n* |Soil");
    expect(enter("1. Seeds\n2. |Soil")).toBe("1. Seeds\n2. \n3. |Soil");
    expect(enter("* [ ] Seeds\n* [ ] |Soil")).toBe("* [ ] Seeds\n* [ ] \n* [ ] |Soil");
    expect(enter("> - |Seeds")).toBe("> - \n> - |Seeds");
  });

  test("elsewhere, as Markdown's own Enter", () => {
    expect(enter("* Seeds|")).toBe("* Seeds\n* |");
    expect(enter("* Se|eds")).toBe("* Se\n* |eds");
  });
});

describe("nesting list items", () => {
  const indent = (doc: string) => run(doc, (s) => nestList(s, true));
  const outdent = (doc: string) => run(doc, (s) => nestList(s, false));

  test("an item nests under the text of the item above", () => {
    expect(indent("1. One\n* |Sub")).toBe("1. One\n   * |Sub");
    expect(indent("1. One\n2. |Two")).toBe("1. One\n   1. |Two");
    expect(indent("10. One\n* |Sub")).toBe("10. One\n    * |Sub");
    expect(indent("* One\n* |Sub")).toBe("* One\n  * |Sub");
    expect(indent("1. [ ] One\n* [ ] |Sub")).toBe("1. [ ] One\n   * [ ] |Sub");
    expect(indent("> 1. One\n> * |Sub")).toBe("> 1. One\n>    * |Sub");
  });

  test("past the items nested under the one above, and a level deeper", () => {
    expect(indent("1. One\n   * Sub\n   * |Two")).toBe("1. One\n   * Sub\n     * |Two");
    expect(indent("1. One\n   * Sub\n2. |Two")).toBe("1. One\n   * Sub\n   1. |Two");
  });

  test("outdenting puts an item back at its parent's column", () => {
    expect(outdent("1. One\n   * |Sub")).toBe("1. One\n* |Sub");
    expect(outdent("1. One\n   * Sub\n     * |Deep")).toBe("1. One\n   * Sub\n   * |Deep");
    expect(outdent("1. One\n  * |Sub")).toBe("1. One\n* |Sub");
  });

  test("selected lines move together", () => {
    expect(indent("1. One\n^2. Two\n3. Three^")).toBe("1. One\n^   1. Two\n   2. Three^");
    expect(indent("1. One\n^* Sub\n  more^")).toBe("1. One\n   ^* Sub\n     more^");
  });

  test("numbered lists are numbered again, the nested one from 1, the others from their first number", () => {
    expect(indent("1. One\n2. |Two\n3. Three")).toBe("1. One\n   1. |Two\n2. Three");
    expect(indent("1. One\n   1. Sub\n2. |Two\n3. Three")).toBe("1. One\n   1. Sub\n   2. |Two\n2. Three");
    expect(outdent("1. One\n   1. |Sub\n   2. Sub two\n2. Two")).toBe("1. One\n2. |Sub\n   1. Sub two\n3. Two");
    expect(outdent("5. One\n   1. |Sub\n6. Two")).toBe("5. One\n6. |Sub\n7. Two");
    expect(indent("1) One\n2) |Two\n3) Three")).toBe("1) One\n   1) |Two\n2) Three");
  });

  test("bulleted items and other lists keep their numbers", () => {
    expect(indent("1. One\n* |Sub\n2. Two")).toBe("1. One\n   * |Sub\n2. Two");
    expect(indent("1. One\n2. |Two\n\n1. Other")).toBe("1. One\n   1. |Two\n\n1. Other");
    expect(indent("1. One\n2. |Two\n3) Three")).toBe("1. One\n   1. |Two\n3) Three");
  });

  test("a number that gets wider or narrower moves the lines nested under it", () => {
    const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}. Item`).join("\n");
    expect(outdent(`${nine}\n   1. |Sub\n      * Deep`)).toBe(`${nine}\n10. |Sub\n       * Deep`);
    expect(indent(`${nine}\n10. |Ten\n11. Eleven\n    * Deep`)).toBe(`${nine}\n   1. |Ten\n10. Eleven\n    * Deep`);
  });

  test("CodeMirror's own indent where it does not apply", () => {
    expect(nestList(EditorState.create({ doc: "1. One" }), true)).toBeNull();
    expect(nestList(EditorState.create({ doc: "Text" }), true)).toBeNull();
    expect(nestList(EditorState.create({ doc: "* One" }), false)).toBeNull();
  });
});

describe("code block", () => {
  test("an empty block on an empty line, or after the line", () => {
    expect(run("|", insertCodeBlock)).toBe("```\n|\n```");
    expect(run("Run thi|s", insertCodeBlock)).toBe("Run this\n```\n|\n```");
  });

  test("the selected lines go between fences", () => {
    expect(run("a ^b\nc^ d", insertCodeBlock)).toBe("```\n^a b\nc d^\n```");
  });
});

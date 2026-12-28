import { describe, expect, test } from "bun:test";
import { EditorSelection, EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { deleteCharBackward, insertNewlineAndIndent, undo, history } from "@codemirror/commands";
import { continueList, emptiedFirstItem, moveItem, nestList, renumberAfterDelete, renumberAfterSplit, cycleHeading, insertCodeBlock, insertDue, insertLink, insertRepeat, insertTag, insertWikilink, today, toggleList, toggleQuote, toggleTask, toggleWrap } from "./editor-commands";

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

  test("inserts a repeat rule, selected", () => {
    expect(run("* [ ] Call [due: 2026-11-26]|", insertRepeat)).toBe("* [ ] Call [due: 2026-11-26] [repeat: ^weekly^]");
    expect(run("|", insertRepeat)).toBe("[repeat: ^weekly^]");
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

describe("moving list items", () => {
  const up = (doc: string) => run(doc, (s) => moveItem(s, true));
  const down = (doc: string) => run(doc, (s) => moveItem(s, false));

  test("an item changes places with the one above or below, the cursor on its text", () => {
    expect(up("* Milk\n* Br|ead\n* Eggs")).toBe("* Br|ead\n* Milk\n* Eggs");
    expect(down("* Milk\n* Br|ead\n* Eggs")).toBe("* Milk\n* Eggs\n* Br|ead");
    expect(down("* [x] Mi|lk [due: 2026-12-11] [done: 2026-12-11]\n* [ ] Bread")).toBe("* [ ] Bread\n* [x] Mi|lk [due: 2026-12-11] [done: 2026-12-11]");
    expect(up("> - A\n> - |B")).toBe("> - |B\n> - A");
  });

  test("with its sub-items and the lines under it, past the other's", () => {
    const doc = "* Fruit\n  * Pears\n  continued\n* Ba|kery\n  * Rolls\n\n    More rolls";
    expect(up(doc)).toBe("* Ba|kery\n  * Rolls\n\n    More rolls\n* Fruit\n  * Pears\n  continued");
    expect(down("* Fr|uit\n  * Pears\n* Bakery\n  * Rolls\n\nAfter")).toBe("* Bakery\n  * Rolls\n* Fr|uit\n  * Pears\n\nAfter");
    // A line run on from the last item's text is its own; a heading after it is not.
    expect(down("* A|\n* B\nrun on\n## Next")).toBe("* B\nrun on\n* A|\n## Next");
  });

  test("from a line under an item, or a sub-item, that item moves", () => {
    expect(up("* A\n* B\n  more |text")).toBe("* B\n  more |text\n* A");
    expect(up("* A\n  * x\n  * |y")).toBe("* A\n  * |y\n  * x");
  });

  test("at the first or last item, or across a blank line, nothing moves", () => {
    expect(up("* |A\n* B")).toBe("* |A\n* B");
    expect(down("* A\n* |B")).toBe("* A\n* |B");
    expect(down("* |A\n\n* B")).toBe("* |A\n\n* B");
    expect(up("* A\n  * |x")).toBe("* A\n  * |x");
    expect(moveItem(EditorState.create({ doc: "* |A\n* B".replace("|", "") }), true)).toEqual({});
  });

  test("selected items move together", () => {
    expect(up("* A\n* ^B\n* C^\n* D")).toBe("* ^B\n* C^\n* A\n* D");
    expect(down("* ^A\n  * sub\n* B^\n* C")).toBe("* C\n* ^A\n  * sub\n* B^");
  });

  test("numbered lists are numbered again, nested lines kept under their item", () => {
    expect(up("1. One\n2. Tw|o\n3. Three")).toBe("1. Tw|o\n2. One\n3. Three");
    expect(down("3. Th|ree\n4. Four")).toBe("3. Four\n4. Th|ree");
    const ten = Array.from({ length: 9 }, (_, i) => `${i + 1}. Item ${i + 1}`).join("\n");
    expect(down(`${ten.replace("9. Item 9", "9. Ni|ne\n   * sub")}\n10. Ten`)).toBe(`${ten.replace("9. Item 9", "9. Ten")}\n10. Ni|ne\n    * sub`);
    // Not numbered in sequence: left as written.
    expect(down("1. |A\n1. B")).toBe("1. B\n1. |A");
  });

  test("outside a list, for CodeMirror's line move", () => {
    expect(moveItem(EditorState.create({ doc: "Text\nMore" }), true)).toBeNull();
    expect(moveItem(EditorState.create({ doc: "* A\n\nText", selection: { anchor: 6 } }), false)).toBeNull();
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

describe("numbers after deleting list items", () => {
  /** Deletes the text between `^` marks (as a selection deleted would) and gives the text after. */
  const del = (doc: string, event = "delete.selection") => {
    const from = doc.indexOf("^");
    const to = doc.indexOf("^", from + 1) - 1;
    const state = EditorState.create({ doc: doc.replaceAll("^", "") });
    const tr = state.update({ changes: { from, to }, userEvent: event });
    const extra = renumberAfterDelete(tr);
    return (extra ? tr.state.update(extra).state : tr.state).doc.toString();
  };

  test("removing an item that is not the last numbers the rest again", () => {
    expect(del("1. One\n^2. Two\n^3. Three\n4. Four")).toBe("1. One\n2. Three\n3. Four");
    expect(del("1. One\n2. Two\n^3. Three\n^4. Four")).toBe("1. One\n2. Two\n3. Four");
    expect(del("1. One\n^2. Two\n3. Three\n^4. Four\n5. Five")).toBe("1. One\n2. Four\n3. Five");
  });

  test("from the number the list started with, and when the first item goes", () => {
    expect(del("5. One\n^6. Two\n^7. Three")).toBe("5. One\n6. Three");
    expect(del("^1. One\n^2. Two\n3. Three")).toBe("1. Two\n2. Three");
    expect(del("1) One\n^2) Two\n^3) Three")).toBe("1) One\n2) Three");
  });

  test("the lines under an item move with its number, and a nested list is its own", () => {
    expect(del("9. Nine\n^10. Ten\n^11. Eleven\n    * sub")).toBe("9. Nine\n10. Eleven\n    * sub");
    expect(del("1. One\n   1. Sub\n   ^2. Sub two\n   ^3. Sub three\n2. Two")).toBe("1. One\n   1. Sub\n   2. Sub three\n2. Two");
  });

  test("an item removed right below a sub-item numbers its own list, not the sub-list", () => {
    // Selected from the end of the line above, as Shift+Down from there or a drag does.
    expect(del("1. One\n   1. Sub^\n2. Two^\n3. Three\n4. Four")).toBe("1. One\n   1. Sub\n2. Three\n3. Four");
    expect(del("1. One\n   1. Sub\n   2. Sub two^\n2. Two\n3. Three^\n4. Four")).toBe("1. One\n   1. Sub\n   2. Sub two\n2. Four");
    expect(del("1. One\n   1. Sub\n^2. Two\n^3. Three")).toBe("1. One\n   1. Sub\n2. Three");
  });

  test("lists that join keep the first one's numbers", () => {
    // The item's text and number deleted first (an empty line splits the list in two), then that line.
    const doc = "1. First\n2. New second\n   * Indented\n3. Second\n   * Fixed\n4. Still another\n5. Some tests\n6. Third";
    const emptied = doc.replace("4. Still another", "");
    const state = EditorState.create({ doc: emptied });
    const at = emptied.indexOf("\n\n") + 1;
    const tr = state.update({ changes: { from: at, to: at + 1 }, userEvent: "delete.backward" });
    const extra = renumberAfterDelete(tr);
    expect((extra ? tr.state.update(extra).state : tr.state).doc.toString()).toBe(
      "1. First\n2. New second\n   * Indented\n3. Second\n   * Fixed\n4. Some tests\n5. Third",
    );
  });

  test("an item removed from the middle of a list with sub-items", () => {
    const doc = "1. First\n2. New second\n   * Indented\n3. Second\n   * Fixed\n^4. Still another\n^5. Some tests\n6. Third";
    expect(del(doc)).toBe("1. First\n2. New second\n   * Indented\n3. Second\n   * Fixed\n4. Some tests\n5. Third");
  });

  test("a sub-list loses an item and its numbers close up too", () => {
    expect(del("1. One\n   1. A\n   ^2. B\n   ^3. C\n2. Two")).toBe("1. One\n   1. A\n   2. C\n2. Two");
  });

  test("a list not in sequence keeps its numbers", () => {
    expect(del("1. One\n^1. Two\n^1. Three")).toBe("1. One\n1. Three");
    expect(del("1. One\n^3. Three\n^7. Seven\n9. Nine")).toBe("1. One\n7. Seven\n9. Nine");
  });

  test("nothing to do for deleting the last item, other lists, or text inside a line", () => {
    expect(del("1. One\n2. Two\n^3. Three^")).toBe("1. One\n2. Two\n");
    expect(del("* a\n^* b\n^* c")).toBe("* a\n* c");
    expect(del("1. One\n2. T^w^o\n3. Three")).toBe("1. One\n2. To\n3. Three");
  });

  describe("the first item emptied, then its line deleted", () => {
    /** An editor state with the filter and memory the editor has (editor.ts). */
    const start = (doc: string) =>
      EditorState.create({
        doc,
        extensions: [emptiedFirstItem, EditorState.transactionFilter.of((tr) => {
          const extra = renumberAfterDelete(tr);
          return extra ? [tr, extra] : tr;
        })],
      });
    const at = (state: EditorState, text: string) => state.doc.toString().indexOf(text);
    /** Deletes `from`–`to` as `event`. */
    const cut = (state: EditorState, from: number, to: number, event: string) => state.update({ changes: { from, to }, userEvent: event }).state;
    const doc = "Intro\n\n1. One\n2. Two\n3. Three";

    test("its text and number selected and deleted, then Backspace on the empty line", () => {
      let state = cut(start(doc), at(start(doc), "1. One"), at(start(doc), "1. One") + 6, "delete.selection");
      expect(state.doc.toString()).toBe("Intro\n\n\n2. Two\n3. Three");
      const empty = at(state, "\n\n2.") + 1;
      state = cut(state, empty - 1, empty, "delete.backward");
      expect(state.doc.toString()).toBe("Intro\n\n1. Two\n2. Three");
    });

    test("then Delete on the empty line, and from a list starting at 4", () => {
      let state = start("Intro\n\n4. Four\n5. Five\n6. Six");
      const from = at(state, "4. Four");
      state = cut(state, from, from + 7, "delete.selection");
      state = cut(state, from, from + 1, "delete.forward");
      expect(state.doc.toString()).toBe("Intro\n\n4. Five\n5. Six");
    });

    test("at the top of the note, Backspace by Backspace", () => {
      let state = start("1. One\n2. Two");
      for (let k = 0; k < 6; k++) state = cut(state, state.doc.line(1).length - 1, state.doc.line(1).length, "delete.backward");
      expect(state.doc.toString()).toBe("\n2. Two");
      state = cut(state, 0, 1, "delete.forward");
      expect(state.doc.toString()).toBe("1. Two");
    });

    test("forgotten when something is typed meanwhile, and a list starting at 2 by choice is left alone", () => {
      let state = cut(start(doc), at(start(doc), "1. One"), at(start(doc), "1. One") + 6, "delete.selection");
      state = state.update({ changes: { from: 0, insert: "An " }, userEvent: "input.type" }).state;
      const empty = at(state, "\n\n2.") + 1;
      state = cut(state, empty - 1, empty, "delete.backward");
      expect(state.doc.toString()).toBe("An Intro\n\n2. Two\n3. Three");
      let other = start("Intro\n\n\n2. Two\n3. Three");
      other = cut(other, 6, 7, "delete.backward");
      expect(other.doc.toString()).toBe("Intro\n\n2. Two\n3. Three");
    });
  });

  test("only deleting does it: typing, pasting or cutting a gap by hand leaves numbers alone", () => {
    expect(del("1. One\n^2. Two\n^3. Three", "input.type")).toBe("1. One\n3. Three");
    expect(del("1. One\n^2. Two\n^3. Three", "delete.cut")).toBe("1. One\n2. Three");
  });
});

describe("numbers when a list is split or joined", () => {
  /** An editor state as the editor has it (editor.ts): Markdown, the history and the renumbering filter, the cursor at `|`. */
  const start = (doc: string) =>
    EditorState.create({
      doc: doc.replace("|", ""),
      selection: EditorSelection.cursor(doc.indexOf("|")),
      extensions: [
        markdown({ base: markdownLanguage }),
        history(),
        emptiedFirstItem,
        EditorState.transactionFilter.of((tr) => {
          const extra = renumberAfterDelete(tr) ?? renumberAfterSplit(tr);
          return extra ? [tr, extra] : tr;
        }),
      ],
    });
  type Command = (target: { state: EditorState; dispatch: (tr: import("@codemirror/state").Transaction) => void }) => boolean;
  const press = (state: EditorState, command: Command) => {
    let next = state;
    command({ state, dispatch: (tr) => (next = tr.state) });
    return next;
  };
  /** Enter as the editor has it: list continuation, else a plain new line. */
  const enter = (state: EditorState) => {
    const spec = continueList(state);
    return spec ? state.update(spec).state : press(state, insertNewlineAndIndent);
  };
  const text = (state: EditorState) => state.doc.toString();

  test("Enter twice in a list: the lower part starts again from 1", () => {
    expect(text(enter(enter(start("1. a\n2. b|\n3. c\n4. d"))))).toBe("1. a\n2. b\n\n1. c\n2. d");
  });

  test("Enter at the start of an item: the same", () => {
    expect(text(enter(start("1. a\n2. b\n|3. c\n4. d")))).toBe("1. a\n2. b\n\n1. c\n2. d");
    expect(text(enter(start("1) a\n2) b\n|3) c")))).toBe("1) a\n2) b\n\n1) c");
  });

  test("the lines under an item move with its number; a nested list's split is its own", () => {
    expect(text(enter(start("9. i\n|10. j\n    * sub")))).toBe("9. i\n\n1. j\n   * sub");
    // The cursor before a nested item's number: an empty line above it, the outer list untouched.
    expect(text(enter(start("1. a\n   1. x\n   |2. y\n2. b")))).toBe("1. a\n   1. x\n\n   1. y\n2. b");
    expect(text(enter(start("1. a\n   1. x\n |  2. y\n2. b")))).toBe("1. a\n   1. x\n\n   1. y\n2. b");
    expect(text(enter(start("> 1. a\n> 2. b\n> |3. c")))).toBe("> 1. a\n> 2. b\n>\n> 1. c");
  });

  test("joined again, the numbers run on from the first list's", () => {
    const split = enter(start("1. a\n2. b\n|3. c\n4. d"));
    const blank = text(split).indexOf("\n\n") + 1;
    // Backspace needs only the state and dispatch of the view it is given here.
    const joined = press(split.update({ selection: EditorSelection.cursor(blank + 1) }).state, deleteCharBackward as unknown as Command);
    expect(text(joined)).toBe("1. a\n2. b\n3. c\n4. d");
  });

  test("one Undo brings back the line and the numbers together", () => {
    expect(text(press(enter(start("1. a\n2. b\n|3. c\n4. d")), undo))).toBe("1. a\n2. b\n3. c\n4. d");
  });

  test("numbers chosen by hand, and every item 1., stay as written", () => {
    expect(text(enter(start("1. a\n5. b\n|9. c")))).toBe("1. a\n5. b\n\n9. c");
    expect(text(enter(start("1. a\n1. b\n|1. c")))).toBe("1. a\n1. b\n\n1. c");
  });

  test("not a split: an item typed after a blank line, Enter at the end of a list, a new item", () => {
    const typed = start("1. a\n2. b\n\n|");
    expect(text(typed.update({ changes: { from: typed.doc.length, insert: "3. c" }, userEvent: "input.type" }).state)).toBe("1. a\n2. b\n\n3. c");
    expect(text(enter(start("1. a\n2. b|")))).toBe("1. a\n2. b\n3. ");
    expect(text(enter(start("1. a|\n2. b\n3. c")))).toBe("1. a\n2. \n3. b\n4. c");
    // Only edits made here: a change with no user event (a note loaded, a remote version) is left alone.
    const s = start("1. a\n2. b\n3. c");
    expect(text(s.update({ changes: { from: 9, insert: "\n" } }).state)).toBe("1. a\n2. b\n\n3. c");
  });
});

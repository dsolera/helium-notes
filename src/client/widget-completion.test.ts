import { describe, expect, test } from "bun:test";
import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { readWidget, widgetCompletion, widgetBlockAt, widgetInsertion, widgetMistakes, widgetValueAt, writeWidget } from "./widget-completion";

function at(text: string) {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions: markdown({ base: markdownLanguage }) });
  return { state, pos };
}

function options(text: string, explicit = false): readonly Completion[] | null {
  const { state, pos } = at(text);
  return widgetCompletion("Notes/Here")(new CompletionContext(state, pos, explicit))?.options ?? null;
}

/** The suggestions' labels with the cursor at `|`, or null. */
function suggest(text: string, explicit = false): string[] | null {
  return options(text, explicit)?.map((o) => o.label) ?? null;
}

/** The text after choosing `label`, with the cursor at `|`. */
function choose(text: string, label: string, explicit = false): string {
  const { state, pos } = at(text);
  const result = widgetCompletion("Notes/Here")(new CompletionContext(state, pos, explicit))!;
  const option = result.options.find((o) => o.label === label)!;
  const view = {
    state,
    dispatch(spec: TransactionSpec) {
      this.state = this.state.update(spec).state;
    },
  };
  (option.apply as (view: EditorView, c: Completion, from: number, to: number) => void)(view as unknown as EditorView, option, result.from, result.to ?? pos);
  const out = view.state.doc.toString();
  const head = view.state.selection.main.head;
  return out.slice(0, head) + "|" + out.slice(head);
}

describe("widget kinds and languages after a fence", () => {
  test("once a letter typed matches one, never on a bare fence; widgets first", () => {
    expect(suggest("```q|")).toEqual(["query", "q", "qr"]);
    expect(suggest("```t|")!.slice(0, 2)).toEqual(["tags", "tcl"]);
    expect(suggest("```t|")).toContain("ts");
    expect(suggest("Text\n\n~~~ta|\n")).toEqual(["tags"]);
    expect(suggest("```|")).toBeNull();
    expect(suggest("```query|")).toBeNull();
    expect(suggest("```|", true)!.slice(0, 2)).toEqual(["query", "tags"]);
    expect(suggest("```|", true)!.length).toBeGreaterThan(100);
  });

  test("a language by any of its names, in any case, with its name and other words", () => {
    expect(suggest("```jav|")).toEqual(["java", "javascript"]);
    expect(suggest("```Py|")).toEqual(["python"]);
    expect(suggest("```bas|")).toEqual(["bash"]);
    expect(options("```sh|")!.find((o) => o.label === "sh")!.detail).toBe("Shell (zsh, bash, shell)");
    expect(options("```c+|")!.map((o) => o.label)).toEqual(["c++"]);
  });

  test("a word already whole: still offered when others extend it, else nothing", () => {
    expect(suggest("```js|")).toEqual(["js", "json", "jsonld", "jsx"]);
    expect(suggest("```python|")).toBeNull();
    expect(suggest("```zzz|")).toBeNull();
    expect(suggest("```ts|")).toEqual(["ts", "tsx"]);
  });

  test("a language picked closes the block like a widget", () => {
    expect(choose("```pyt|", "python")).toBe("```python\n|\n```");
    expect(choose("```jav|\nlet a\n```", "javascript")).toBe("```javascript|\nlet a\n```");
  });

  test("not on a closing fence, nor inside a block", () => {
    expect(suggest("```js\nlet a\n```q|")).toBeNull();
    expect(suggest("```\nq|\n```")).toBeNull();
    expect(suggest("Text q|")).toBeNull();
  });

  test("a block not closed yet is closed, the cursor inside", () => {
    expect(choose("```q|", "query")).toBe("```query\n|\n```");
    expect(choose("Above\n\n~~~~t|", "tags")).toBe("Above\n\n~~~~tags\n|\n~~~~");
    expect(choose("- ```q|", "query")).toBe("- ```query\n  |\n  ```");
    expect(choose("> ```q|", "query")).toBe("> ```query\n> |\n> ```");
  });

  test("a closed block only gets its kind", () => {
    expect(choose("```q|\nis:open\n```", "query")).toBe("```query|\nis:open\n```");
  });
});

describe("settings on a widget's opening line", () => {
  const C = "Configure…";
  const query = ["title=", "limit=", "show=", "sort=", "open=", "changed=", "group=", "columns="];

  test("after a space, the ones not written yet; a word narrows them", () => {
    expect(suggest("```query |\n#x\n```")).toEqual([...query, C]);
    expect(suggest("```query limit=5 |\n#x\n```")).toEqual([...query.filter((s) => s !== "limit="), C]);
    expect(suggest("```query s|\n```")).toEqual(["show=", "sort=", C]);
    expect(suggest("```tags |\n```")).toEqual(["title=", "limit=", "sort=", "columns=", C]);
    expect(suggest("```query zz|\n```")).toBeNull();
    expect(suggest("```query zz|\n```", true)).toEqual([C]);
  });

  test("with what they do", () => {
    expect(options("```query l|")![0]!.detail).toBe("rows shown, 1 to 100");
  });

  test("other code blocks and a widget's body get nothing", () => {
    expect(suggest("```js |\n```")).toBeNull();
    expect(suggest("```query\nis:open |\n```")).toBeNull();
    expect(suggest('```query title="This |week"\n```')).toBeNull();
    expect(suggest('```query title="This |')).toBeNull();
    expect(suggest('```query title="This |week"\n```', true)).toEqual([C]);
    expect(suggest("```js |\n```", true)).toBeNull();
  });

  test("a value: all after =, narrowed while typed, none once whole, all when asked for", () => {
    expect(suggest("```query sort=|")).toEqual(["relevance", "name", "modified", C]);
    expect(suggest("```query sort=|", true)).toEqual(["relevance", "name", "modified", C]);
    expect(suggest("```query sort=m|")).toEqual(["modified", C]);
    expect(suggest("```query sort=name|")).toBeNull();
    expect(suggest("```query sort=na|me", true)).toEqual(["relevance", "name", "modified", C]);
    expect(suggest("```query limit=|", true)).toEqual([C]);
    expect(options("```query open=|", true)!.map((o) => o.detail)).toEqual(["Top of the note (default)", "The line found", "every setting, with a preview"]);
  });

  test("written in", () => {
    expect(choose("```query s|\n#x\n```", "sort=")).toBe("```query sort=|\n#x\n```");
    expect(choose("```query |", "title=")).toBe('```query title="|"');
    expect(choose("```query li|=5", "limit=")).toBe("```query limit=|5");
    expect(choose("```query sort=m|", "modified")).toBe("```query sort=modified|");
    expect(choose("```query sort=na|me limit=3", "modified", true)).toBe("```query sort=modified| limit=3");
  });

  test("a tap on a value offers the others", () => {
    const tapped = (text: string) => {
      const { state, pos } = at(text);
      return widgetValueAt(state, pos);
    };
    expect(tapped("```query sort=na|me\n```")).toBe(true);
    expect(tapped("```query limit=1|0\n```")).toBe(false);
    expect(tapped("```js sort=na|me\n```")).toBe(false);
    expect(tapped("```query so|rt=name\n```")).toBe(false);
  });
});

test("mistakes on widgets' opening lines, from the parser", () => {
  const doc = "```query sort=date\n#x\n```\n\n```js sort=date\n```\n\n```tags limit=5\n```\n\n```tags colour=red\n```\n";
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
  const found = widgetMistakes(state, 0, doc.length).map((m) => [state.sliceDoc(m.from, m.to), m.error]);
  expect(found).toEqual([
    ["sort=date", "sort must be relevance, name or modified"],
    ["colour=red", "Unknown setting: colour (title, limit, sort, columns)"],
  ]);
});

describe("a widget's block read for the dialog, and written back", () => {
  function read(text: string) {
    const { state, pos } = at(text);
    const r = readWidget(state, pos)!;
    return { ...r, block: state.sliceDoc(r.from, r.to) };
  }

  test("its kind, settings and body, and what is not a setting", () => {
    const r = read('Above\n\n```query title="Soon" colour=red| limit=5\nis:open\n  due<today+7\n```\n\nBelow');
    expect(r.draft).toEqual({ kind: "query", settings: { title: "Soon", limit: "5" }, body: "is:open\ndue<today+7" });
    expect(r.dropped).toEqual(["colour=red"]);
    expect(r.block).toBe('```query title="Soon" colour=red limit=5\nis:open\n  due<today+7\n```');
    const { state, pos } = at("```js|\nx\n```");
    expect(readWidget(state, pos)).toBeNull();
  });

  test("found from anywhere on its opening line, its start too", () => {
    const { state } = at("Text\n\n```query limit=3\n#a\n```|");
    expect(readWidget(state, 6)?.draft.settings).toEqual({ limit: "3" });
  });

  test("a block left open: its opening line only", () => {
    const r = read("```tags|\nText after\n");
    expect(r.draft.body).toBe("");
    expect(r.block).toBe("```tags");
  });

  test("in a list item and a quote: the lines inside keep their indent or >", () => {
    const list = read("- ```query|\n  #a\n  ```");
    expect(list.draft.body).toBe("#a");
    expect(writeWidget(list.open, { kind: "query", settings: { sort: "name" }, body: "#a\n#b" })).toBe("- ```query sort=name\n  #a\n  #b\n  ```");
    const quote = read("> ~~~tags|\n> #a -#b\n> ~~~");
    expect(quote.draft.body).toBe("#a -#b");
    expect(writeWidget(quote.open, { kind: "tags", settings: {}, body: "" })).toBe("> ~~~tags\n> ~~~");
  });
});

describe("the toolbar's Widget button", () => {
  /** Applies the insertion at the cursor of `text` (a `|`), and gives the note and where the block opens. */
  function insert(text: string) {
    const doc = text.replace("|", "");
    const state = EditorState.create({ doc, selection: { anchor: text.indexOf("|") }, extensions: markdown({ base: markdownLanguage }) });
    const { from, to, insert: add, block } = widgetInsertion(state);
    const next = state.update({ changes: { from, to, insert: add } }).state;
    return { doc: next.doc.toString(), block, read: readWidget(next, block) };
  }

  test("an empty query block on an empty line", () => {
    const { doc, block, read } = insert("Intro\n\n|\nAfter");
    expect(doc).toBe("Intro\n\n```query\n\n```\nAfter");
    expect(block).toBe(7);
    expect(read?.draft).toEqual({ kind: "query", settings: {}, body: "" });
  });

  test("after the cursor's line when it has text, the line left whole", () => {
    const { doc, block, read } = insert("Intro| text\nAfter");
    expect(doc).toBe("Intro text\n```query\n\n```\nAfter");
    expect(doc.slice(block, block + 8)).toBe("```query");
    expect(read?.draft.kind).toBe("query");
  });

  test("at the end of the note", () => {
    expect(insert("Last line|").doc).toBe("Last line\n```query\n\n```");
    expect(insert("|").doc).toBe("```query\n\n```");
  });
});

describe("the widget the cursor is in", () => {
  /** The start of the widget block the `|` is in, or null. */
  function block(text: string): number | null {
    const doc = text.replace("|", "");
    const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
    return widgetBlockAt(state, text.indexOf("|"));
  }

  test("any line of a widget's block: opening, body or closing fence", () => {
    const note = "Intro\n\n```query title=Todo\nis:open\n```\n\nAfter";
    for (const mark of ["`|``query title=Todo", "```query title=Todo|", "is:|open", "|is:open", "``|`\n\nAfter"]) {
      const text = note.replace(mark.replace("|", ""), mark);
      expect(block(text)).toBe(7);
    }
  });

  test("a Tags widget too, and one in a list item or a quote", () => {
    expect(block("```tags\n#a|\n```")).toBe(0);
    expect(block("> ```query\n> is:o|pen\n> ```")).toBe(2);
  });

  test("not outside it, in another code block, or after one left open", () => {
    expect(block("Intro|\n\n```query\nis:open\n```")).toBeNull();
    expect(block("```query\nis:open\n```\n\nAfter|")).toBeNull();
    expect(block("```ts\nlet a|\n```")).toBeNull();
    expect(block("```query\n\nSome text|")).toBeNull();
    expect(block("```query|\n\nSome text")).toBe(0);
  });
});

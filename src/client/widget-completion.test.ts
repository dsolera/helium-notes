import { describe, expect, test } from "bun:test";
import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { widgetCompletion, widgetMistakes, widgetValueAt } from "./widget-completion";

function at(text: string) {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions: markdown({ base: markdownLanguage }) });
  return { state, pos };
}

function options(text: string, explicit = false): readonly Completion[] | null {
  const { state, pos } = at(text);
  return widgetCompletion(new CompletionContext(state, pos, explicit))?.options ?? null;
}

/** The suggestions' labels with the cursor at `|`, or null. */
function suggest(text: string, explicit = false): string[] | null {
  return options(text, explicit)?.map((o) => o.label) ?? null;
}

/** The text after choosing `label`, with the cursor at `|`. */
function choose(text: string, label: string, explicit = false): string {
  const { state, pos } = at(text);
  const result = widgetCompletion(new CompletionContext(state, pos, explicit))!;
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

describe("widget kinds after a fence", () => {
  test("once a letter typed matches one, never on a bare fence", () => {
    expect(suggest("```q|")).toEqual(["query"]);
    expect(suggest("```t|")).toEqual(["tags"]);
    expect(suggest("Text\n\n~~~ta|\n")).toEqual(["tags"]);
    expect(suggest("```|")).toBeNull();
    expect(suggest("```ts|")).toBeNull();
    expect(suggest("```query|")).toBeNull();
    expect(suggest("```|", true)).toEqual(["query", "tags"]);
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
  const query = ["title=", "limit=", "show=", "sort=", "open=", "changed="];

  test("after a space, the ones not written yet; a word narrows them", () => {
    expect(suggest("```query |\n#x\n```")).toEqual(query);
    expect(suggest("```query limit=5 |\n#x\n```")).toEqual(query.filter((s) => s !== "limit="));
    expect(suggest("```query s|\n```")).toEqual(["show=", "sort="]);
    expect(suggest("```tags |\n```")).toEqual(["title=", "limit=", "sort="]);
    expect(suggest("```query zz|\n```")).toBeNull();
  });

  test("with what they do", () => {
    expect(options("```query l|")![0]!.detail).toBe("rows shown, 1 to 100");
  });

  test("other code blocks and a widget's body get nothing", () => {
    expect(suggest("```js |\n```")).toBeNull();
    expect(suggest("```query\nis:open |\n```")).toBeNull();
    expect(suggest('```query title="This |week"\n```')).toBeNull();
    expect(suggest('```query title="This |')).toBeNull();
  });

  test("a value: all after =, narrowed while typed, none once whole, all when asked for", () => {
    expect(suggest("```query sort=|")).toEqual(["relevance", "name", "modified"]);
    expect(suggest("```query sort=|", true)).toEqual(["relevance", "name", "modified"]);
    expect(suggest("```query sort=m|")).toEqual(["modified"]);
    expect(suggest("```query sort=name|")).toBeNull();
    expect(suggest("```query sort=na|me", true)).toEqual(["relevance", "name", "modified"]);
    expect(suggest("```query limit=|", true)).toBeNull();
    expect(options("```query open=|", true)!.map((o) => o.detail)).toEqual(["Top of the note (default)", "The line found"]);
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
    ["colour=red", "Unknown setting: colour (title, limit, sort)"],
  ]);
});

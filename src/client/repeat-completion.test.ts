import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { repeatCompletion, repeatValueAt, setRepeat } from "./repeat-completion";

function at(text: string) {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions: markdown({ base: markdownLanguage }) });
  return { state, pos };
}

/** The suggestions' labels with the cursor at `|`, or null. */
function suggest(text: string, explicit = false): string[] | null {
  const { state, pos } = at(text);
  return repeatCompletion(new CompletionContext(state, pos, explicit))?.options.map((o) => o.label) ?? null;
}

/** The text after choosing `rule`, with the cursor at `|`. */
function choose(text: string, rule: string): string {
  const { state, pos } = at(text);
  const next = state.update(setRepeat(state, repeatValueAt(state, pos)!, rule)).state;
  const out = next.doc.toString();
  const head = next.selection.main.head;
  return out.slice(0, head) + "|" + out.slice(head);
}

describe("repeat suggestions", () => {
  const all = ["Daily", "Weekly", "Monthly", "Yearly", "Weekdays", "Custom…"];

  test("right after [repeat: , and narrowed by a word", () => {
    expect(suggest("- [ ] Rent [due: 2026-12-01] [repeat: |")).toEqual(all);
    expect(suggest("- [ ] Rent [Repeat:|")).toEqual(all);
    expect(suggest("[repeat: we|")).toEqual(["Weekly", "Weekdays"]);
    expect(suggest("[repeat: cu|")).toEqual(["Custom…"]);
    expect(suggest("[repeat: xyz|")).toBeNull();
  });

  test("in a rule already written only when asked for (tapped)", () => {
    expect(suggest("[repeat: every 2|]")).toBeNull();
    expect(suggest("[repeat: every 2| weeks]", true)).toEqual(all);
    expect(suggest("[repeat: mo|nday, thursday]", true)).toEqual(all);
    expect(suggest("[repeat: weekly|]", true)).toEqual(all);
  });

  test("not in other attributes, after the ], or in code", () => {
    expect(suggest("[due: |")).toBeNull();
    expect(suggest("[repeat: weekly] |", true)).toBeNull();
    expect(suggest("`[repeat: |`")).toBeNull();
  });
});

describe("choosing a rule", () => {
  test("replaces the value and leaves the cursor after the ]", () => {
    expect(choose("* [ ] Rent [repeat: we|ekly] soon", "monthly")).toBe("* [ ] Rent [repeat: monthly]| soon");
    expect(choose("[repeat: |", "every 2 weeks")).toBe("[repeat: every 2 weeks]|");
    expect(choose("[repeat: da| more", "daily")).toBe("[repeat: daily]| more");
    expect(choose("[repeat:|", "weekly")).toBe("[repeat: weekly]|");
    expect(choose("[repeat:da|]", "daily")).toBe("[repeat: daily]|");
  });
});

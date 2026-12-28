import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { attributeAround, dueChoices, dueCompletion, dueValueAt, setDue } from "./due-completion";

/** Wednesday 9 December 2026, at noon. */
const WED = new Date(2026, 11, 9, 12);

function at(text: string) {
  const pos = text.indexOf("|");
  const state = EditorState.create({ doc: text.replace("|", ""), extensions: markdown({ base: markdownLanguage }) });
  return { state, pos };
}

/** The suggestions' labels with the cursor at `|`, or null. */
function suggest(text: string, explicit = false): string[] | null {
  const { state, pos } = at(text);
  return dueCompletion(new CompletionContext(state, pos, explicit), WED)?.options.map((o) => o.label) ?? null;
}

/** The text after choosing `date`, with the cursor at `|`. */
function choose(text: string, date: string): string {
  const { state, pos } = at(text);
  const next = state.update(setDue(state, dueValueAt(state, pos)!, date)).state;
  const out = next.doc.toString();
  const head = next.selection.main.head;
  return out.slice(0, head) + "|" + out.slice(head);
}

describe("due-date choices", () => {
  test("today, tomorrow, the next two working days, a week, a month", () => {
    expect(dueChoices(WED)).toEqual([
      { label: "Today", date: "2026-12-09" },
      { label: "Tomorrow", date: "2026-12-10" },
      { label: "Friday", date: "2026-12-11" },
      { label: "Monday", date: "2026-12-14" },
      { label: "In a week", date: "2026-12-16" },
      { label: "In a month", date: "2027-01-09" },
    ]);
  });

  test("weekends are skipped for the named days", () => {
    const names = (d: Date) => dueChoices(d).slice(2, 4).map((c) => c.label);
    expect(names(new Date(2026, 11, 10))).toEqual(["Monday", "Tuesday"]); // Thursday
    expect(names(new Date(2026, 11, 11))).toEqual(["Monday", "Tuesday"]); // Friday
    expect(names(new Date(2026, 11, 13))).toEqual(["Tuesday", "Wednesday"]); // Sunday
  });

  test("in a month stops at a shorter month's last day", () => {
    expect(dueChoices(new Date(2027, 0, 31)).at(-1)!.date).toBe("2027-02-28");
    expect(dueChoices(new Date(2026, 11, 31)).at(-1)!.date).toBe("2027-01-31");
  });
});

describe("due-date suggestions", () => {
  const all = ["Today", "Tomorrow", "Friday", "Monday", "In a week", "In a month", "Pick a date…"];

  test("right after [due: , and narrowed by a word", () => {
    expect(suggest("- [ ] Seeds [due: |")).toEqual(all);
    expect(suggest("- [ ] Seeds [Due:|")).toEqual(all);
    expect(suggest("- [ ] Seeds [due: to|")).toEqual(["Today", "Tomorrow"]);
    expect(suggest("- [ ] Seeds [due: in a |")).toEqual(["In a week", "In a month"]);
    expect(suggest("- [ ] Seeds [due: pi|")).toEqual(["Pick a date…"]);
    expect(suggest("- [ ] Seeds [due: xyz|")).toBeNull();
  });

  test("in a date already written only when asked for (tapped, or the toolbar)", () => {
    expect(suggest("[due: 2026-12|-15]")).toBeNull();
    expect(suggest("[due: 2026-12|-15]", true)).toEqual(all);
  });

  test("not in other attributes, after the ], or in code", () => {
    expect(suggest("[status: |")).toBeNull();
    expect(suggest("[overdue: |")).toBeNull();
    expect(suggest("[due: 2026-12-15] |", true)).toBeNull();
    expect(suggest("`[due: |`")).toBeNull();
    expect(suggest("```\n[due: |\n```")).toBeNull();
  });
});

describe("the attribute under a tap", () => {
  /** The value of the attribute with `|` anywhere on it. */
  const around = (text: string, name = "due") => {
    const { state, pos } = at(text);
    const found = attributeAround(state, pos, name);
    return found && state.sliceDoc(found.from, found.to) + " " + state.sliceDoc(found.value.from, found.value.to);
  };

  test("its name, brackets and value", () => {
    for (const text of ["Pay |[due: 2026-12-30]", "Pay [d|ue: 2026-12-30]", "Pay [due: 2026|-12-30]", "Pay [due: 2026-12-30]| now"]) {
      expect(around(text)).toBe("[due: 2026-12-30] 2026-12-30");
    }
    expect(around("[due: 2026-12-30] [rep|eat: weekly]", "repeat")).toBe("[repeat: weekly] weekly");
    expect(around("[d|ue: ]")).toBe("[due: ] ");
  });

  test("not beside it, in another attribute, or in code", () => {
    expect(around("P|ay [due: 2026-12-30]")).toBeNull();
    expect(around("[due: 2026-12-30] n|ow")).toBeNull();
    expect(around("[sta|tus: due]")).toBeNull();
    expect(around("`[d|ue: 2026-12-30]`")).toBeNull();
  });
});

describe("choosing a date", () => {
  test("replaces the value and leaves the cursor after the ]", () => {
    expect(choose("* [ ] Seeds [due: 2026-12-|01] soon", "2026-12-11")).toBe("* [ ] Seeds [due: 2026-12-11]| soon");
    expect(choose("[due: |", "2026-12-11")).toBe("[due: 2026-12-11]|");
    expect(choose("[due: to| and more", "2026-12-09")).toBe("[due: 2026-12-09]| and more");
    expect(choose("[due:|", "2026-12-11")).toBe("[due: 2026-12-11]|");
    expect(choose("[Due:2026-12-|01]", "2026-12-11")).toBe("[Due: 2026-12-11]|");
  });

  test("keeps a time written after the date", () => {
    expect(choose("[due: 2026-12-01 14:30|]", "2026-12-11")).toBe("[due: 2026-12-11 14:30]|");
  });
});

import { describe, expect, test } from "bun:test";
import { history, undo } from "@codemirror/commands";
import { findNext, getSearchQuery, replaceAll, replaceNext, search, setSearchQuery } from "@codemirror/search";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  countLabel,
  countMatches,
  escapeRegExp,
  findOptions,
  findQuery,
  findScope,
  firstMatchFrom,
  openingEffects,
  openingQuery,
  patternError,
  type FindOptions,
} from "./editor-find";

const PLAIN: FindOptions = { search: "", replace: "", caseSensitive: false, wholeWord: false, regexp: false, inSelection: false };

/** The commands only read the state and dispatch: a stand-in for the view, without a page. */
function fakeView(state: EditorState): EditorView & { state: EditorState } {
  const view = {
    state,
    dispatch(spec: TransactionSpec) {
      view.state = view.state.update(spec).state;
    },
    // No panel: findNext looks for the bar's field to select it.
    plugin: () => null,
  };
  return view as unknown as EditorView & { state: EditorState };
}

/** A note with the search state, the scope and the history, `[` and `]` marking a selection. */
function note(text: string, options: Partial<FindOptions> = {}): EditorView & { state: EditorState } {
  const from = text.indexOf("[");
  const to = text.indexOf("]") - 1;
  const doc = from >= 0 ? text.replace("[", "").replace("]", "") : text;
  const state = EditorState.create({
    doc,
    selection: from >= 0 ? EditorSelection.single(from, to) : undefined,
    extensions: [search({ literal: true }), findScope, history()],
  });
  const view = fakeView(state);
  view.dispatch({ effects: openingEffects(view.state) });
  view.dispatch({ effects: setSearchQuery.of(findQuery({ ...findOptions(getSearchQuery(view.state)), ...options })) });
  return view;
}

const count = (view: { state: EditorState }) => countMatches(view.state, getSearchQuery(view.state)).count;

describe("plain text", () => {
  test("is found as typed: a backslash is a backslash", () => {
    const view = note("C:\\notes\\new\nnext line", { search: "\\n" });
    expect(count(view)).toBe(2);
  });

  test("ignores case unless asked", () => {
    expect(count(note("Plan, plan, PLAN", { search: "plan" }))).toBe(3);
    expect(count(note("Plan, plan, PLAN", { search: "plan", caseSensitive: true }))).toBe(1);
  });

  test("whole words skip matches inside words", () => {
    expect(count(note("cat catalog concat cat.", { search: "cat", wholeWord: true }))).toBe(2);
  });

  test("special characters of patterns are plain text", () => {
    expect(count(note("a.b axb a.b", { search: "a.b" }))).toBe(2);
  });

  test("the replacement is written as typed: $1 and \\n stay", () => {
    const view = note("one two", { search: "one", replace: "$1\\n" });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("$1\\n two");
  });
});

describe("regular expressions", () => {
  test("replace with groups and the whole match", () => {
    const view = note("due 2026-12-09 and 2027-01-02", { search: "(\\d{4})-(\\d\\d)-(\\d\\d)", replace: "$3/$2/$1 [$&]", regexp: true });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("due 09/12/2026 [2026-12-09] and 02/01/2027 [2027-01-02]");
  });

  test("\\n in the replacement is a line break", () => {
    const view = note("a, b, c", { search: ", ", replace: "\\n", regexp: true });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("a\nb\nc");
  });

  test("an empty match at each line start inserts there", () => {
    const view = note("one\ntwo\nthree", { search: "^", replace: "* ", regexp: true });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("* one\n* two\n* three");
  });

  test("an invalid pattern finds nothing and says why", () => {
    const options = { ...PLAIN, search: "(unclosed", regexp: true };
    expect(patternError(options)).toBeTruthy();
    expect(findQuery(options).valid).toBe(false);
    const view = note("(unclosed", options);
    expect(count(view)).toBe(0);
    expect(replaceAll(view)).toBe(true); // Opens the bar instead: nothing replaced.
    expect(view.state.sliceDoc()).toBe("(unclosed");
  });

  test("a valid pattern, or plain text, has no error", () => {
    expect(patternError({ ...PLAIN, search: "a+", regexp: true })).toBeNull();
    expect(patternError({ ...PLAIN, search: "(" })).toBeNull();
  });

  test("text escaped as a pattern matches itself", () => {
    const text = "a.b*c (d) [e] {f} ^g$ h|i \\j +?";
    expect(new RegExp(escapeRegExp(text)).exec(`x ${text} y`)?.[0]).toBe(text);
  });
});

describe("replace", () => {
  test("Replace all is one change: one Undo puts every match back", () => {
    const view = note("a cat, a cat, a cat", { search: "cat", replace: "dog" });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("a dog, a dog, a dog");
    undo(view);
    expect(view.state.sliceDoc()).toBe("a cat, a cat, a cat");
  });

  test("Replace selects a match first, then replaces it and selects the next", () => {
    const view = note("cat cat", { search: "cat", replace: "dog" });
    replaceNext(view);
    expect(view.state.sliceDoc()).toBe("cat cat");
    expect(view.state.selection.main.from).toBe(0);
    replaceNext(view);
    expect(view.state.sliceDoc()).toBe("dog cat");
    expect(view.state.selection.main.from).toBe(4);
  });
});

describe("in selection", () => {
  test("a selection over several lines turns it on, and only matches there count and are replaced", () => {
    const view = note("cat\n[cat cat\ncat]\ncat", { search: "cat", replace: "dog" });
    expect(findOptions(getSearchQuery(view.state)).inSelection).toBe(true);
    expect(count(view)).toBe(3);
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("cat\ndog dog\ndog\ncat");
  });

  test("the scope follows the edits, a match replaced at its edges included", () => {
    const view = note("x [ab ab] ab", { search: "ab", replace: "abab" });
    view.dispatch({ effects: setSearchQuery.of(findQuery({ ...findOptions(getSearchQuery(view.state)), inSelection: true })) });
    replaceAll(view);
    expect(view.state.sliceDoc()).toBe("x abab abab ab");
    expect(view.state.field(findScope)).toEqual({ from: 2, to: 11 });
    expect(count(view)).toBe(4);
  });

  test("off, the whole note is searched", () => {
    expect(count(note("cat\n[cat\ncat]\ncat", { search: "cat", inSelection: false }))).toBe(4);
  });
});

describe("opening Find", () => {
  test("text selected on one line fills the field", () => {
    const view = note("a [plan] b");
    expect(findOptions(getSearchQuery(view.state))).toMatchObject({ search: "plan", inSelection: false });
  });

  test("in a regular expression, the selected text is escaped", () => {
    const view = note("cost [$5.00] total", { regexp: true });
    const opened = openingQuery(view.state);
    expect(opened.query.search).toBe("\\$5\\.00");
    expect(count({ state: view.state.update({ effects: setSearchQuery.of(opened.query) }).state })).toBe(1);
  });

  test("with nothing selected, the last search stays", () => {
    const view = note("plan plan", { search: "plan" });
    expect(openingQuery(view.state).query.search).toBe("plan");
    expect(openingQuery(view.state).scope).toBeNull();
  });
});

describe("the count", () => {
  test("says which match is selected", () => {
    const view = note("cat cat cat", { search: "cat" });
    expect(countLabel(countMatches(view.state, getSearchQuery(view.state)))).toBe("3 matches");
    findNext(view);
    findNext(view);
    expect(countLabel(countMatches(view.state, getSearchQuery(view.state)))).toBe("2 of 3");
  });

  test("stops at the limit", () => {
    const view = note("a ".repeat(20), { search: "a" });
    const counted = countMatches(view.state, getSearchQuery(view.state), 5);
    expect(counted).toEqual({ count: 5, more: true, current: 0 });
    expect(countLabel(counted)).toBe("5+ matches");
  });

  test("labels", () => {
    expect(countLabel({ count: 0, more: false, current: 0 })).toBe("No matches");
    expect(countLabel({ count: 1, more: false, current: 0 })).toBe("1 match");
    expect(countLabel({ count: 1000, more: true, current: 7 })).toBe("7 of 1000+");
  });
});

test("typing searches from where the cursor was, wrapping to the start", () => {
  const state = note("cat dog cat").state;
  const query = findQuery({ ...PLAIN, search: "cat" });
  expect(firstMatchFrom(state, query, 2)).toMatchObject({ from: 8, to: 11 });
  expect(firstMatchFrom(state, query, 9)).toMatchObject({ from: 0, to: 3 });
  expect(firstMatchFrom(state, findQuery({ ...PLAIN, search: "cow" }), 0)).toBeNull();
});

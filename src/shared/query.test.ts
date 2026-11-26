import { describe, expect, test } from "bun:test";
import { parseQuery } from "./query";

describe("query parser", () => {
  test("words, phrases and tags", () => {
    expect(parseQuery(`garden "raised beds"  #Project`)).toEqual([
      { kind: "word", text: "garden", negated: false },
      { kind: "phrase", text: "raised beds", negated: false },
      { kind: "tag", tag: "project", negated: false },
    ]);
  });

  test("negation with a leading minus, but a lone minus is a word", () => {
    expect(parseQuery(`-basil -"olive oil" -#work - x`)).toEqual([
      { kind: "word", text: "basil", negated: true },
      { kind: "phrase", text: "olive oil", negated: true },
      { kind: "tag", tag: "work", negated: true },
      { kind: "word", text: "-", negated: false },
      { kind: "word", text: "x", negated: false },
    ]);
  });

  test("an unclosed quote runs to the end; empty phrases are dropped", () => {
    expect(parseQuery(`"half open`)).toEqual([{ kind: "phrase", text: "half open", negated: false }]);
    expect(parseQuery(`"" " "`)).toEqual([]);
  });

  test("nested tags, trailing punctuation, and # alone or with digits only", () => {
    expect(parseQuery("#project/garden, #1 #")).toEqual([
      { kind: "tag", tag: "project/garden", negated: false },
      { kind: "word", text: "#1", negated: false },
      { kind: "word", text: "#", negated: false },
    ]);
  });

  test("later syntax is kept as words for now", () => {
    expect(parseQuery("status:waiting due<2026-12-31")).toEqual([
      { kind: "word", text: "status:waiting", negated: false },
      { kind: "word", text: "due<2026-12-31", negated: false },
    ]);
  });
});

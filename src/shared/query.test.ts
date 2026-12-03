import { describe, expect, test } from "bun:test";
import { nearValue, parseNear, parseQuery } from "./query";

describe("query parser", () => {
  test("words, phrases and tags", () => {
    expect(parseQuery(`garden "raised beds"  #Project`)).toEqual([
      { kind: "word", text: "garden", negated: false },
      { kind: "phrase", text: "raised beds", negated: false },
      { kind: "tag", tags: ["project"], negated: false },
    ]);
  });

  test("negation with a leading minus, but a lone minus is a word", () => {
    expect(parseQuery(`-basil -"olive oil" -#work - x`)).toEqual([
      { kind: "word", text: "basil", negated: true },
      { kind: "phrase", text: "olive oil", negated: true },
      { kind: "tag", tags: ["work"], negated: true },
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
      { kind: "tag", tags: ["project/garden"], negated: false },
      { kind: "word", text: "#1", negated: false },
      { kind: "word", text: "#", negated: false },
    ]);
  });

  test("tag alternatives: any of them, with or without # after the comma", () => {
    expect(parseQuery("#garden,work -#Journal,#diary/old,journal #a,1 #b,")).toEqual([
      { kind: "tag", tags: ["garden", "work"], negated: false },
      { kind: "tag", tags: ["journal", "diary/old"], negated: true },
      // Digits only is not a tag: it ends the list, and is dropped with the rest.
      { kind: "tag", tags: ["a"], negated: false },
      { kind: "tag", tags: ["b"], negated: false },
    ]);
  });

  test("is:tagged", () => {
    expect(parseQuery("is:tagged -is:Tagged")).toEqual([
      { kind: "is", what: "tagged", negated: false },
      { kind: "is", what: "tagged", negated: true },
    ]);
  });

  test("attributes: equal, compared, quoted, negated; names ignore case", () => {
    expect(parseQuery(`Status:waiting due<2026-12-31 due>=today-1 servings>2 with:"Anna B" -prio:1`)).toEqual([
      { kind: "attribute", name: "status", op: "=", value: "waiting", negated: false },
      { kind: "attribute", name: "due", op: "<", value: "2026-12-31", negated: false },
      { kind: "attribute", name: "due", op: ">=", value: "today-1", negated: false },
      { kind: "attribute", name: "servings", op: ">", value: "2", negated: false },
      { kind: "attribute", name: "with", op: "=", value: "Anna B", negated: false },
      { kind: "attribute", name: "prio", op: "=", value: "1", negated: true },
    ]);
  });

  test("near: a place and a distance, or here; anything else is an attribute called near", () => {
    expect(parseQuery(`near:45.4642,9.19 NEAR:45.4642,9.19,500m -near:here,2.5km near:"45.46, 9.19, 300" near:here`)).toEqual([
      { kind: "near", place: { lat: 45.4642, lon: 9.19 }, radius: 1000, negated: false },
      { kind: "near", place: { lat: 45.4642, lon: 9.19 }, radius: 500, negated: false },
      { kind: "near", place: "here", radius: 2500, negated: true },
      { kind: "near", place: { lat: 45.46, lon: 9.19 }, radius: 300, negated: false },
      { kind: "near", place: "here", radius: 1000, negated: false },
    ]);
    for (const value of ["station", "95,9", "45,9,0m", "45,9,2mi", "here,"]) {
      expect(parseQuery(`near:${value}`)).toEqual([{ kind: "attribute", name: "near", op: "=", value, negated: false }]);
    }
    // Written back with the device's position in place of here.
    expect(nearValue({ lat: 45.464211, lon: 9.19 }, 1000)).toBe("45.46421,9.19000");
    expect(nearValue({ lat: 45.4642, lon: 9.19 }, 2000)).toBe("45.46420,9.19000,2km");
    expect(nearValue({ lat: 45.4642, lon: 9.19 }, 2500)).toBe("45.46420,9.19000,2500m");
    expect(parseNear(nearValue({ lat: -33.85681, lon: 151.21526 }, 300))).toEqual({ place: { lat: -33.85681, lon: 151.21526 }, radius: 300 });
  });

  test("has: and is:", () => {
    expect(parseQuery("has:due is:open -is:done is:Task")).toEqual([
      { kind: "has", name: "due", negated: false },
      { kind: "is", what: "open", negated: false },
      { kind: "is", what: "done", negated: true },
      { kind: "is", what: "task", negated: false },
    ]);
    expect(parseQuery("is:Note")).toEqual([{ kind: "is", what: "note", negated: false }]);
    // Anything else after is: is an attribute called "is".
    expect(parseQuery("is:later")).toEqual([{ kind: "attribute", name: "is", op: "=", value: "later", negated: false }]);
  });

  test("folder: a folder, without slashes at the ends; quoted with spaces; folder:/ the top", () => {
    expect(parseQuery('folder:projects/ -Folder:"My stuff" folder:/')).toEqual([
      { kind: "folder", folder: "projects", negated: false },
      { kind: "folder", folder: "My stuff", negated: true },
      { kind: "folder", folder: "", negated: false },
    ]);
  });

  test("not attributes: URLs, times, empty values, names not starting with a letter", () => {
    expect(parseQuery("https://example.com 10:30 status: 1a:b").map((t) => t.kind)).toEqual(["word", "word", "word", "word"]);
  });
});

test("is:broken and is:unresolved are terms; other is: values are attributes", () => {
  expect(parseQuery("is:broken -is:Unresolved is:gone")).toEqual([
    { kind: "is", what: "broken", negated: false },
    { kind: "is", what: "unresolved", negated: true },
    { kind: "attribute", name: "is", op: "=", value: "gone", negated: false },
  ]);
});

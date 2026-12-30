import { describe, expect, test } from "bun:test";
import { hasThisNote, linkSearch, nearValue, parseNear, parseQuery, withThisNote, searchesTasks } from "./query";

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

  test("OR joins the terms beside it; a chain is one term; stray, lowercase and quoted OR are not", () => {
    const tag = (t: string, negated = false) => ({ kind: "tag" as const, tags: [t], negated });
    expect(parseQuery("is:open #garden OR #work OR -#home due<today")).toEqual([
      { kind: "is", what: "open", negated: false },
      { kind: "any", terms: [tag("garden"), tag("work"), tag("home", true)], negated: false },
      { kind: "attribute", name: "due", op: "<", value: "today", negated: false },
    ]);
    expect(parseQuery("OR #garden OR OR #work OR")).toEqual([{ kind: "any", terms: [tag("garden"), tag("work")], negated: false }]);
    expect(parseQuery(`basil or pasta "OR" -OR ORegano`)).toEqual([
      { kind: "word", text: "basil", negated: false },
      { kind: "word", text: "or", negated: false },
      { kind: "word", text: "pasta", negated: false },
      { kind: "phrase", text: "OR", negated: false },
      { kind: "word", text: "OR", negated: true },
      { kind: "word", text: "ORegano", negated: false },
    ]);
    expect(parseQuery("OR")).toEqual([]);
  });

  test("parentheses: all the terms inside as one term; one term alone is itself", () => {
    const tag = (t: string, negated = false) => ({ kind: "tag" as const, tags: [t], negated });
    const open = { kind: "is" as const, what: "open" as const, negated: false };
    expect(parseQuery("(#garden is:open) OR #work")).toEqual([
      { kind: "any", terms: [{ kind: "all", terms: [tag("garden"), open], negated: false }, tag("work")], negated: false },
    ]);
    expect(parseQuery("-(#garden is:done) (#work) -(#home) -(#a OR #b) ()")).toEqual([
      { kind: "all", terms: [tag("garden"), { kind: "is", what: "done", negated: false }], negated: true },
      tag("work"),
      tag("home", true),
      { kind: "any", terms: [tag("a"), tag("b")], negated: true },
    ]);
    // Nested, joined to a chain, glued to OR, and with quoted parentheses inside.
    expect(parseQuery(`(#a OR (#b with:"Anna (B)")) OR(#c)`)).toEqual([
      {
        kind: "any",
        terms: [
          tag("a"),
          { kind: "all", terms: [tag("b"), { kind: "attribute", name: "with", op: "=", value: "Anna (B)", negated: false }], negated: false },
          tag("c"),
        ],
        negated: false,
      },
    ]);
  });

  test("a parenthesis with nothing to close it is part of a word", () => {
    expect(parseQuery("(draft f(x) x)")).toEqual([
      { kind: "all", terms: [{ kind: "word", text: "draft", negated: false }, { kind: "word", text: "f(x)", negated: false }, { kind: "word", text: "x", negated: false }], negated: false },
    ]);
    expect(parseQuery("(draft :(")).toEqual([
      { kind: "word", text: "(draft", negated: false },
      { kind: "word", text: ":(", negated: false },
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

test("links-to: and linked-from: are terms, by name or quoted path; other link-like names are attributes", () => {
  expect(parseQuery('links-to:"Projects/Garden plan" -linked-from:Ideas Links-To:Home links:x')).toEqual([
    { kind: "links", direction: "to", target: "Projects/Garden plan", negated: false },
    { kind: "links", direction: "from", target: "Ideas", negated: true },
    { kind: "links", direction: "to", target: "Home", negated: false },
    { kind: "attribute", name: "links", op: "=", value: "x", negated: false },
  ]);
  expect(linkSearch("to", "Projects/Garden plan")).toBe('links-to:"Projects/Garden plan"');
  expect(linkSearch("from", "Work/Ideas")).toBe("linked-from:Work/Ideas");
});

test("in: is a term, by name or quoted path; compared, it is an attribute", () => {
  expect(parseQuery('in:"Projects/Garden plan" -In:Home in>2')).toEqual([
    { kind: "in", note: "Projects/Garden plan", negated: false },
    { kind: "in", note: "Home", negated: true },
    { kind: "attribute", name: "in", op: ">", value: "2", negated: false },
  ]);
});

test("this in a link term is the widget's note, filled in by the client", () => {
  expect(hasThisNote("is:open links-to:this")).toBe(true);
  expect(hasThisNote("(-linked-from:this OR #x)")).toBe(true);
  expect(hasThisNote('links-to:thisone links-to:"this" folder:this')).toBe(false);
  expect(withThisNote("is:open links-to:this (-linked-from:this OR #x)", "Projects/Garden plan")).toBe(
    'is:open links-to:"Projects/Garden plan" (-linked-from:"Projects/Garden plan" OR #x)',
  );
  expect(hasThisNote("is:open in:this")).toBe(true);
  expect(hasThisNote("in:thisone within:this")).toBe(false);
  expect(withThisNote("is:open -in:this", "Projects/Garden plan")).toBe('is:open -in:"Projects/Garden plan"');
  expect(withThisNote("links-to:thisone", "Home")).toBe("links-to:thisone");
});

test("a task search, as the server decides it: a term choosing tasks anywhere", () => {
  expect(searchesTasks("is:open due<today")).toBe(true);
  expect(searchesTasks("#garden OR is:done")).toBe(true);
  expect(searchesTasks("-is:done")).toBe(true);
  expect(searchesTasks("-(is:open #x)")).toBe(true);
  expect(searchesTasks("#garden is:note")).toBe(false);
  expect(searchesTasks("-is:task is:broken is:tagged")).toBe(false);
  expect(searchesTasks("")).toBe(false);
});

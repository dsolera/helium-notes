import { describe, expect, test } from "bun:test";
import { readFrontmatter } from "./frontmatter";

describe("frontmatter", () => {
  test("keys as attributes, values as written, on their keys' lines", () => {
    const front = readFrontmatter("---\ntitle: Garden plan\nprice: 1.50\ncreated: 2025-03-14\ndraft: true\nDue date: 2026-12-20\n---\n# Garden plan\n");
    expect(front).toEqual({
      lines: 7,
      properties: [
        { line: 1, kind: "attribute", name: "title", values: ["Garden plan"] },
        { line: 2, kind: "attribute", name: "price", values: ["1.50"] },
        { line: 3, kind: "attribute", name: "created", values: ["2025-03-14"] },
        { line: 4, kind: "attribute", name: "draft", values: ["true"] },
        { line: 5, kind: "attribute", name: "Due-date", values: ["2026-12-20"] },
      ],
      hidden: [],
    });
  });

  test("lists give one value each; empty values are left out", () => {
    const front = readFrontmatter("---\nauthors:\n  - Anna\n  - Ben\nrooms: [Kitchen, Hall]\nempty:\nnone: []\n---\n");
    expect(front?.properties).toEqual([
      { line: 1, kind: "attribute", name: "authors", values: ["Anna", "Ben"] },
      { line: 4, kind: "attribute", name: "rooms", values: ["Kitchen", "Hall"] },
    ]);
  });

  test("tags as a list or a string, with or without #; other words are hidden", () => {
    expect(readFrontmatter("---\ntags: [garden, '#Projects/Veg', 2026]\n---")?.properties).toEqual([
      { line: 1, kind: "tags", name: "tags", values: ["garden", "Projects/Veg"] },
    ]);
    const front = readFrontmatter("---\ntag: garden, work home\nTags:\n  - a b\n  - c!\n---");
    expect(front?.properties.map((p) => p.values)).toEqual([["garden", "work", "home"], ["a", "b"]]);
    expect(front?.hidden).toEqual(["c!"]);
  });

  test("nested values and keys that are not names are hidden, but kept for the search", () => {
    const front = readFrontmatter("---\nauthor:\n  name: Anna\n  city: Turin\nlinks: [{url: x}]\n'1st': one\n---");
    expect(front?.properties).toEqual([]);
    expect(front?.hidden).toEqual(["author", "name", "Anna", "city", "Turin", "links", "url", "x", "1st", "one"]);
  });

  test("empty, closed by ..., with Windows line endings", () => {
    expect(readFrontmatter("---\n---\nText")).toEqual({ lines: 2, properties: [], hidden: [] });
    expect(readFrontmatter("---\na: b\n...\nText")?.lines).toBe(3);
    expect(readFrontmatter("---\r\na: b\r\n---\r\n")?.properties).toEqual([{ line: 1, kind: "attribute", name: "a", values: ["b"] }]);
  });

  test("a mapping with errors still counts, as the parser reads it: a key being typed, a small mistake", () => {
    expect(readFrontmatter("---\ntitle: Plan\nsta\n---")?.properties).toEqual([{ line: 1, kind: "attribute", name: "title", values: ["Plan"] }]);
    expect(readFrontmatter("---\ntitle: Plan\nrooms: [Kitchen, Hall\n---")?.properties.map((p) => p.values)).toEqual([["Plan"], ["Kitchen", "Hall"]]);
    expect(readFrontmatter("---\na: b: c\n---")?.hidden).toEqual(["a", "b", "c"]);
  });

  test("none: not at the top, not closed, or not a mapping", () => {
    expect(readFrontmatter("Intro\n---\na: b\n---")).toBeNull();
    expect(readFrontmatter(" ---\na: b\n---")).toBeNull();
    expect(readFrontmatter("----\na: b\n----")).toBeNull();
    expect(readFrontmatter("---\na: b\n")).toBeNull();
    expect(readFrontmatter("---\n\nSome text\n\n---\n")).toBeNull();
    expect(readFrontmatter("---\n- a\n- b\n---")).toBeNull();
    expect(readFrontmatter("---\nSome text\n---")).toBeNull();
  });
});

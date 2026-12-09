/** The smallest change between two versions of a note, for replacing it in the editor. */
import { expect, test } from "bun:test";
import { changedRange } from "./text-diff";

const apply = (before: string, after: string) => {
  const c = changedRange(before, after);
  return c ? before.slice(0, c.from) + c.insert + before.slice(c.to) : before;
};

test("the same text is no change", () => {
  expect(changedRange("# Garden plan\n", "# Garden plan\n")).toBeNull();
  expect(changedRange("", "")).toBeNull();
});

test("only the part between the common start and end is replaced", () => {
  expect(changedRange("# Garden plan\n\n- Tomatoes\n- Basil\n", "# Garden plan\n\n- Tomatoes\n- Mint\n- Basil\n")).toEqual({
    // The common start runs into the "- " both lines begin with.
    from: 28,
    to: 28,
    insert: "Mint\n- ",
  });
  expect(changedRange("Water the roses", "Water the tulips")).toEqual({ from: 10, to: 14, insert: "tulip" });
  expect(changedRange("Buy seeds today", "Buy today")).toEqual({ from: 4, to: 10, insert: "" });
});

test("the common start and end never overlap", () => {
  expect(changedRange("aa", "aaa")).toEqual({ from: 2, to: 2, insert: "a" });
  expect(changedRange("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
  expect(changedRange("abab", "ab")).toEqual({ from: 2, to: 4, insert: "" });
});

test("applying the change gives the new text", () => {
  const pairs: [string, string][] = [
    ["", "# Projects\n"],
    ["# Projects\n", ""],
    ["one\ntwo\nthree", "one\n2\nthree"],
    ["🌱 Seeds", "🌻 Seeds"],
    ["x".repeat(50), "x".repeat(20) + "y" + "x".repeat(30)],
  ];
  for (const [a, b] of pairs) {
    expect(apply(a, b)).toBe(b);
    expect(apply(b, a)).toBe(a);
  }
});

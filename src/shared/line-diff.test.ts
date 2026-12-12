import { expect, test } from "bun:test";
import { changeCount, diffLines } from "./line-diff";

const shown = (before: string, after: string) => diffLines(before, after).map((l) => `${l.kind === "same" ? " " : l.kind === "added" ? "+" : "-"}${l.text}`);

test("the same text: every line the same; a final line break makes no empty line", () => {
  expect(shown("a\nb\n", "a\nb\n")).toEqual([" a", " b"]);
  expect(shown("", "")).toEqual([]);
});

test("lines added, removed and replaced, the removed before the added", () => {
  expect(shown("a\nb\nc\n", "a\nc\n")).toEqual([" a", "-b", " c"]);
  expect(shown("a\nc\n", "a\nb\nc\n")).toEqual([" a", "+b", " c"]);
  expect(shown("a\nb\nc\n", "a\nB\nc\n")).toEqual([" a", "-b", "+B", " c"]);
  expect(shown("", "x\ny\n")).toEqual(["+x", "+y"]);
  expect(shown("x\n", "")).toEqual(["-x"]);
});

test("the shortest edit: lines moved past others are as few as can be", () => {
  const before = "# Plan\n\n- one\n- two\n- three\n\nEnd\n";
  const after = "# Plan\n\n- two\n- three\n- one\n\nEnd\n";
  expect(changeCount(before, after)).toEqual({ added: 1, removed: 1 });
  expect(shown("a\nb\nc\nd\n", "b\nx\nd\ny\n")).toEqual(["-a", " b", "-c", "+x", " d", "+y"]);
});

test("two very different long texts stay cheap: all removed, then all added", () => {
  const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
  const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
  const started = performance.now();
  expect(changeCount(a, b)).toEqual({ added: 3000, removed: 3000 });
  expect(performance.now() - started).toBeLessThan(2000);
});

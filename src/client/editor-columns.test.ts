import { describe, expect, test } from "bun:test";
import { screenRows, type Layout } from "./editor-columns";

/**
 * A made-up screen: characters 10px wide, rows 20px tall, lines wrapped every `width` characters
 * (the last row of a line may be shorter), and `gap` px between lines, as blank-line spacing.
 */
function layout(doc: string, width: number, gap = 0): Layout & { text: (from: number, to: number) => string } {
  const rows: { from: number; to: number; top: number; last: boolean }[] = [];
  let pos = 0;
  let y = 0;
  for (const line of doc.split("\n")) {
    for (let start = 0; start === 0 || start < line.length; start += width) {
      const end = Math.min(start + width, line.length);
      rows.push({ from: pos + start, to: pos + end, top: y, last: end === line.length });
      y += 20;
    }
    pos += line.length + 1;
    y += gap;
  }
  const rowAt = (y: number) =>
    rows.reduce((best, row) => (Math.abs(row.top + 10 - y) < Math.abs(best.top + 10 - y) ? row : best));
  return {
    left: 0,
    posAtCoords({ x, y }) {
      const row = rowAt(y);
      // In a wrapped row, past its end is its last character, not the next row's start.
      const max = row.last ? row.to - row.from : Math.max(0, row.to - row.from - 1);
      return row.from + Math.min(Math.max(Math.round(x / 10), 0), max);
    },
    coordsAtPos(pos, side = 1) {
      const row = rows.find((r) => pos >= r.from && (pos < r.to || (pos === r.to && (r.last || side < 0))));
      return row ? { top: row.top, bottom: row.top + 20 } : null;
    },
    text: (from, to) => doc.slice(from, to),
  };
}

const selected = (l: ReturnType<typeof layout>, ranges: ReturnType<typeof screenRows>) => ranges.map((r) => l.text(r.from, r.to));

describe("screen rows", () => {
  test("separate lines: the same column on each", () => {
    const l = layout("alpha 1\nbravo 22\ncharlie\ndelta", 40);
    expect(selected(l, screenRows(l, { x: 10, y: 5 }, { x: 40, y: 65 }))).toEqual(["lph", "rav", "har", "elt"]);
  });

  test("one long line wrapped over rows: a selection on each row", () => {
    const doc = "the quick brown fox jumps over the lazy dog and keeps running";
    const l = layout(doc, 20);
    const ranges = screenRows(l, { x: 0, y: 5 }, { x: 30, y: 45 });
    expect(ranges).toHaveLength(3);
    expect(selected(l, ranges)).toEqual(["the", "jum", "dog"]);
  });

  test("a row shorter than the left side gets a cursor at its end", () => {
    const l = layout("alpha 1\nch\ndelta", 40);
    const ranges = screenRows(l, { x: 30, y: 5 }, { x: 50, y: 45 });
    expect(selected(l, ranges)).toEqual(["ha", "", "ta"]);
    expect(ranges[1]?.empty).toBe(true);
  });

  test("gaps between lines are crossed without taking a row twice", () => {
    const l = layout("one\ntwo\nthree", 40, 24);
    expect(selected(l, screenRows(l, { x: 0, y: 5 }, { x: 20, y: 100 }))).toEqual(["on", "tw", "th"]);
  });

  test("dragged up and to the left: the anchor's side stays the anchor", () => {
    const l = layout("alpha\nbravo", 40);
    const ranges = screenRows(l, { x: 40, y: 25 }, { x: 10, y: 5 });
    expect(selected(l, ranges)).toEqual(["lph", "rav"]);
    expect(ranges.every((r) => r.anchor > r.head)).toBe(true);
  });

  test("a click without moving is one cursor", () => {
    const l = layout("alpha", 40);
    const ranges = screenRows(l, { x: 20, y: 5 }, { x: 20, y: 5 });
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.empty).toBe(true);
  });
});

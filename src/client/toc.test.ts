import { describe, expect, test } from "bun:test";
import { belowFold, currentIndex, pinnedPlace, tocEntries, type TocHeading } from "./toc";

const heading = (level: number, text: string): TocHeading => ({ level, text, anchor: text.toLowerCase() });

describe("table of contents entries", () => {
  test("list the note's title at the outer level, the rest one in", () => {
    const entries = tocEntries([heading(1, "Plan"), heading(2, "Layout"), heading(3, "Beds"), heading(2, "Soil")]);
    expect(entries.map((e) => [e.text, e.depth, e.at])).toEqual([
      ["Plan", 0, 0],
      ["Layout", 1, 1],
      ["Beds", 2, 2],
      ["Soil", 1, 3],
    ]);
  });

  test("several # headings are all at the outer level, none a title", () => {
    const entries = tocEntries([{ ...heading(1, "Plan"), top: true }, heading(2, "A"), heading(1, "B"), heading(2, "C")]);
    expect(entries.map((e) => [e.text, e.depth])).toEqual([
      ["Plan", 0],
      ["A", 1],
      ["B", 0],
      ["C", 1],
    ]);
  });

  test("three levels besides the title", () => {
    const entries = tocEntries([heading(1, "Plan"), heading(2, "A"), heading(3, "B"), heading(4, "C"), heading(5, "D")]);
    expect(entries.map((e) => [e.text, e.depth])).toEqual([
      ["Plan", 0],
      ["A", 1],
      ["B", 2],
      ["C", 3],
    ]);
  });

  test("keep every # heading when there are several and none at the top", () => {
    const entries = tocEntries([heading(1, "One"), heading(1, "Two"), heading(2, "Two a")]);
    expect(entries.map((e) => [e.text, e.depth])).toEqual([
      ["One", 0],
      ["Two", 0],
      ["Two a", 1],
    ]);
  });

  test("indent by rank, not level, and keep three levels", () => {
    const entries = tocEntries([heading(2, "A"), heading(4, "B"), heading(5, "C"), heading(6, "D"), heading(2, "E")]);
    expect(entries.map((e) => [e.text, e.depth])).toEqual([
      ["A", 0],
      ["B", 1],
      ["C", 2],
      ["E", 0],
    ]);
  });

  test("from two headings besides the title", () => {
    expect(tocEntries([heading(1, "Plan"), heading(2, "A"), heading(2, "B")]).map((e) => e.text)).toEqual(["Plan", "A", "B"]);
    expect(tocEntries([heading(2, "A"), heading(2, "B")]).map((e) => e.text)).toEqual(["A", "B"]);
  });

  test("none for a single heading, or only the title and one", () => {
    expect(tocEntries([heading(1, "Plan"), heading(2, "A")])).toEqual([]);
    expect(tocEntries([heading(2, "A")])).toEqual([]);
    expect(tocEntries([heading(1, "Plan")])).toEqual([]);
    expect(tocEntries([])).toEqual([]);
  });
});

describe("shown when a heading is below the first screen", () => {
  test("hidden while every heading starts on the first screen, a line of it included", () => {
    expect(belowFold([100, 400, 700], 800)).toBe(false);
    expect(belowFold([100, 776], 800)).toBe(false);
    expect(belowFold([], 800)).toBe(false);
  });

  test("shown for any heading below it", () => {
    expect(belowFold([1200], 800)).toBe(true);
    expect(belowFold([100, 790], 800)).toBe(true);
  });
});

describe("the heading marked", () => {
  test("the first heading on screen, below the top bar", () => {
    expect(currentIndex([100, 400, 900], 60, 800)).toBe(0);
    expect(currentIndex([-300, 50, 300, 700], 60, 800)).toBe(2);
    expect(currentIndex([-300, 60, 300], 60, 800)).toBe(1);
  });

  test("with none on screen, the last heading above it", () => {
    expect(currentIndex([-900, -400, 900], 60, 800)).toBe(1);
    expect(currentIndex([-900, -400, -10], 60, 800)).toBe(2);
  });

  test("none above the first heading, when it is below the screen", () => {
    expect(currentIndex([900, 1200], 60, 800)).toBe(-1);
  });
});

describe("entries keep their place among all the headings", () => {
  test("`at` counts the headings left out", () => {
    const entries = tocEntries([{ ...heading(1, "Plan"), top: true }, heading(2, "A"), heading(3, "B"), heading(5, "D"), heading(6, "too deep"), heading(3, "C")]);
    expect(entries.map((e) => [e.text, e.at])).toEqual([
      ["Plan", 0],
      ["A", 1],
      ["B", 2],
      ["D", 3],
      ["C", 5],
    ]);
  });
});

describe("pinned beside the note", () => {
  test("only with 15rem or more right of the column, at most 22rem wide, 1rem from each side", () => {
    expect(pinnedPlace(1500, 1700, 16)).toBe(null);
    expect(pinnedPlace(1400, 1640, 16)).toEqual({ left: 1416, width: 208 });
    expect(pinnedPlace(1200, 1920, 16)).toEqual({ left: 1216, width: 352 });
  });
});

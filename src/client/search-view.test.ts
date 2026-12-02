import { describe, expect, test } from "bun:test";
import { searchExamples } from "./search-view";

describe("searchExamples", () => {
  test("made-up ones until the notes have their own", () => {
    expect(searchExamples(null).map(([q]) => q)).toEqual([
      "garden",
      '"raised beds"',
      "#garden",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
    ]);
  });

  test("the notes' own where they have one, the made-up ones elsewhere; tasks always", () => {
    const found = { word: "trip", phrase: '"trip planning"', tag: "#travel", attribute: null };
    expect(searchExamples(found).map(([q]) => q)).toEqual([
      "trip",
      '"trip planning"',
      "#travel",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
    ]);
  });
});

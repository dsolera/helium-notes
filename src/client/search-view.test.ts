import { describe, expect, test } from "bun:test";
import { searchExamples } from "./search-view";

describe("searchExamples", () => {
  test("made-up ones until the notes have their own", () => {
    expect(searchExamples(null).map(([q]) => q)).toEqual([
      "garden",
      "#garden",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
      "folder:projects",
    ]);
  });

  test("the notes' own where they have one, the made-up ones elsewhere; tasks always", () => {
    const found = { word: "trip", tag: "#travel", attribute: null, folder: 'folder:"My stuff"' };
    expect(searchExamples(found).map(([q]) => q)).toEqual([
      "trip",
      "#travel",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
      'folder:"My stuff"',
    ]);
  });
});

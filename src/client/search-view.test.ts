import { describe, expect, test } from "bun:test";
import { namesContaining, searchExamples } from "./search-view";

describe("searchExamples", () => {
  test("made-up ones until the notes have their own", () => {
    expect(searchExamples(null).map(([q]) => q)).toEqual([
      "garden",
      '"raised beds"',
      "#garden",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
      "#garden OR #work",
      "(#garden status:active) OR #work",
      "is:open due<=today+7 OR is:doing",
    ]);
  });

  test("the notes' own where they have one, the made-up ones elsewhere; tasks always", () => {
    const found = { word: "trip", phrase: '"trip planning"', tag: "#travel", otherTag: "#work", attribute: null };
    expect(searchExamples(found).map(([q]) => q)).toEqual([
      "trip",
      '"trip planning"',
      "#travel",
      "status:active",
      "is:open due<today",
      "is:done done>=today-7",
      "#travel OR #work",
      "(#travel status:active) OR #work",
      "is:open due<=today+7 OR is:doing",
    ]);
  });

  test("an OR of made-up tags while the notes have fewer than two", () => {
    const found = { word: null, phrase: null, tag: "#travel", otherTag: null, attribute: "with:Anna" };
    expect(searchExamples(found).slice(6).map(([q]) => q)).toEqual([
      "#garden OR #work",
      "(#garden with:Anna) OR #work",
      "is:open due<=today+7 OR is:doing",
    ]);
  });
});

describe("namesContaining, Search offline", () => {
  const paths = ["Projects/Garden plan", "Work/Plan", "Recipes/Pasta", "Plants", "Garden/Notes"];

  test("the notes whose name contains the text, ignoring case and its folder, by name then folder", () => {
    expect(namesContaining(paths, " PLAN ")).toEqual(["Projects/Garden plan", "Work/Plan", "Plants"]);
    expect(namesContaining(paths, "garden")).toEqual(["Projects/Garden plan"]);
    expect(namesContaining(paths, "xyz")).toEqual([]);
  });

  test("every note, by name, when nothing is typed", () => {
    expect(namesContaining(paths, "")).toEqual(["Projects/Garden plan", "Garden/Notes", "Recipes/Pasta", "Work/Plan", "Plants"]);
  });
});

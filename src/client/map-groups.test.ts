import { expect, test } from "bun:test";
import { groupByNote, groupNear } from "./map-groups";

test("places whose pins would overlap are one group, around the first; the others stay apart", () => {
  const at = (x: number) => ({ x, y: 0 });
  expect(groupNear([0, 10, 100, 31, 32], at)).toEqual([[0, 10, 31], [100], [32]]);
  expect(groupNear([5, 5, 5], at)).toEqual([[5, 5, 5]]);
  expect(groupNear([], at)).toEqual([]);
});

test("rows: every place of the widget's own note, one for each other note, where its first place is", () => {
  const places = ["Milan", "Home", "Milan", "Lakes", "Home", "Milan"].map((path, i) => ({ path, i }));
  expect(groupByNote(places, "Home").map((row) => row.map((p) => p.i))).toEqual([[0, 2, 5], [1], [3], [4]]);
  expect(groupByNote([], "Home")).toEqual([]);
});

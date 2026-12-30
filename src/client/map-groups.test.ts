import { expect, test } from "bun:test";
import { groupNear } from "./map-groups";

test("places whose pins would overlap are one group, around the first; the others stay apart", () => {
  const at = (x: number) => ({ x, y: 0 });
  expect(groupNear([0, 10, 100, 31, 32], at)).toEqual([[0, 10, 31], [100], [32]]);
  expect(groupNear([5, 5, 5], at)).toEqual([[5, 5, 5]]);
  expect(groupNear([], at)).toEqual([]);
});

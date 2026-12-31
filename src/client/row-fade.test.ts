import { expect, test } from "bun:test";
import { setTask } from "../shared/tasks";
import { addedLine, uniqueKeys } from "./row-fade";

test("rows alike are told apart by their order", () => {
  expect(uniqueKeys(["Milk", "Bread", "Milk"])).toEqual(["0 Milk", "0 Bread", "1 Milk"]);
});

test("the next occurrence is found where ticking put it", () => {
  const now = "2026-12-31 10:00";
  const added = (source: string, line: number) => addedLine(source, setTask(source, line, true, now)!, line);
  const water = "* [ ] Water [due: 2026-12-31] [repeat: weekly]";
  expect(added(`${water}\n* [ ] Other`, 0)).toBe(1);
  // After its sub-items, and at the end of the note.
  expect(added(`Text\n\n${water}\n  * [ ] Sub\n`, 2)).toBe(4);
  expect(added(water, 0)).toBe(1);
  // Nothing added: no repeat, or the occurrence is there already.
  expect(added("* [ ] Once [due: 2026-12-31]\n", 0)).toBeNull();
  expect(added(`${water}\n* [ ] Water [due: 2027-01-07] [repeat: weekly]\n`, 0)).toBeNull();
});

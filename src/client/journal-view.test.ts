import { expect, test } from "bun:test";
import { monthWeeks, parseMonth } from "./journal-view";

test("a month's weeks start on Monday, padded with empty days", () => {
  // November 2026 starts on a Sunday and has 30 days.
  const weeks = monthWeeks(2026, 10);
  expect(weeks).toHaveLength(6);
  expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-11-01"]);
  expect(weeks[1]![0]).toBe("2026-11-02");
  expect(weeks[5]).toEqual(["2026-11-30", null, null, null, null, null, null]);
  // February 2027 starts on a Monday and fills four weeks exactly.
  expect(monthWeeks(2027, 1).flat()).toHaveLength(28);
  expect(monthWeeks(2028, 1).flat().filter(Boolean)).toHaveLength(29);
});

test("months in the address are YYYY-MM", () => {
  expect(parseMonth("2026-11")).toEqual({ year: 2026, month: 10 });
  for (const bad of [null, "", "2026-13", "2026-00", "2026-1", "november"]) expect(parseMonth(bad)).toBeNull();
});

import { expect, test } from "bun:test";
import { defaultNoteName } from "./new-note";

test("the suggested name is the local date and time, zero-padded", () => {
  expect(defaultNoteName(new Date(2026, 0, 5, 9, 3))).toBe("2026-01-05 09.03");
  expect(defaultNoteName(new Date(2026, 10, 30, 23, 59))).toBe("2026-11-30 23.59");
});

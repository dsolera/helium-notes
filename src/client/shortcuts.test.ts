import { expect, test } from "bun:test";
import { resolveKey } from "./shortcuts";

test("single keys", () => {
  expect(resolveKey("/", false)).toBe("search");
  expect(resolveKey("?", false)).toBe("help");
  expect(resolveKey("n", false)).toBe("new");
  expect(resolveKey("e", false)).toBe("edit");
  expect(resolveKey("t", false)).toBe("today");
  for (const key of ["N", "x", "h", "Enter", "Escape"]) expect(resolveKey(key, false)).toBeNull();
});

test("g starts a sequence; its second key goes somewhere, anything else cancels it", () => {
  expect(resolveKey("g", false)).toBe("g");
  expect(resolveKey("h", true)).toBe("home");
  expect(resolveKey("j", true)).toBe("journal");
  expect(resolveKey("s", true)).toBe("search");
  // After g, the single keys do not apply: `g n` is nothing, not New note.
  for (const key of ["n", "g", "/", "x"]) expect(resolveKey(key, true)).toBeNull();
});

import { expect, test } from "bun:test";
import { asLf, usesCrlf, withEndings } from "./line-endings";

test("CRLF when at least half of the line breaks are; LF otherwise", () => {
  expect(usesCrlf("a\r\nb\r\n")).toBe(true);
  expect(usesCrlf("a\nb\n")).toBe(false);
  expect(usesCrlf("no break")).toBe(false);
  expect(usesCrlf("a\r\nb\r\nc\n")).toBe(true);
  expect(usesCrlf("a\r\nb\nc\n")).toBe(false);
  expect(usesCrlf("a\r\nb\n")).toBe(true);
});

test("a note round-trips through the editor's LF unchanged, and a mixed one takes one ending", () => {
  for (const text of ["# T\r\n\r\n- a\r\n", "# T\n\n- a\n", "x"]) expect(withEndings(asLf(text), usesCrlf(text))).toBe(text);
  const mixed = "# T\r\n\r\nWindows line\r\nUnix line\n";
  expect(withEndings(asLf(mixed), usesCrlf(mixed))).toBe("# T\r\n\r\nWindows line\r\nUnix line\r\n");
  expect(asLf("old\rMac\r\nand\n")).toBe("old\nMac\nand\n");
});

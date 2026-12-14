/** Printing: which links get their address printed after them. */
import { expect, test } from "bun:test";
import { sameAddress } from "./print";

test("a link showing its own address is not followed by it again", () => {
  expect(sameAddress("https://example.com/a", "https://example.com/a")).toBe(true);
  expect(sameAddress("example.com", "https://example.com/")).toBe(true);
  expect(sameAddress("www.example.com/caffè", "https://www.example.com/caff%C3%A8")).toBe(true);
});

test("a link with other text gets its address", () => {
  expect(sameAddress("the docs", "https://example.com/docs")).toBe(false);
  expect(sameAddress("example.com", "https://example.com/docs")).toBe(false);
});

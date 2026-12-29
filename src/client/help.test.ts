/** Finding in Help by its rows' words and common synonyms (help.ts, Requirements: 40). */
import { afterEach, expect, test } from "bun:test";
import { setLanguage } from "../shared/i18n";
import de from "../shared/i18n/de";
import { findRows } from "./help";

afterEach(() => setLanguage("en"));

test("by the syntax, what it does, and other words", () => {
  expect(findRows("==")).toEqual(["==text=="]);
  expect(findRows("mermaid")).toEqual(["```mermaid"]);
  expect(findRows("deadline")).toContain("[due: 2026-12-15]");
  expect(findRows("todo")).toContain("* [ ] task");
  expect(findRows("recurring")).toEqual(["[repeat: monthly]"]);
  expect(findRows("collapse")).toEqual(["<details>"]);
  expect(findRows("backlinks")).toContain('links-to:"Garden plan"');
  expect(findRows("barcode")).toEqual(["```qr"]);
  expect(findRows("diary")).toEqual(["t", "g j"]);
  expect(findRows("crossed out")).toContain("Ctrl+Shift+X");
  expect(findRows("zzz")).toEqual([]);
});

test("in the interface's language, without accents", () => {
  setLanguage("de", de);
  expect(findRows("tagebuch")).toEqual(["t", "g j"]);
  expect(findRows("ruckgangig")).toEqual(["Ctrl+Z, Ctrl+Shift+Z"]);
});

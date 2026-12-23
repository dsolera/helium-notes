import { expect, test } from "bun:test";
import { fenceLanguages, languagesFor } from "./code-languages";

test("each language's words: its aliases and name, without spaces, shortest first", () => {
  const byName = new Map(fenceLanguages().map((l) => [l.name, l.words]));
  expect(byName.get("JavaScript")).toEqual(["js", "node", "ecmascript", "javascript"]);
  expect(byName.get("C++")).toEqual(["c++", "cpp"]);
  expect(byName.has("MS SQL")).toBe(false);
  expect(fenceLanguages().filter((l) => l.name === "Go")).toHaveLength(1);
});

test("the languages a word being typed may name", () => {
  expect(languagesFor("JAVAS").map((l) => l.word)).toEqual(["javascript"]);
  expect(languagesFor("js")[0]).toEqual({ word: "js", name: "JavaScript", others: ["node", "ecmascript", "javascript"] });
  expect(languagesFor("ecma")).toEqual([{ word: "ecmascript", name: "JavaScript", others: ["js", "node", "javascript"] }]);
  expect(languagesFor("py")).toEqual([{ word: "python", name: "Python", others: [] }]);
});

test("languages named so first, then those with another name starting so", () => {
  const words = languagesFor("j").map((l) => l.word);
  expect(words.indexOf("java")).toBeLessThan(words.indexOf("jade"));
  expect(words.indexOf("js")).toBeLessThan(words.indexOf("jruby"));
});

test("Mermaid is among them, for diagrams (Requirements: 46)", () => {
  expect(languagesFor("mer")).toEqual([{ word: "mermaid", name: "Mermaid", others: [] }]);
});

test("qr is among them, for QR codes (Requirements: 57)", () => {
  expect(languagesFor("qr")).toEqual([{ word: "qr", name: "QR code", others: [] }]);
});

import { expect, test } from "bun:test";
import { createParser, extractNote } from "./markdown-parse";
import { calcAttribute, calcOptions, inlineCalc, inlineMathEnd, isCalcFence, isMathFence, columnDecimals } from "./math";

const md = createParser();
/** The inline tokens of a one-paragraph note, as [type, content]. */
const inline = (text: string) =>
  md
    .parse(text, {})
    .find((t) => t.type === "inline")!
    .children!.map((t) => [t.type, t.content]);
const maths = (text: string) => inline(text).filter(([type]) => type === "math_inline").map(([, c]) => c);

test("inline math follows Pandoc's rules, so amounts of money stay text", () => {
  expect(maths("Energy: $E = mc^2$.")).toEqual(["E = mc^2"]);
  expect(maths("It cost $5 and $10 then.")).toEqual([]);
  expect(maths("From $5 to $ 10")).toEqual([]);
  expect(maths("$ x$ and $x $")).toEqual([]);
  // Not followed by a digit: "$x$5" is not a formula then 5.
  expect(maths("Between $3$5 here")).toEqual([]);
  // The first dollar after the opening one closes it, or the opening one is text.
  expect(maths("It cost $5 and $10. Roots: $x = \\frac{1}{2}$.")).toEqual(["x = \\frac{1}{2}"]);
  expect(maths("$5 or $x$")).toEqual(["x"]);
  expect(maths("A \\$5 note, then $a+b$")).toEqual(["a+b"]);
  expect(maths("$\\$x$")).toEqual(["\\$x"]);
  expect(maths("Not across lines $a\nb$")).toEqual([]);
  expect(maths("$$x$$ is not inline")).toEqual([]);
  expect(maths("Twice: $a$ and $b_1$")).toEqual(["a", "b_1"]);
});

test("nothing inside inline math is formatting, a tag or an attribute", () => {
  const types = inline("See $a_1 * b_2 * c$ and $[x: 1] \\#y$").map(([t]) => t);
  expect(types).not.toContain("em_open");
  expect(types).not.toContain("attribute");
  expect(types).not.toContain("hashtag");
});

test("inlineMathEnd finds the closing dollar", () => {
  expect(inlineMathEnd("$a$", 0, 3)).toBe(2);
  expect(inlineMathEnd("$a\\$b$", 0, 6)).toBe(5);
  expect(inlineMathEnd("$ a$", 0, 4)).toBe(-1);
  expect(inlineMathEnd("a$", 0, 2)).toBe(-1);
});

test("display math: $$ lines, one line or several, no blank line inside", () => {
  const blocks = (text: string) => md.parse(text, {}).filter((t) => t.type === "math_block").map((t) => [t.content, t.map]);
  expect(blocks("$$x^2$$")).toEqual([["x^2", [0, 1]]]);
  expect(blocks("Text\n$$\n\\frac{a}{b}\n= c\n$$\nafter")).toEqual([["\\frac{a}{b}\n= c", [1, 5]]]);
  expect(blocks("$$ a +\nb $$")).toEqual([["a +\nb", [0, 2]]]);
  expect(blocks("$$\na\n\nb\n$$")).toEqual([]);
  expect(blocks("$$\nnever closed")).toEqual([]);
  expect(blocks("$$$$")).toEqual([]);
  expect(blocks("- item\n\n  $$\n  x\n  $$")).toEqual([["x", [2, 5]]]);
  expect(blocks("    $$x$$")).toEqual([]);
});

test("math in the index: its TeX, on its own lines; tags and links inside are none", () => {
  const note = extractNote(md, "# Notes\n\nArea $\\pi r^2$ here.\n\n$$\nE = mc^2\n$$\n", "Notes");
  expect(note.text.split("\n")).toEqual(["Notes", "Area \\pi r^2 here.", "E = mc^2"]);
  expect(note.textLines).toEqual([0, 2, 5]);
  expect(extractNote(md, "$#tag [[Link]]$", "Notes").tags).toEqual([]);
  expect(extractNote(md, "$#tag [[Link]]$", "Notes").links).toEqual([]);
});

test("fences, inline calculations and their options", () => {
  expect(isMathFence("math")).toBe(true);
  expect(isMathFence("Math x")).toBe(true);
  expect(isMathFence("mathml")).toBe(false);
  expect(isCalcFence("calc precision=2")).toBe(true);
  expect(isCalcFence("calculator")).toBe(false);
  expect(calcOptions("calc precision=2").precision).toBe(2);
  expect(calcOptions("calc").precision).toBeNull();
  expect(calcOptions("calc precision=99").precision).toBeNull();
  expect(inlineCalc("=total")).toBe("total");
  expect(inlineCalc("= round(a, 2) ")).toBe("round(a, 2)");
  expect(inlineCalc("=")).toBeNull();
  expect(inlineCalc("a = b")).toBeNull();
});

test("only numeric attributes with a name that is an identifier are calc variables", () => {
  expect(calcAttribute("servings", "4")).toEqual(["servings", 4]);
  expect(calcAttribute("rate", " -2.5e3 ")).toEqual(["rate", -2500]);
  expect(calcAttribute("servings", "four")).toBeNull();
  expect(calcAttribute("due", "2026-12-13")).toBeNull();
  expect(calcAttribute("weight", "4 kg")).toBeNull();
  expect(calcAttribute("pick-up", "4")).toBeNull();
  expect(calcAttribute("città", "4")).toBeNull();
});

test("a table column's decimals: 0 to 15", () => {
  expect(["2", " 0 ", "15"].map((v) => columnDecimals("decimals", v))).toEqual([2, 0, 15]);
  expect(["16", "2.5", "-1", "two", ""].map((v) => columnDecimals("decimals", v))).toEqual([null, null, null, null, null]);
  expect(columnDecimals("servings", "2")).toBeNull();
});

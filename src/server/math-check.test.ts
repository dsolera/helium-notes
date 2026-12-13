import { expect, test } from "bun:test";
import { checkMath } from "./math-check";

test("good math, calculations and notes without any: nothing to say", async () => {
  const text = "# Plan\n\nArea $\\pi r^2$, cost $5 and $10.\n\n$$\n\\frac{a}{b}\n$$\n\n```math\n\\sqrt{2}\n```\n\n```calc\na = 2\nb = a * unknown\n```\n";
  expect(await checkMath(text)).toEqual([]);
  expect(await checkMath("# Just a note\n")).toEqual([]);
});

test("each formula and calculation line that cannot be read, by its line", async () => {
  const text = ["# Plan", "", "Bad $\\frac{a$ here,", "and $\\nope{x}$.", "", "$$", "\\left( x", "$$", "", "```calc", "a = 2", "b = (a", "```"].join("\n");
  const warnings = await checkMath(text);
  expect(warnings).toHaveLength(4);
  expect(warnings[0]).toMatch(/^Formula at line 3: /);
  expect(warnings[1]).toMatch(/^Formula at line 4: .*\\nope/);
  expect(warnings[2]).toMatch(/^Formula at line 6: /);
  expect(warnings[3]).toBe("Calculation at line 12: Parenthesis ) expected (char 7)");
});

test("macros defined in a note hold for the formulas after", async () => {
  expect(await checkMath("$\\def\\R{\\mathbb{R}}$ and $x \\in \\R$")).toEqual([]);
});

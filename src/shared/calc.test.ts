import { expect, test } from "bun:test";
import { calcScope, evaluateBlock, evaluateInline, formatValue, parseErrors } from "./calc";

const results = (source: string, precision: number | null = null, scope = calcScope()) =>
  evaluateBlock(source, scope, precision).map((l) => [l.kind, l.result, l.comment, l.error]);

test("lines in turn, variables kept; a number given to a variable shows no result", () => {
  const scope = calcScope();
  const lines = evaluateBlock("price = 12.50\nqty = 3\n\n# Totals\nsubtotal = price * qty\ntotal = subtotal * (1 + 22%)   # with VAT\n", scope);
  expect(lines.map((l) => [l.kind, l.result, l.comment, l.error])).toEqual([
    ["expression", null, "", null],
    ["expression", null, "", null],
    ["blank", null, "", null],
    ["comment", null, "Totals", null],
    ["expression", "37.5", "", null],
    ["expression", "45.75", "with VAT", null],
  ]);
  expect(scope.get("total")).toBe(45.75);
  expect(lines[4]!.tex).toBe("\\mathrm{subtotal}=\\mathrm{price}\\cdot\\mathrm{qty}");
});

test("units and conversions, functions, rounding, and 0.1 + 0.2", () => {
  expect(results("d = 42 km\nd / 3.5 h to km/h\nf(x) = x^2\nf(3)\n0.1 + 0.2")).toEqual([
    ["expression", null, "", null],
    ["expression", "12 km / h", "", null],
    ["expression", null, "", null],
    ["expression", "9", "", null],
    ["expression", "0.3", "", null],
  ]);
  expect(results("1/3\n2 km / 3", 2).map((r) => r[1])).toEqual(["0.33", "0.67 km"]);
  expect(formatValue(2 / 3)).toBe("0.666666666667");
});

test("an error stays on its line; the next lines go on", () => {
  const lines = evaluateBlock("a = (1\nb = c + 1\nd = 2 * 3", calcScope());
  expect(lines[0]!.error).toMatch(/Parenthesis \) expected/);
  expect(lines[0]!.tex).toBeNull();
  expect(lines[1]!.error).toBe("Undefined symbol c");
  expect(lines[1]!.tex).not.toBeNull();
  expect(lines[2]!.result).toBe("6");
});

test("numeric attributes are variables; the note's own lines win", () => {
  const scope = calcScope([["servings", 4]]);
  expect(results("flour = 125 g * servings / 2", null, scope)[0]![1]).toBe("250 g");
  evaluateBlock("servings = 6", scope);
  expect(evaluateInline("servings * 2", scope)).toBe("12");
});

test("inline values use the variables without changing them", () => {
  const scope = calcScope();
  evaluateBlock("total = 45.75", scope);
  expect(evaluateInline("round(total * 1.1, 2)", scope)).toBe("50.33");
  expect(() => evaluateInline("x = 3", scope)).not.toThrow();
  expect(scope.has("x")).toBe(false);
  expect(() => evaluateInline("nope + 1", scope)).toThrow("Undefined symbol nope");
});

test("functions that change the parser are refused", () => {
  for (const line of ['import({a: 1})', 'createUnit("foo")', 'evaluate("1+1")', 'parse("1")', 'simplify("x+x")']) {
    const [l] = evaluateBlock(line, calcScope());
    expect(l!.error).toMatch(/is not available/);
  }
  expect(() => evaluateInline('evaluate("2")', calcScope())).toThrow(/is not available/);
});

test("TeX: names of several letters upright, one letter with an index as a subscript, percentages as written", () => {
  const tex = (line: string) => evaluateBlock(line, calcScope([["a", 1]]))[0]!.tex;
  expect(tex("total_vat = 2")).toBe("\\mathrm{total\\_vat}=2");
  expect(tex("x_1 = 2")).toBe("x_{1}=2");
  expect(tex("pi * 2")).toBe("\\pi\\cdot2");
  // Percentages as written, though mathjs reads a + 22% as a + a * 22%.
  expect(tex("a * (1 + 22%)")).toBe(" a\\cdot\\left(1+22\\%\\right)");
  expect(tex("100 - 5%")).toBe("100-5\\%");
  expect(tex("50 * 10%")).toBe("50\\cdot10\\%");
});

test("the server's check: lines that cannot be parsed, from 0, comments and blanks skipped", () => {
  expect(parseErrors("a = (1\n# (not code\n\nb = c + 1\nd = 2 +")).toEqual([
    [0, "Parenthesis ) expected (char 7)"],
    [4, expect.stringMatching(/Unexpected end of expression/)],
  ]);
  expect(parseErrors("x".repeat(1001))[0]![1]).toMatch(/Longer than 1000/);
});

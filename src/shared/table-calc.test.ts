import { describe, expect, test } from "bun:test";
import { calcScope, evaluateInline, type CalcScope } from "./calc";
import { inlineCalc } from "./math";
import { TableCalc } from "./table-calc";

/** A table from rows of cells, the header first; `=…` is a calculation, `a|b` two in one cell. */
function table(rows: string[][], scope: CalcScope = calcScope()): TableCalc {
  return new TableCalc(
    rows.map((cells) => cells.map((text) => ({ text, calculations: text.split("|").flatMap((part) => inlineCalc(part) ?? []) }))),
    scope,
  );
}

/** What each cell with a calculation shows, by address. */
function values(rows: string[][], scope?: CalcScope): Record<string, string> {
  const calc = table(rows, scope);
  calc.evaluate();
  const out: Record<string, string> = {};
  rows.forEach((cells, row) =>
    cells.forEach((text, column) => {
      if (!text.startsWith("=")) return;
      const result = calc.result(row, column);
      out[calc.address(row, column) ?? "header"] = "value" in result ? result.value : `! ${result.error}`;
    }),
  );
  return out;
}

describe("cells", () => {
  test("by address, row 1 the first under the header, in any order", () => {
    expect(
      values([
        ["Item", "Qty", "Price", "Total"],
        ["Seeds", "3", "2.50", "=B1*C1"],
        ["Pots", "10", "1.20", "=B2*C2"],
        ["Total", "", "", "=sum(D1:D2)"],
      ]),
    ).toEqual({ D1: "7.5", D2: "12", D3: "19.5" });
    expect(values([["A"], ["=A2*2"], ["=A3+1"], ["4"]])).toEqual({ A1: "10", A2: "5" });
  });

  test("a range is its cells, not the numbers from the first's value to the last's", () => {
    expect(values([["A"], ["10"], ["20"], ["=sum(A1:A2)"], ["=sum(A2:A1)"]])).toEqual({ A3: "30", A4: "30" });
    expect(values([["A", "B", "C"], ["1", "2", "=sum(A1:B2)"], ["3", "4", "=mean(A1:B2)"]])).toEqual({ C1: "10", C2: "2.5" });
  });

  test("above: the numbers above, text and empty cells left out", () => {
    expect(values([["Cost"], ["5"], ["free"], [""], ["2.5"], ["=sum(above)"]])).toEqual({ A5: "7.5" });
    expect(values([["=sum(above)"], ["=sum(above)"]])).toEqual({ header: "0", A1: "0" });
    expect(values([["Cost"], ["5"], ["7"], ["=count(above)"], ["=max(A1:A2)"]])).toEqual({ A3: "2", A4: "7" });
  });

  test("currency signs, percentages and units", () => {
    expect(values([["A", "B"], ["€ 12.50", "=A1*2"], ["-$3", "=A2"], ["10%", "=200*A3"], ["125 g", "=A4*2"], ["1 kg", "=sum(A4:A5)"]])).toEqual({
      B1: "25",
      B2: "-3",
      B3: "20",
      B4: "250 g",
      B5: "1.125 kg",
    });
  });

  test("an empty cell is 0, text an error unless in a range", () => {
    expect(values([["A", "B"], ["", "=A1+1"], ["Seeds", "=A2+1"]])).toEqual({ B1: "1", B2: "! A2 holds text, not a number" });
  });

  test("a number written with commas is refused, in a range too, never left out of a sum", () => {
    const refused = "! A1: 12,50 cannot be read as a number: write it as 1234.50";
    expect(values([["A", "B"], ["12,50", "=A1"], ["3", "=sum(A1:A2)"]])).toEqual({ B1: refused, B2: refused });
  });

  test("errors: of another cell with its address, a loop, outside the table, deleted", () => {
    expect(values([["A", "B"], ["=nope", "=A1*2"], ["=B2", "=A2"], ["=sum(A1:A9)", "=C1"], ["=deleted+1", "=(1"]])).toEqual({
      A1: "! Undefined symbol nope",
      B1: "! A1: Undefined symbol nope",
      A2: "! Needs its own value",
      B2: "! A2: Needs its own value",
      A3: "! The table has no cell A9",
      B3: "! Undefined symbol C1",
      A4: "! Uses a cell that was deleted",
      B4: "! Parenthesis ) expected (char 3)",
    });
    expect(values([["A"], ["1"], ["=sum(A1:A2)"]])).toEqual({ A2: "! Needs its own value" });
  });

  test("a cell with several calculations cannot be read", () => {
    const calc = table([["A", "B"], ["=1|=2", "=A1"]]);
    calc.evaluate();
    expect(calc.result(1, 0, 1)).toEqual({ value: "2" });
    expect(calc.result(1, 1)).toEqual({ error: "A1 holds several calculations" });
  });
});

describe("names", () => {
  test("given in a cell, for the table's others and the note", () => {
    const scope = calcScope([["vat", 0.1]]);
    expect(values([["A", "B"], ["10", "=total*vat"], ["=total = sum(above)", ""]], scope)).toEqual({ B1: "1", A2: "10" });
    expect(evaluateInline("total * 2", scope)).toBe("20");
  });

  test("the note's variables; a cell of the table before one with its name, one it has not after", () => {
    const scope = calcScope([
      ["A1", 100],
      ["Q1", 7],
    ]);
    expect(values([["A", "B"], ["2", "=A1+Q1"]], scope)).toEqual({ B1: "9" });
  });

  test("a name given again reads the note's own", () => {
    expect(values([["A"], ["=x = x + 1"]], calcScope([["x", 1]]))).toEqual({ A1: "2" });
  });

  test("not a cell's address, nor above", () => {
    expect(values([["A"], ["=A1 = 3"], ["=above = 3"], ["=B7 = 3"]])).toEqual({ A1: "! A1 cannot be used as a name here", A2: "! above cannot be used as a name here", A3: "3" });
  });

  test("a name that comes later: tried again, what has a value kept", () => {
    const scope = calcScope([["rate", 2]]);
    const calc = table([["A"], ["=rate * 3"], ["=late + 1"]], scope);
    expect(calc.evaluate()).toBe(true);
    expect(calc.evaluate()).toBe(false);
    scope.set("rate", 5).set("late", 1);
    expect(calc.evaluate()).toBe(true);
    expect([calc.result(1, 0), calc.result(2, 0)]).toEqual([{ value: "6" }, { value: "2" }]);
  });
});

describe("decimals", () => {
  const rows = [["Qty", "Total"], ["3", "=A1*2.5"], ["10", "=A2*1.2 g"], ["=sum(above)", "=total = B1*2/3"]];
  const calcOf = (scope: CalcScope) =>
    new TableCalc(
      rows.map((cells) => cells.map((text) => ({ text, calculations: [inlineCalc(text) ?? []].flat() }))),
      scope,
      [null, 2],
    );

  test("only that column's results, their values kept whole", () => {
    const scope = calcScope();
    const calc = calcOf(scope);
    calc.evaluate();
    expect([calc.result(1, 1), calc.result(2, 1), calc.result(3, 0), calc.result(3, 1)]).toEqual([{ value: "7.50" }, { value: "12.00 g" }, { value: "13" }, { value: "5.00" }]);
    expect(scope.get("total")).toBe(5);
  });

  test("of a name used alone, unless the note gives it another value", () => {
    const scope = calcScope();
    const calc = calcOf(scope);
    calc.evaluate();
    expect(calc.decimalsOf("total")).toBe(2);
    expect(evaluateInline("total", scope, calc.decimalsOf("total"))).toBe("5.00");
    expect(calc.decimalsOf("total * 2")).toBeNull();
    expect(calc.decimalsOf("other")).toBeNull();
    scope.set("total", 9);
    expect(calc.decimalsOf("total")).toBeNull();
  });
});

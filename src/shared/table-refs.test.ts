import { expect, test } from "bun:test";
import { cellName, columnName, hasCalculation, parseCell, shiftReferences, type CellShift } from "./table-refs";

test("addresses", () => {
  expect([0, 25, 26, 51, 52].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA"]);
  for (const name of ["A1", "Z9", "AA10", "AZ123"]) expect(cellName(parseCell(name)!)).toBe(name);
  for (const name of ["a1", "A0", "A", "A01", "ABC1", "A1b"]) expect(parseCell(name)).toBeNull();
});

test("calculations are inline code starting with =", () => {
  expect(hasCalculation(" `=A1` €")).toBe(true);
  expect(hasCalculation("``=A1``")).toBe(true);
  expect(hasCalculation("=A1 and `A1`")).toBe(false);
});

const size = { column: 4, row: 5 };
const shift = (expression: string, s: CellShift) => shiftReferences(`x \`=${expression}\` A1`, size, s).slice(4, -4);
const insertAt = (at: number): CellShift => ({ row: (n) => (n >= at ? n + 1 : n) });
const remove = (gone: number): CellShift => ({ row: (n) => (n === gone ? null : n > gone ? n - 1 : n) });

test("a row added: references follow their cells, a range grows", () => {
  expect(shift("A1+B3*C5", insertAt(3))).toBe("A1+B4*C6");
  expect(shift("sum(B1:B4)", insertAt(3))).toBe("sum(B1:B5)");
  expect(shift("sum(B1 : B2)", insertAt(3))).toBe("sum(B1 : B2)");
});

test("a row deleted: a range shrinks, a reference to it says so", () => {
  expect(shift("A3+B4", remove(3))).toBe("deleted+B3");
  expect(shift("sum(B1:B3)", remove(3))).toBe("sum(B1:B2)");
  expect(shift("sum(B3:B3)", remove(3))).toBe("sum(deleted)");
});

test("columns", () => {
  expect(shift("B1*C1", { column: (n) => (n >= 1 ? n + 1 : n) })).toBe("C1*D1");
  expect(shift("sum(A1:C1)", { column: (n) => (n === 2 ? null : n) })).toBe("sum(A1:B1)");
});

test("rows changing places: references follow; a range only as a whole", () => {
  const swap = (a: number, b: number): CellShift => ({ move: true, row: (n) => (n === a ? b : n === b ? a : n) });
  expect(shift("A1+A2", swap(1, 2))).toBe("A2+A1");
  expect(shift("sum(A1:A3)", swap(1, 2))).toBe("sum(A1:A3)");
  expect(shift("sum(A1:A3)", swap(3, 4))).toBe("sum(A1:A3)");
  expect(shift("sum(A3:A3)", swap(3, 4))).toBe("sum(A4:A4)");
});

test("left alone: cells the table has not, longer names, functions, strings", () => {
  const all = insertAt(1);
  expect(shift('Q1 + A9 + xA1 + A1b + A1(2) + "A1"', all)).toBe('Q1 + A9 + xA1 + A1b + A1(2) + "A1"');
});

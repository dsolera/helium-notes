/**
 * References to the cells of a table in its calculations (Requirements: 48): `C4` is the third
 * column, fourth row under the header; `C1:C4` a range. Capitals only. Without mathjs, so the
 * editor (editor-table.ts) can keep references right as rows and columns come and go; table-calc.ts
 * works them out.
 */

/** A cell: its column from 0, its row from 1, the first under the header. */
export interface CellRef {
  column: number;
  row: number;
}

/** What a reference to a deleted cell becomes: an error where it is used, never another cell. */
export const DELETED = "deleted";

/** A column's letters: A to Z, then AA. */
export function columnName(column: number): string {
  return column < 26 ? String.fromCharCode(65 + column) : columnName(Math.floor(column / 26) - 1) + columnName(column % 26);
}

export const cellName = (ref: CellRef): string => columnName(ref.column) + ref.row;

/** The cell a name stands for, or null: whether the table has it is for the caller to see. */
export function parseCell(name: string): CellRef | null {
  const m = /^([A-Z]{1,2})([1-9]\d{0,3})$/.exec(name);
  if (!m) return null;
  let column = 0;
  for (const letter of m[1]!) column = column * 26 + letter.charCodeAt(0) - 64;
  return { column: column - 1, row: Number(m[2]) };
}

/** How rows or columns changed: where each one went, or null when deleted. */
export interface CellShift {
  row?: (row: number) => number | null;
  column?: (column: number) => number | null;
  /** They changed places: a range follows only when its cells are still next to each other. */
  move?: boolean;
}

const same = (n: number) => n;

/** The first and last of a range's rows or columns after a change, or null when all were deleted. */
function span(a: number, b: number, to: (n: number) => number | null, move: boolean): [number, number] | null {
  const [from, last] = [Math.min(a, b), Math.max(a, b)];
  const found: number[] = [];
  for (let n = from; n <= last; n++) {
    const now = to(n);
    if (now !== null) found.push(now);
  }
  if (!found.length) return null;
  const [low, high] = [Math.min(...found), Math.max(...found)];
  return move && high - low >= found.length ? [from, last] : [low, high];
}

/** An expression's strings, left alone, and its cells and ranges. */
const REFS = /"(?:[^"\\]|\\.)*"|(?<![\w.])([A-Z]{1,2}[1-9]\d{0,3})(?:(\s*:\s*)([A-Z]{1,2}[1-9]\d{0,3}))?(?![\w(])/g;

function shiftExpression(expression: string, size: CellRef, shift: CellShift): string {
  const row = shift.row ?? same;
  const column = shift.column ?? same;
  const inside = (ref: CellRef | null): ref is CellRef => ref !== null && ref.column < size.column && ref.row <= size.row;
  return expression.replace(REFS, (written: string, first?: string, colon?: string, second?: string) => {
    if (!first) return written;
    const a = parseCell(first);
    // Not a cell of this table: a variable of the note with such a name, or a mistake.
    if (!inside(a)) return written;
    if (!second) {
      const to = { column: column(a.column), row: row(a.row) };
      return to.column === null || to.row === null ? DELETED : cellName(to as CellRef);
    }
    const b = parseCell(second);
    if (!inside(b)) return written;
    const columns = span(a.column, b.column, column, shift.move ?? false);
    const rows = span(a.row, b.row, row, shift.move ?? false);
    if (!columns || !rows) return DELETED;
    const unchanged =
      columns[0] === Math.min(a.column, b.column) && columns[1] === Math.max(a.column, b.column) && rows[0] === Math.min(a.row, b.row) && rows[1] === Math.max(a.row, b.row);
    return unchanged ? written : cellName({ column: columns[0], row: rows[0] }) + colon + cellName({ column: columns[1], row: rows[1] });
  });
}

/** Inline code that is a calculation: its backticks, and what is between them. */
const CALCULATION = /(?<!`)(`+)(?!`)( ?=.*?[^`])\1(?!`)/g;

/** Whether a line or cell of a table, as Markdown, holds a calculation. */
export const hasCalculation = (text: string): boolean => text.search(CALCULATION) >= 0;

/**
 * A line or cell of a table, as Markdown, its calculations' references following a change of the
 * table's rows or columns. `size` is the table before it: its columns and rows under the header.
 */
export function shiftReferences(text: string, size: CellRef, shift: CellShift): string {
  return text.replace(CALCULATION, (_, ticks: string, code: string) => ticks + shiftExpression(code, size, shift) + ticks);
}

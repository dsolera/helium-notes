/**
 * Editing GFM tables (decisions.md, "Table editing"): the table controls of the computer's
 * toolbar, and Tab, Enter and Alt+↑/↓ inside a table on any device. Pure functions from an editor
 * state to a transaction, like editor-commands.ts, tested without a browser (editor-table.test.ts).
 *
 * The table is found in the syntax tree (a `Table` node); its rows are split into cells here, on
 * the pipes that are not escaped, as GFM does (a pipe in inline code splits a cell too). Every
 * command keeps the cells' text and padding as written: only Tidy lines the pipes up. One that adds,
 * deletes or moves rows or columns keeps the references of the table's calculations (`=B1*C1`) on
 * the same cells (table-refs.ts).
 */
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";
import { cellName, hasCalculation, shiftReferences, type CellRef, type CellShift } from "../shared/table-refs";
import { changedRange } from "./text-diff";

/** A column's alignment, from the delimiter row: `:--`, `:-:`, `--:`, or none (`---`). */
export type Align = "left" | "center" | "right" | null;

/** A row as written: what comes before it (indent, `>`), its pipes at either end, and its cells with their spaces. */
interface Row {
  prefix: string;
  lead: boolean;
  trail: boolean;
  cells: string[];
}

interface Table {
  /** The start of its first line, and the end of its last, in the document. */
  from: number;
  to: number;
  /** The header (0), the delimiter row (1), then the body. */
  rows: Row[];
  /** The cursor's row and column. */
  row: number;
  column: number;
  /** The cursor's offset in its line. */
  offset: number;
}

/** Indentation and quote markers before a row. */
const PREFIX = /^(\s*(?:>\s*)*)/;

/** The positions of the pipes in `text` that are not escaped with a backslash. */
function pipes(text: string): number[] {
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "|") at.push(i);
  }
  return at;
}

/** A line of a table as a row, and where each of its cells starts in the line. */
function parseRow(text: string): { row: Row; starts: number[] } {
  const prefix = PREFIX.exec(text)![1]!;
  const rest = text.slice(prefix.length).trimEnd();
  const at = pipes(rest);
  const lead = at[0] === 0;
  const trail = at.length > (lead ? 1 : 0) && at[at.length - 1] === rest.length - 1;
  const bounds = [-1, ...at, rest.length];
  let cells: string[] = [];
  let starts: number[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    cells.push(rest.slice(bounds[i]! + 1, bounds[i + 1]));
    starts.push(prefix.length + bounds[i]! + 1);
  }
  const first = lead ? 1 : 0;
  const end = trail ? cells.length - 1 : cells.length;
  cells = cells.slice(first, end);
  starts = starts.slice(first, end);
  return { row: { prefix, lead, trail, cells }, starts };
}

/** A row written back as a line. */
function rowText(row: Row): string {
  return row.prefix + (row.lead ? "|" : "") + row.cells.join("|") + (row.trail ? "|" : "");
}

/** The `Table` node at `pos`, looking on both sides of it (a cursor at the start or end of a row). */
function tableNode(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  const tree = ensureSyntaxTree(state, line.to, 50) ?? syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === "Table") return node;
    }
  }
  return null;
}

/** The table the main selection's head is in, or null. */
function tableAtCursor(state: EditorState): Table | null {
  const head = state.selection.main.head;
  const node = tableNode(state, head);
  if (!node) return null;
  const first = state.doc.lineAt(node.from);
  const last = state.doc.lineAt(node.to);
  const cursorLine = state.doc.lineAt(head);
  const rows: Row[] = [];
  let column = 0;
  for (let n = first.number; n <= last.number; n++) {
    const line = state.doc.line(n);
    const { row, starts } = parseRow(line.text);
    rows.push(row);
    if (n === cursorLine.number) {
      const offset = head - line.from;
      column = Math.max(0, starts.findLastIndex((start) => start <= offset));
    }
  }
  if (rows.length < 2) return null;
  return { from: first.from, to: last.to, rows, row: cursorLine.number - first.number, column, offset: head - cursorLine.from };
}

/** The number of columns: the header's cells. */
const columns = (table: Table) => table.rows[0]!.cells.length;

/** The table's size as its calculations see it: its columns, and its rows under the header. */
const sizeOf = (table: Table): CellRef => ({ column: columns(table), row: table.rows.length - 2 });

/** The table's rows, the references in their calculations following a change of rows or columns. */
function shifted(table: Table, shift: CellShift): Row[] {
  const size = sizeOf(table);
  return table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => shiftReferences(cell, size, shift)) }));
}

/** The address of the cursor's cell (`C4`) in a table with a calculation; null in the header, and elsewhere. */
export function cellAtCursor(state: EditorState): string | null {
  const table = tableAtCursor(state);
  if (!table || table.row < 2 || table.column >= columns(table)) return null;
  return table.rows.some((row) => row.cells.some(hasCalculation)) ? cellName({ column: table.column, row: table.row - 1 }) : null;
}

/** A column's alignment, from its cell in the delimiter row. */
function alignOf(cell: string | undefined): Align {
  const core = (cell ?? "").trim();
  const left = core.startsWith(":");
  const right = core.length > 1 && core.endsWith(":");
  return left && right ? "center" : left ? "left" : right ? "right" : null;
}

/** Where the cursor is, for the toolbar: in a table or not, and its column's alignment. */
export interface TableContext {
  align: Align;
}

/** The table the cursor is in, for the toolbar, or null. */
export function tableContext(state: EditorState): TableContext | null {
  const table = tableAtCursor(state);
  return table ? { align: alignOf(table.rows[1]!.cells[table.column]) } : null;
}

/**
 * Where a cursor or selection goes in a rewritten table: in row `row`, column `column`, either
 * selecting the cell's text (`select`), at its start, or at `offset` into its text.
 */
interface Target {
  row: number;
  column: number;
  select?: boolean;
  offset?: number;
}

/**
 * The transaction that writes `rows` in place of the table, changing only what differs, with the
 * cursor at `target`.
 */
function rewrite(state: EditorState, table: Table, rows: Row[], target: Target): TransactionSpec {
  const lines = rows.map(rowText);
  const text = lines.join(state.lineBreak);
  let lineStart = table.from;
  for (let i = 0; i < target.row; i++) lineStart += lines[i]!.length + state.lineBreak.length;
  const row = rows[target.row]!;
  const column = Math.min(target.column, row.cells.length - 1);
  let cellStart = lineStart + row.prefix.length + (row.lead ? 1 : 0);
  for (let i = 0; i < column; i++) cellStart += row.cells[i]!.length + 1;
  const cell = row.cells[column] ?? "";
  const content = cell.trim();
  const start = content ? cellStart + cell.indexOf(content) : cellStart + Math.min(1, cell.length);
  const selection =
    target.select && content
      ? EditorSelection.range(start, start + content.length)
      : EditorSelection.cursor(start + Math.min(target.offset ?? 0, content.length));
  const change = changedRange(state.sliceDoc(table.from, table.to), text);
  return {
    changes: change ? { from: table.from + change.from, to: table.from + change.to, insert: change.insert } : [],
    selection,
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** The cells of `row`, with empty ones added up to `count`. */
function padded(row: Row, count: number, blank = "  "): Row {
  const cells = [...row.cells];
  while (cells.length < count) cells.push(blank);
  return { ...row, cells };
}

/** An empty row shaped like `like`: the same cells, as wide, so a tidy table stays lined up. */
function emptyRow(like: Row, count: number): Row {
  const cells = Array.from({ length: count }, (_, i) => " ".repeat(Math.max(1, like.cells[i]?.length ?? 2)));
  return { ...like, cells };
}

/** An empty table, two columns and a row, with the cursor in its first header cell; on a line of its own, blank lines around it. */
export function insertTable(state: EditorState): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head);
  const nl = state.lineBreak;
  const table = ["|  |  |", "| --- | --- |", "|  |  |"].join(nl);
  const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
  const after = next?.text.trim() ? nl : "";
  if (!line.text.trim()) {
    const previous = line.number > 1 ? state.doc.line(line.number - 1) : null;
    const before = previous?.text.trim() ? nl : "";
    return {
      changes: { from: line.from, to: line.to, insert: before + table + after },
      selection: EditorSelection.cursor(line.from + before.length + 2),
      scrollIntoView: true,
      userEvent: "input",
    };
  }
  return {
    changes: { from: line.to, insert: nl + nl + table + after },
    selection: EditorSelection.cursor(line.to + 2 * nl.length + 2),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** A new row above or below the cursor's, the cursor in it, in the same column or in `column`. Never above the header; below it means the first body row. */
export function addRow(state: EditorState, below: boolean, column?: number): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table) return null;
  if (!below && table.row <= 1) return null;
  const at = table.row <= 1 ? 2 : below ? table.row + 1 : table.row;
  const like = table.rows[table.row <= 1 ? 0 : table.row]!;
  // The new row's number, as calculations count them, is `at - 1`.
  const rows = shifted(table, { row: (n) => (n >= at - 1 ? n + 1 : n) });
  rows.splice(at, 0, emptyRow(like, columns(table)));
  return rewrite(state, table, rows, { row: at, column: column ?? table.column });
}

/** Deletes the cursor's row; not the header or the delimiter row. The cursor goes to the row that takes its place. */
export function deleteRow(state: EditorState): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table || table.row <= 1) return null;
  const gone = table.row - 1;
  const rows = shifted(table, { row: (n) => (n === gone ? null : n > gone ? n - 1 : n) }).filter((_, i) => i !== table.row);
  const row = table.row < rows.length ? table.row : table.row - 1;
  return rewrite(state, table, rows, { row: row === 1 ? 0 : row, column: table.column });
}

/** A new column left or right of the cursor's, the cursor in it. */
export function addColumn(state: EditorState, right: boolean): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table) return null;
  const at = right ? table.column + 1 : table.column;
  const rows = shifted(table, { column: (n) => (n >= at ? n + 1 : n) }).map((row, i) => {
    if (row.cells.length < at) return row;
    const cells = [...row.cells];
    cells.splice(at, 0, i === 1 ? " --- " : "  ");
    return { ...row, cells };
  });
  return rewrite(state, table, rows, { row: table.row, column: at });
}

/**
 * Deletes the cursor's column, unless it is the only one. A table left with one column gets the
 * outer pipes on every row: without them, a single cell is not a table.
 */
export function deleteColumn(state: EditorState): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table || columns(table) <= 1) return null;
  const one = columns(table) === 2;
  const gone = table.column;
  const rows = shifted(table, { column: (n) => (n === gone ? null : n > gone ? n - 1 : n) }).map((row) => ({
    ...row,
    lead: row.lead || one,
    trail: row.trail || one,
    cells: row.cells.filter((_, i) => i !== table.column),
  }));
  return rewrite(state, table, rows, { row: table.row, column: Math.min(table.column, columns(table) - 2) });
}

const NEXT_ALIGN: Record<string, Align> = { none: "left", left: "center", center: "right", right: null };

/** A delimiter cell's dashes for `align`, `width` characters long (at least one dash). */
function delimiter(align: Align, width: number): string {
  const colons = align === "center" ? 2 : align ? 1 : 0;
  const dashes = "-".repeat(Math.max(1, width - colons));
  return (align === "left" || align === "center" ? ":" : "") + dashes + (align === "right" || align === "center" ? ":" : "");
}

/**
 * The cursor's column aligned the next way: none, left, centre, right, none. The delimiter cell
 * keeps its width where it can, so a tidy table stays lined up.
 */
export function cycleAlign(state: EditorState): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table) return null;
  const rows = [...table.rows];
  const row = padded(rows[1]!, table.column + 1, " --- ");
  const cell = row.cells[table.column]!;
  const core = cell.trim();
  const next = NEXT_ALIGN[alignOf(cell) ?? "none"]!;
  row.cells[table.column] = cell.replace(core, delimiter(next, core.length));
  rows[1] = row;
  const lines = rows.map(rowText);
  const change = changedRange(state.sliceDoc(table.from, table.to), lines.join(state.lineBreak));
  if (!change) return null;
  const changes = state.changes({ from: table.from + change.from, to: table.from + change.to, insert: change.insert });
  return { changes, selection: state.selection.map(changes), userEvent: "input" };
}

/**
 * How many columns `text` takes in a monospaced font: East Asian wide characters and most emoji
 * two, combining marks, joiners and variation selectors none. The bundled font has no glyphs for
 * these: the fallback font's are close to this, if not exact.
 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if ((code >= 0x300 && code <= 0x36f) || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f)) continue;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += wide ? 2 : 1;
  }
  return width;
}

/** `text` in `width` columns, placed as the column is aligned. */
function pad(text: string, width: number, align: Align): string {
  const space = width - displayWidth(text);
  if (align === "right") return " ".repeat(space) + text;
  if (align === "center") return " ".repeat(Math.floor(space / 2)) + text + " ".repeat(Math.ceil(space / 2));
  return text + " ".repeat(space);
}

/**
 * Tidy: every cell padded so the pipes line up, as each column is aligned, with a pipe at both
 * ends of every row and one space inside each. Rows short of cells get empty ones; cells past the
 * header's are kept. Only on the toolbar's button (the user's choice): no other command lines the
 * table up. The cursor stays in its cell, at the same place in its text.
 */
export function tidyTable(state: EditorState): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table) return null;
  const count = columns(table);
  const aligns = Array.from({ length: count }, (_, i) => alignOf(table.rows[1]!.cells[i]));
  const texts = table.rows.map((row, r) => (r === 1 ? [] : padded(row, count, "").cells.map((cell) => cell.trim())));
  const width = Math.max(count, ...texts.map((cells) => cells.length));
  const widths = Array.from({ length: width }, (_, i) => Math.max(i < count ? 3 : 1, ...texts.map((cells) => displayWidth(cells[i] ?? ""))));
  const rows = table.rows.map((row, r): Row => {
    const cells =
      r === 1
        ? aligns.map((align, i) => ` ${delimiter(align, widths[i]!)} `)
        : texts[r]!.map((text, i) => ` ${pad(text, widths[i]!, aligns[i] ?? null)} `);
    return { prefix: row.prefix, lead: true, trail: true, cells };
  });
  // The cursor's place in its cell's text, kept.
  const { row, starts } = parseRow(state.doc.lineAt(state.selection.main.head).text);
  const cell = row.cells[table.column] ?? "";
  const into = table.offset - (starts[table.column] ?? 0) - (cell.length - cell.trimStart().length);
  return rewrite(state, table, rows, { row: table.row, column: table.column, offset: Math.max(0, into) });
}

/**
 * Tab and Shift+Tab (on phones, the toolbar's Indent and Outdent): the next or previous cell, its
 * text selected, row by row, past the delimiter row. Tab in the last cell adds a row; Shift+Tab in
 * the first does nothing, but is still taken, so it never indents the table.
 */
export function moveCell(state: EditorState, forward: boolean): TransactionSpec | null {
  if (state.selection.ranges.length > 1) return null;
  const table = tableAtCursor(state);
  if (!table) return null;
  const count = columns(table);
  let row = table.row === 1 ? 0 : table.row;
  let column = Math.min(table.column, count - 1) + (forward ? 1 : -1);
  if (column >= count) [row, column] = [row === 0 ? 2 : row + 1, 0];
  else if (column < 0) [row, column] = [row === 2 ? 0 : row - 1, count - 1];
  if (row < 0) return {};
  const rows = [...table.rows];
  if (row >= rows.length) rows.push(emptyRow(rows[rows.length - 1]!, count));
  else rows[row] = padded(rows[row]!, column + 1);
  return rewrite(state, table, rows, { row, column, select: true });
}

/**
 * Enter in a table: a new row below the cursor's, the cursor in its first cell, as a row is
 * filled from there; the text after the cursor stays in its cell. On an empty last row, the row is cleared away and the cursor
 * left on that line, out of the table, as Enter on an empty list item ends the list.
 */
export function tableEnter(state: EditorState): TransactionSpec | null {
  if (state.selection.ranges.length > 1 || !state.selection.main.empty) return null;
  const table = tableAtCursor(state);
  if (!table) return null;
  const last = table.rows[table.row]!;
  if (table.row >= 2 && table.row === table.rows.length - 1 && last.cells.every((cell) => !cell.trim())) {
    const line = state.doc.lineAt(state.selection.main.head);
    const keep = last.prefix.trimEnd();
    return { changes: { from: line.from, to: line.to, insert: keep }, selection: EditorSelection.cursor(line.from + keep.length), scrollIntoView: true, userEvent: "input" };
  }
  return addRow(state, true, 0);
}

/**
 * Alt+↑ and Alt+↓ in a table: the selected body rows change places with the row above or below.
 * Never past the delimiter row or out of the table: there the keys do nothing (but are taken, so
 * CodeMirror's own line move does not break the table). Null outside a table.
 */
export function moveRow(state: EditorState, up: boolean): TransactionSpec | null {
  const table = tableAtCursor(state);
  if (!table) return null;
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  const top = state.doc.lineAt(table.from).number;
  const a = first.number - top;
  const b = last.number - top;
  if (from < table.from || to > table.to) return null;
  const other = up ? a - 1 : b + 1;
  if (a < 2 || other < 2 || other >= table.rows.length) return {};
  // Lines as written, but for the references: one that changes is in a calculation, so a table
  // without any moves as text.
  const [low, high] = up ? [other, b] : [a, other];
  const shift: CellShift = {
    move: true,
    // From a line of the table (the header 0) to a row's number, 1 being the line 2.
    row: (n) => {
      const line = n + 1;
      if (line === other) return (up ? b : a) - 1;
      return line >= a && line <= b ? n + (up ? -1 : 1) : n;
    },
  };
  const size = sizeOf(table);
  const lines = table.rows.map((_, i) => shiftReferences(state.doc.line(top + i).text, size, shift));
  const moved = lines.splice(other, 1)[0]!;
  lines.splice(up ? b : a, 0, moved);
  const nl = state.lineBreak;
  const starts: number[] = [];
  let at = table.from;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  // The first and last lines that differ.
  let start = low;
  let end = high;
  const old = (i: number) => state.doc.line(top + i);
  lines.forEach((line, i) => {
    if (line === old(i).text) return;
    start = Math.min(start, i);
    end = Math.max(end, i);
  });
  const place = (pos: number) => {
    const line = state.doc.lineAt(pos);
    const i = line.number - top + (up ? -1 : 1);
    return starts[i]! + Math.min(pos - line.from, lines[i]!.length);
  };
  return {
    changes: { from: old(start).from, to: old(end).to, insert: lines.slice(start, end + 1).join(nl) },
    selection: EditorSelection.range(place(state.selection.main.anchor), place(state.selection.main.head)),
    scrollIntoView: true,
    userEvent: "move.line",
  };
}

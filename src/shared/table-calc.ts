/**
 * Calculations between the cells of a table (Requirements: 48): `` `=B1*C1` `` in a cell reads
 * others of the same table by column letter and row number, the first row under the header being 1;
 * `C1:C4` is a range, `above` the numbers above in the column, and `` `=total = sum(above)` `` also
 * names its value, for the table's other cells and the rest of the note. A column can show its
 * results with fixed decimals (`[decimals: 2]` in its header); the values keep all of theirs.
 *
 * Cells are worked out when first needed, so their order does not matter, and one that needs its
 * own value is an error. mathjs asks the scope for each name it meets: a cell is a name whose value
 * is found then. A range is one too, given its place in the parsed expression (`cellRanges`):
 * mathjs's own `C1:C4` counts from C1's value to C4's.
 */
import { SymbolNode, errorMessage, formatValue, parseLine, readQuantity, type CalcScope } from "./calc";
import type { MathNode } from "mathjs";
import { cellName, DELETED, parseCell, type CellRef } from "./table-refs";

/** A cell as the note shows it: its text, and its calculations without their `=`. */
export interface CellInput {
  text: string;
  calculations: string[];
}

/** A calculation's outcome: its value as shown, or why there is none. */
export type CellResult = { value: string } | { error: string };

/** An error in a cell, which others that need its value answer too, naming it. */
class CellError extends Error {
  constructor(
    readonly cell: Calculation,
    message: string,
  ) {
    super(message);
  }
}

interface Calculation {
  source: string;
  /** Its cell; row 0 is the header, which has no address. */
  at: CellRef;
  state: "waiting" | "working" | "done" | "failed";
  /** The name it gives its value, and the expression after it; read when first worked out. */
  name: string | null;
  node: MathNode | null;
  value: unknown;
  error: CellError | null;
  /** Its name has been given to the note. */
  kept: boolean;
}

/** An empty cell's value in a range: none. */
const NOTHING = Symbol("nothing");

const ABOVE = "above";

const isCell = (node: MathNode): node is MathNode & { name: string } => node.type === "SymbolNode" && parseCell((node as MathNode & { name: string }).name) !== null;

/** What mathjs sees while a calculation is worked out: the table's cells and names, then the note's. */
class CellScope extends Map<string, unknown> {
  constructor(
    private table: TableCalc,
    private calculation: Calculation,
  ) {
    super();
  }

  override has(name: string): boolean {
    return super.has(name) || this.table.knows(name, this.calculation);
  }

  override get(name: string): unknown {
    return super.has(name) ? super.get(name) : this.table.read(name, this.calculation);
  }
}

export class TableCalc {
  private readonly calculations: Calculation[][][];
  private readonly all: Calculation[];
  /** The calculation that gives each name; the last, of several. */
  private readonly names = new Map<string, Calculation>();

  /**
   * `rows` with the header first; `scope` is the note's, to which the names given in cells are
   * added; `decimals` those each column shows, null or missing for as many as there are.
   */
  constructor(
    private readonly rows: CellInput[][],
    private readonly scope: CalcScope,
    private readonly decimals: (number | null)[] = [],
  ) {
    this.calculations = rows.map((cells, row) =>
      cells.map((cell, column) =>
        cell.calculations.map((source): Calculation => ({ source, at: { column, row }, state: "waiting", name: null, node: null, value: undefined, error: null, kept: false })),
      ),
    );
    this.all = this.calculations.flat(2);
    for (const c of this.all) this.parse(c);
  }

  private parse(c: Calculation): void {
    try {
      const node = parseLine(c.source) as MathNode & { object?: MathNode & { name: string }; index?: unknown; value?: MathNode };
      const named = node.type === "AssignmentNode" && !node.index && node.object!.type === "SymbolNode";
      if (named) {
        const name = node.object!.name;
        if (this.isReserved(name)) throw new Error(`${name} cannot be used as a name here`);
        c.name = name;
        this.names.set(name, c);
      }
      c.node = this.cellRanges(named ? node.value! : node);
    } catch (err) {
      // It would fail again whatever the rest of the note holds: never worked out.
      c.node = null;
      c.error = new CellError(c, errorMessage(err));
      c.state = "failed";
    }
  }

  private inside(ref: CellRef | null): ref is CellRef {
    return ref !== null && ref.row < this.rows.length && ref.column < (this.rows[0]?.length ?? 0);
  }

  private isReserved(name: string): boolean {
    return name === ABOVE || name === DELETED || this.inside(parseCell(name));
  }

  /** Ranges of cells as one name each (`C1:C4`), for `read`. */
  private cellRanges(node: MathNode): MathNode {
    return node.transform((n) => {
      const range = n as MathNode & { start: MathNode; end: MathNode; step: MathNode | null };
      if (n.type !== "RangeNode" || range.step || !isCell(range.start) || !isCell(range.end)) return n;
      const ends = [range.start.name, range.end.name];
      const missing = ends.filter((name) => !this.inside(parseCell(name)));
      if (missing.length === 2) return n;
      if (missing.length) throw new Error(`The table has no cell ${missing[0]}`);
      return new SymbolNode(ends.join(":"));
    });
  }

  knows(name: string, by: Calculation): boolean {
    const own = this.names.get(name);
    return this.isReserved(name) || name.includes(":") || (own !== undefined && own !== by) || this.scope.has(name);
  }

  read(name: string, by: Calculation): unknown {
    if (name === DELETED) throw new Error("Uses a cell that was deleted");
    if (name === ABOVE) return this.numbers({ column: by.at.column, row: 1 }, { column: by.at.column, row: by.at.row - 1 });
    const cell = parseCell(name);
    if (this.inside(cell)) {
      const value = this.cellValue(cell);
      if (value === NOTHING) return 0;
      if (value === null) throw new Error(`${name} holds text, not a number`);
      return value;
    }
    if (name.includes(":")) {
      const [a, b] = name.split(":").map((end) => parseCell(end)!) as [CellRef, CellRef];
      return this.numbers({ column: Math.min(a.column, b.column), row: Math.min(a.row, b.row) }, { column: Math.max(a.column, b.column), row: Math.max(a.row, b.row) });
    }
    const own = this.names.get(name);
    return own && own !== by ? this.work(own) : this.scope.get(name);
  }

  /** The values from one cell to another, without empty cells and text. */
  private numbers(from: CellRef, to: CellRef): unknown[] {
    const out: unknown[] = [];
    for (let row = from.row; row <= to.row; row++) {
      for (let column = from.column; column <= to.column; column++) {
        const value = this.cellValue({ column, row });
        if (value !== NOTHING && value !== null && typeof value !== "string") out.push(value);
      }
    }
    return out;
  }

  /** A cell's value: its calculation's, else the number it holds; null for text. */
  private cellValue(at: CellRef): unknown {
    const calculations = this.calculations[at.row]?.[at.column] ?? [];
    if (calculations.length > 1) throw new Error(`${cellName(at)} holds several calculations`);
    if (calculations.length) return this.work(calculations[0]!);
    const text = this.rows[at.row]?.[at.column]?.text.trim() ?? "";
    if (!text) return NOTHING;
    try {
      return readQuantity(text);
    } catch (err) {
      throw new Error(`${cellName(at)}: ${errorMessage(err)}`);
    }
  }

  private work(c: Calculation): unknown {
    if (c.state === "done") return c.value;
    if (c.state === "failed") throw c.error;
    if (c.state === "working") throw new CellError(c, "Needs its own value");
    c.state = "working";
    try {
      c.value = c.node!.compile().evaluate(new CellScope(this, c) as never);
      c.state = "done";
      return c.value;
    } catch (err) {
      c.state = "failed";
      c.error = err instanceof CellError ? err : new CellError(c, errorMessage(err));
      throw c.error;
    }
  }

  /**
   * Works out what is not yet, trying again what failed (a name it needs may have a value by now),
   * and gives the note the names. Whether anything more has a value than before.
   */
  evaluate(): boolean {
    for (const c of this.all) {
      if (c.state === "failed" && c.node) c.state = "waiting";
    }
    let more = false;
    const before = new Set(this.all.filter((c) => c.kept));
    for (const c of this.all) {
      try {
        this.work(c);
      } catch {
        continue;
      }
      if (before.has(c)) continue;
      more = true;
      c.kept = true;
      if (c.name !== null) this.scope.set(c.name, c.value);
    }
    return more;
  }

  /**
   * The decimals of the column that gives `name` its value, for the name used alone in the note's
   * text; null without any, or when the note has given the name another value since.
   */
  decimalsOf(name: string): number | null {
    const c = this.names.get(name);
    return c?.state === "done" && this.scope.get(name) === c.value ? (this.decimals[c.at.column] ?? null) : null;
  }

  /** A cell's address, or null in the header. */
  address(row: number, column: number): string | null {
    return row > 0 ? cellName({ row, column }) : null;
  }

  /** The outcome of a cell's calculation, the `index`th in it. */
  result(row: number, column: number, index = 0): CellResult {
    const c = this.calculations[row]![column]![index]!;
    if (c.state === "done") return { value: formatValue(c.value, this.decimals[column] ?? null) };
    const from = c.error!.cell;
    return { error: from === c || from.at.row === 0 ? c.error!.message : `${cellName(from.at)}: ${c.error!.message}` };
  }
}

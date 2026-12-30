/**
 * Calculations (Requirements: 48): the lines of a ```` ```calc ```` block and `` `=expression` ``
 * evaluated with mathjs, in the browser (math-render.ts); the server only parses them, to check an
 * agent's writes (math-check.ts). Loaded only where they are used.
 *
 * Expressions are parsed by mathjs, never run as JavaScript. The functions that would let one
 * change the parser or define things beyond a variable or a function (`import`, `createUnit`,
 * `evaluate`, `parse`, `simplify`, `derivative`, `resolve`, `reviver`, `compile`) are replaced
 * by ones that refuse, as mathjs's security notes advise; ours are the references kept before.
 */
import { all, create, type MathNode, type Unit } from "mathjs";

const math = create(all!);
const parse = math.parse;
export const SymbolNode = math.SymbolNode;
const refuse = (name: string) => () => {
  throw new Error(`${name} is not available`);
};
math.import(
  Object.fromEntries(["import", "createUnit", "evaluate", "parse", "simplify", "derivative", "resolve", "reviver", "compile"].map((n) => [n, refuse(n)])),
  { override: true },
);

/** The variables of a note's calculations, its numeric attributes first. */
export type CalcScope = Map<string, unknown>;

export function calcScope(attributes: Iterable<[string, number]> = []): CalcScope {
  return new Map<string, unknown>(attributes);
}

/** One line of a calc block, as shown. */
export interface CalcLine {
  /** The line as written. */
  source: string;
  /** Blank, a comment alone, or an expression. */
  kind: "blank" | "comment" | "expression";
  /** The expression as TeX, when it can be read. */
  tex: string | null;
  /** Its value, formatted; null when there is none to show (a function defined, a number given to a variable). */
  result: string | null;
  /** The comment after `#`, without it. */
  comment: string;
  /** Why it cannot be read or evaluated. */
  error: string | null;
}

/** The longest line read: a longer one is an error, not a long wait. */
const MAX_LINE = 1000;

type Operator = MathNode & { fn: string; args: MathNode[]; isPercentage?: boolean };
const isOperator = (node: MathNode | undefined): node is Operator => node?.type === "OperatorNode";

/**
 * As written, where mathjs's own TeX differs: a percentage as `22\%`, not `\frac{22}{100}`, and
 * `a + 22%` (which mathjs reads as `a + a * 22%`) as written; a multi-letter name upright
 * (`\mathrm{price}`), not as a product of italic letters; `x_1` with a subscript.
 */
function texHandler(node: MathNode, options: object): string | undefined {
  if (isOperator(node)) {
    if (node.isPercentage) return `${node.args[0]!.toTex(options)}\\%`;
    const [base, part] = node.args;
    if ((node.fn === "add" || node.fn === "subtract") && isOperator(part) && part.fn === "multiply" && isOperator(part.args[1]) && part.args[1].isPercentage && part.args[0]!.toString() === base!.toString()) {
      return `${base!.toTex(options)}${node.fn === "add" ? "+" : "-"}${part.args[1].toTex(options)}`;
    }
    return undefined;
  }
  if (!(node as { isSymbolNode?: boolean }).isSymbolNode) return undefined;
  const name = (node as unknown as { name: string }).name;
  if (name.length < 2) return undefined;
  // One letter with an index: a subscript (`x_1`).
  const indexed = /^([A-Za-z])_([A-Za-z0-9]+)$/.exec(name);
  if (indexed) return `${indexed[1]}_{${indexed[2]}}`;
  const plain = new SymbolNode(name).toTex().trim();
  return plain === name.replace(/_/g, "\\_") ? `\\mathrm{${name.replace(/_/g, "\\_")}}` : undefined;
}

export function toTex(node: MathNode): string {
  const options = { handler: (n: MathNode) => texHandler(n, options), implicit: "hide" };
  return node.toTex(options as never);
}

/** A number, or a number with a unit, as written: nothing worth showing after `=`. */
function isLiteral(node: MathNode): boolean {
  const n = node as MathNode & { fn?: string; implicit?: boolean; args?: MathNode[]; content?: MathNode; name?: string };
  if (n.type === "ConstantNode") return true;
  if (n.type === "ParenthesisNode") return isLiteral(n.content!);
  if (n.type === "OperatorNode" && (n.fn === "unaryMinus" || n.fn === "unaryPlus")) return isLiteral(n.args![0]!);
  if (n.type === "OperatorNode" && n.fn === "multiply" && n.implicit) {
    const [a, b] = n.args!;
    return a!.type === "ConstantNode" && b!.type === "SymbolNode" && math.Unit.isValuelessUnit((b as unknown as { name: string }).name);
  }
  return false;
}

/** A value as shown: 12 significant digits (so 0.1 + 0.2 is 0.3), or rounded to `precision` decimals. */
export function formatValue(value: unknown, precision: number | null = null): string {
  if (precision !== null) {
    if (typeof value === "number") return math.format(value, { notation: "fixed", precision });
    if (math.isUnit(value)) return (value as Unit).format({ notation: "fixed", precision });
  }
  return math.format(value, { precision: 12 });
}

/** The message of an error, on one line. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/\s+/g, " ").trim() || "Cannot be evaluated";
}

/** Parses one line, or says why it cannot. */
export function parseLine(line: string): MathNode {
  if (line.length > MAX_LINE) throw new Error(`Longer than ${MAX_LINE} characters`);
  return parse(line);
}

const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?`;
const PLAIN_NUMBER = new RegExp(`^${NUMBER}$`);
const PERCENTAGE = new RegExp(`^(${NUMBER})\\s*%$`);
const WITH_UNIT = new RegExp(`^${NUMBER}\\s*[A-Za-z]`);

/**
 * The value a table's cell holds as text (table-calc.ts): a number, a percentage or a number with a
 * unit, a currency sign beside it left out; null for other text. Digits with commas or spaces are
 * refused rather than taken for text: which is the decimal mark cannot be told, and a sum without
 * them would be wrong without a word.
 */
export function readQuantity(text: string): unknown {
  const plain = text
    .replace(/[\p{Sc}\s]+/gu, " ")
    .trim()
    .replace(/^\u2212/, "-")
    .replace(/^([-+]) /, "$1");
  if (PLAIN_NUMBER.test(plain)) return Number(plain);
  const percentage = PERCENTAGE.exec(plain);
  if (percentage) return Number(percentage[1]) / 100;
  if (/^[-+]?\d[\d.,'\u2019 ]*%?$/.test(plain)) throw new Error(`${plain} cannot be read as a number: write it as 1234.50`);
  if (!WITH_UNIT.test(plain)) return null;
  try {
    return math.unit(plain);
  } catch {
    return null;
  }
}

/** The lines of a block evaluated in turn, each variable or function defined there kept in `scope` for the next. */
export function evaluateBlock(source: string, scope: CalcScope, precision: number | null = null): CalcLine[] {
  return source
    .replace(/\n$/, "")
    .split("\n")
    .map((line): CalcLine => {
      const out: CalcLine = { source: line, kind: "expression", tex: null, result: null, comment: "", error: null };
      const trimmed = line.trim();
      if (!trimmed) return { ...out, kind: "blank" };
      if (trimmed.startsWith("#")) return { ...out, kind: "comment", comment: trimmed.slice(1).trim() };
      let node: MathNode;
      try {
        node = parseLine(line);
      } catch (err) {
        return { ...out, error: errorMessage(err) };
      }
      out.comment = ((node as { comment?: string }).comment ?? "").replace(/^#\s*/, "").trim();
      try {
        out.tex = toTex(node);
      } catch {
        out.tex = null;
      }
      try {
        const value = node.compile().evaluate(scope as never);
        const assigned = node.type === "AssignmentNode" ? (node as unknown as { value: MathNode }).value : null;
        const quiet = node.type === "FunctionAssignmentNode" || typeof value === "function" || value === undefined || (assigned !== null && isLiteral(assigned));
        if (!quiet) out.result = formatValue(value, precision);
      } catch (err) {
        out.error = errorMessage(err);
      }
      return out;
    });
}

/** The value of `` `=expression` ``, formatted (with `precision` decimals, if any), or the error thrown with its message. */
export function evaluateInline(expression: string, scope: CalcScope, precision: number | null = null): string {
  try {
    return formatValue(parseLine(expression).compile().evaluate(new Map(scope) as never), precision);
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

/** The lines of a block that cannot be parsed, as [line from 0, message]: the server's check. */
export function parseErrors(source: string): [number, string][] {
  const out: [number, string][] = [];
  source
    .replace(/\n$/, "")
    .split("\n")
    .forEach((line, i) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      try {
        parseLine(line);
      } catch (err) {
        out.push([i, errorMessage(err)]);
      }
    });
  return out;
}

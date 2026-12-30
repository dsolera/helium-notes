/**
 * Math and calculations (Requirements: 48): the syntax, shared by the parser (markdown-parse.ts),
 * the client (math-render.ts) and the server's check (math-check.ts). The file is the same whether
 * `math.enabled` is on or off: the option only decides whether view mode typesets and evaluates
 * it. Off, offline or unreadable, the source is shown as written.
 *
 * - `$…$` inline, by Pandoc's rules so amounts of money stay text: the opening `$` followed by a
 *   character that is not a space, the closing one after one, and not followed by a digit; on one
 *   line, not empty; `\$` is a dollar sign. Stricter than Pandoc, the first dollar after the
 *   opening one must close it, or the opening one is text. `$$` is never inline.
 * - `$$ … $$` a display formula: a line starting with `$$` (indented up to 3 spaces), up to the
 *   line that ends with `$$`, the same line or a later one, with no blank line between (a formula
 *   has none, so a stray `$$` never swallows the note).
 * - ```` ```math ```` the same as `$$`; ```` ```calc ```` lines evaluated (calc.ts).
 * - `` `=expression` `` inline code starting with `=`: the value of the expression.
 */
import type { StateBlock, StateInline } from "markdown-it";

/** The fence's first word, any case, as code languages are. */
function fenceWord(info: string): string {
  return /^(\S+)/.exec(info.trim())?.[1]?.toLowerCase() ?? "";
}

/** A ```` ```math ```` block: a display formula. */
export function isMathFence(info: string): boolean {
  return fenceWord(info) === "math";
}

/** A ```` ```calc ```` block: lines evaluated. */
export function isCalcFence(info: string): boolean {
  return fenceWord(info) === "calc";
}

/** The expression of inline code that is a calculation (`` `=total` ``), or null. */
export function inlineCalc(code: string): string | null {
  const m = /^=\s*(\S.*)$/s.exec(code);
  return m ? m[1]!.trim() : null;
}

/** The options of a calc fence (```` ```calc precision=2 ````): decimals to round to, 0 to 15. */
export function calcOptions(info: string): { precision: number | null } {
  const m = /(?:^|\s)precision=(\d+)(?:\s|$)/.exec(info);
  const n = m ? Number(m[1]) : NaN;
  return { precision: Number.isInteger(n) && n <= 15 ? n : null };
}

/**
 * The decimals a table's column shows its results with, from an attribute in its header
 * (`[decimals: 2]`), 0 to 15; null for any other attribute or value.
 */
export function columnDecimals(name: string, value: string): number | null {
  if (name.toLowerCase() !== "decimals" || !/^\s*\d{1,2}\s*$/.test(value)) return null;
  const n = Number(value);
  return n <= 15 ? n : null;
}

const isSpace = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

/**
 * Where inline math opening at `start` (a `$`) ends, the index of its closing `$`, or -1. `max`
 * is the end of the text to look in.
 */
export function inlineMathEnd(src: string, start: number, max: number): number {
  if (src.charCodeAt(start) !== 0x24) return -1;
  const first = src.charCodeAt(start + 1);
  if (start + 1 >= max || isSpace(first) || first === 0x24) return -1;
  for (let i = start + 1; i < max; i++) {
    const c = src.charCodeAt(i);
    if (c === 0x0a) return -1;
    if (c === 0x5c /* \ */) {
      i++;
      continue;
    }
    if (c !== 0x24) continue;
    // The first dollar that is not escaped closes it, or there is no formula: TeX has none
    // inside, so "$5 and $10" are amounts, and "$5 or $x$" an amount then a formula.
    if (isSpace(src.charCodeAt(i - 1))) return -1;
    if (i + 1 < max && isDigit(src.charCodeAt(i + 1))) return -1;
    return i;
  }
  return -1;
}

/** `$…$` as a `math_inline` token, its content the TeX between the dollars. */
export function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x24) return false;
  // `$$` is not inline: both dollars are text.
  if (state.src.charCodeAt(start - 1) === 0x24) return false;
  const end = inlineMathEnd(state.src, start, state.posMax);
  if (end < 0) return false;
  if (!silent) state.push("math_inline", "math", 0).content = state.src.slice(start + 1, end);
  state.pos = end + 1;
  return true;
}

/** `$$ … $$` as a `math_block` token, its content the TeX between them, its markup the lines as written. */
export function mathBlockRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const lineText = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]).trimEnd();
  const first = lineText(startLine);
  if (!first.startsWith("$$")) return false;
  let last = startLine;
  let tex: string;
  const rest = first.slice(2);
  if (rest.length >= 2 && rest.endsWith("$$")) tex = rest.slice(0, -2);
  else {
    if (rest.includes("$$")) return false;
    const inner = [rest];
    for (last = startLine + 1; ; last++) {
      if (last >= endLine || state.isEmpty(last) || state.sCount[last]! < state.blkIndent) return false;
      const text = lineText(last);
      if (text.endsWith("$$")) {
        inner.push(text.slice(0, -2));
        break;
      }
      inner.push(text);
    }
    tex = inner.join("\n");
  }
  if (!tex.trim()) return false;
  if (silent) return true;
  const token = state.push("math_block", "div", 0);
  token.block = true;
  token.content = tex.trim();
  token.markup = Array.from({ length: last - startLine + 1 }, (_, i) => lineText(startLine + i)).join("\n");
  token.map = [startLine, last + 1];
  state.line = last + 1;
  return true;
}

/** An attribute that can be used in calculations: a name that is an identifier, and a number. */
export function calcAttribute(name: string, value: string): [string, number] | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null;
  const v = value.trim();
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(v)) return null;
  return [name, Number(v)];
}

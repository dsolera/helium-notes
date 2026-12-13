/**
 * Checks the math and calculations an agent writes (Requirements: 48), while `math.enabled` is
 * on, so it hears of a mistake in the same answer: it cannot see the note typeset. Formulas are
 * read with Temml, as view mode reads them; calculations are only parsed, since what a variable
 * holds can come from elsewhere in the note (another block, an attribute) and an append holds
 * only the text added. A note is always saved, checked or not: the formula shows as written
 * until it is fixed.
 *
 * Temml and mathjs are loaded the first time a write holds math, never otherwise.
 */
import type { Token } from "markdown-it";
import { createParser } from "../shared/markdown-parse";
import { isCalcFence, isMathFence } from "../shared/math";

let parser: ReturnType<typeof createParser> | null = null;

/** The longest message kept, as Temml can quote a long formula. */
const MAX_MESSAGE = 300;

function short(text: string): string {
  const t = text.replace(/^\s*ParseError:\s*/, "").replace(/\s+/g, " ").trim();
  return t.length > MAX_MESSAGE ? `${t.slice(0, MAX_MESSAGE - 1)}…` : t;
}

/**
 * What is wrong with the math in `text`, one message each ("Formula at line 4: …",
 * "Calculation at line 12: …"), lines counted in `text` from 1; empty when all can be read.
 */
export async function checkMath(text: string): Promise<string[]> {
  if (!/[$]|```\s*(math|calc)/i.test(text)) return [];
  parser ??= createParser();
  const tokens = parser.parse(text, {});
  const formulas: { line: number; tex: string; display: boolean }[] = [];
  const calcs: { line: number; source: string }[] = [];
  const inline = (token: Token, line: number) => {
    for (const child of token.children ?? []) {
      if (child.type === "softbreak" || child.type === "hardbreak") line++;
      if (child.type === "math_inline") formulas.push({ line, tex: child.content, display: false });
    }
  };
  for (const token of tokens) {
    const line = (token.map?.[0] ?? 0) + 1;
    if (token.type === "math_block") formulas.push({ line, tex: token.content, display: true });
    else if (token.type === "fence" && isMathFence(token.info)) formulas.push({ line, tex: token.content, display: true });
    else if (token.type === "fence" && isCalcFence(token.info)) calcs.push({ line, source: token.content });
    else if (token.type === "inline") inline(token, line);
  }
  if (!formulas.length && !calcs.length) return [];
  const out: string[] = [];
  if (formulas.length) {
    const temml = (await import("temml")).default;
    const macros = {};
    for (const f of formulas) {
      try {
        temml.renderToString(f.tex, { displayMode: f.display, throwOnError: true, trust: false, macros, maxExpand: 1000 } as never);
      } catch (err) {
        out.push(`Formula at line ${f.line}: ${short(err instanceof Error ? err.message : String(err))}`);
      }
    }
  }
  if (calcs.length) {
    const { parseErrors } = await import("../shared/calc");
    for (const c of calcs) {
      // The fence is at c.line; its code starts on the next.
      for (const [i, message] of parseErrors(c.source)) out.push(`Calculation at line ${c.line + 1 + i}: ${short(message)}`);
    }
  }
  return out;
}

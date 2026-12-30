/**
 * Math and calculations in view mode (Requirements: 48), while `math.enabled` is on
 * (math-switch.ts). Loaded on demand, only for a note with some.
 *
 * - `$…$`, `$$ … $$` and ```` ```math ```` are typeset by Temml as MathML, which the browser
 *   draws: no fonts or styles of its own (styles.css sets the one font for letters and digits;
 *   symbols the system's math font has). Temml is run with `trust: false`, so no `\href`, `\style`
 *   or `\class`, and what it answers is sanitized again with DOMPurify's MathML profile. Macros a
 *   note defines (`\def`) hold for that note only.
 * - ```` ```calc ```` lines are evaluated with mathjs (calc.ts), in order through the note, its
 *   numeric attributes first (`[servings: 4]` is `servings`); each line typeset, with its value
 *   after it. A table's `` `=B1*C1` `` cells (table-calc.ts) take their turn among the blocks, so
 *   the lines after have the names they give. Then `` `=expression` `` elsewhere is replaced by its
 *   value, with every variable of the note.
 *
 * Something that cannot be read stays as written, with the reason: a formula's under it (and as
 * its title inline), a calculation's on its line.
 */
import { t } from "../shared/i18n";
import DOMPurify from "dompurify";
import temml from "temml";
import { calcScope, evaluateBlock, evaluateInline, type CalcScope } from "../shared/calc";
import { TableCalc } from "../shared/table-calc";
import { calcAttribute, calcOptions, columnDecimals, inlineCalc, isCalcFence, isMathFence } from "../shared/math";
import { h } from "./dom";
import { own } from "./embed-scope";

type Macros = Record<string, unknown>;

/** A formula as MathML, sanitized; throws Temml's message when it cannot be read. */
export function mathml(tex: string, display: boolean, macros: Macros): string {
  const raw = temml.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, macros, maxExpand: 1000 } as never);
  return DOMPurify.sanitize(raw, { USE_PROFILES: { mathMl: true } });
}

/** Temml's message, without its "ParseError:" and the formula it quotes. */
function texError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^\s*ParseError:\s*/, "").replace(/\s+/g, " ").trim() || t("math.unreadable");
}

/** An element holding MathML (only what `mathml` answers). */
function mathElement(tag: "span" | "div", html: string, className: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  // MathML from Temml, sanitized above.
  el.innerHTML = html;
  return el;
}

/** A rendered attribute's name and value. */
function attributeOf(a: Element): [name: string, value: string] {
  return [a.querySelector(".attribute-name")?.textContent?.replace(/:$/, "") ?? "", a.lastElementChild?.textContent ?? ""];
}

/** The decimals an attribute sets for its table's column, when it is in a header; else null. */
const decimalsIn = (a: Element): number | null => (a.closest("th") ? columnDecimals(...attributeOf(a)) : null);

/** The note's numeric attributes, as calc variables: in its text and frontmatter, not in widgets' results. */
function attributeScope(root: HTMLElement): CalcScope {
  const found: [string, number][] = [];
  for (const a of own(root, "a.attribute")) {
    if (a.closest(".widget") || decimalsIn(a) !== null) continue;
    const v = calcAttribute(...attributeOf(a));
    if (v) found.push(v);
  }
  return calcScope(found);
}

/** A code block's language (`language-calc`), without loading code-highlight.ts and its grammars. */
function blockLanguage(code: Element): string {
  return [...code.classList].find((c) => c.startsWith("language-"))?.slice("language-".length) ?? "";
}

/** A fenced block's element: its wrapper with the Copy button (code-copy.ts), or the `pre`. */
function blockOf(code: HTMLElement): HTMLElement {
  const pre = code.parentElement!;
  return pre.parentElement?.classList.contains("code-block") ? pre.parentElement : pre;
}

/** Text with the reason something was not shown. */
function errorLine(text: string): HTMLElement {
  return h("p", { class: "math-error error" }, text);
}

function displayMath(target: HTMLElement, tex: string, line: string | undefined, macros: Macros): void {
  try {
    const el = mathElement("div", mathml(tex, true, macros), "math-display math-rendered");
    if (line) el.dataset.line = line;
    el.title = tex;
    target.replaceWith(el);
  } catch (err) {
    if (!target.nextElementSibling?.classList.contains("math-error")) target.after(errorLine(t("math.notShown", { error: texError(err) })));
  }
}

function calcBlock(code: HTMLElement, scope: CalcScope, macros: Macros): void {
  const block = blockOf(code);
  const lines = evaluateBlock(code.textContent ?? "", scope, calcOptions(code.dataset.info ?? "").precision);
  const out = h("div", { class: "calc" });
  if (code.dataset.line) out.dataset.line = code.dataset.line;
  for (const line of lines) {
    if (line.kind === "blank") {
      out.append(h("div", { class: "calc-blank" }));
      continue;
    }
    if (line.kind === "comment") {
      out.append(h("div", { class: "calc-line calc-note" }, line.comment));
      continue;
    }
    const row = h("div", { class: `calc-line${line.error ? " calc-failed" : ""}` });
    let expr: HTMLElement | null = null;
    if (line.tex !== null) {
      try {
        expr = mathElement("span", mathml(line.tex, false, macros), "calc-expr");
      } catch {
        expr = null;
      }
    }
    row.append(expr ?? h("code", { class: "calc-expr" }, line.source.replace(/#.*$/, "").trim()));
    if (line.result !== null) row.append(h("span", { class: "calc-result" }, `= ${line.result}`));
    if (line.comment) row.append(h("span", { class: "calc-comment" }, line.comment));
    if (line.error) row.append(h("span", { class: "calc-message error" }, line.error));
    out.append(row);
  }
  block.replaceWith(out);
}

/** A table with calculations, and the inline code each is written in. */
interface TableView {
  calc: TableCalc;
  codes: { el: HTMLElement; expression: string; row: number; column: number; index: number }[];
  /** The headers' `[decimals: 2]`, not shown. */
  settings: HTMLElement[];
}

/** The table's cells read, or null when none holds a calculation. */
function readTable(table: HTMLTableElement, scope: CalcScope): TableView | null {
  const codes: TableView["codes"] = [];
  const rows = [...table.rows].map((tr, row) =>
    [...tr.cells].map((cell, column) => {
      const calculations: string[] = [];
      for (const el of cell.querySelectorAll("code")) {
        const expression = inlineCalc(el.textContent ?? "");
        if (expression === null) continue;
        codes.push({ el, expression, row, column, index: calculations.length });
        calculations.push(expression);
      }
      return { text: cell.textContent ?? "", calculations };
    }),
  );
  if (!codes.length) return null;
  const settings: HTMLElement[] = [];
  const decimals = [...(table.rows[0]?.cells ?? [])].map((cell) => {
    let found: number | null = null;
    for (const a of cell.querySelectorAll<HTMLElement>("a.attribute")) {
      const n = decimalsIn(a);
      if (n === null) continue;
      found = n;
      settings.push(a);
    }
    return found;
  });
  return { calc: new TableCalc(rows, scope, decimals), codes, settings };
}

/** Writes a table's values in place of its calculations; the tooltip says which cell each is, and how it is worked out. */
function drawTable({ calc, codes, settings }: TableView): void {
  for (const a of settings) {
    const before = a.previousSibling;
    if (before instanceof Text) before.data = before.data.trimEnd();
    a.remove();
  }
  for (const { el, expression, row, column, index } of codes) {
    const address = calc.address(row, column);
    const label = address ? `${address}: ` : "";
    const result = calc.result(row, column, index);
    if ("value" in result) {
      el.replaceWith(h("span", { class: "calc-inline", title: `${label}=${expression}` }, result.value));
    } else {
      el.classList.add("calc-failed");
      el.title = label + result.error;
    }
  }
}

/** Typesets the math and evaluates the calculations under `root`, but for the notes embedded in it, each on its own. */
export function renderMath(root: HTMLElement): void {
  const macros: Macros = {};
  // Calculations first, in order, so the inline values have every variable.
  const scope = attributeScope(root);
  const tables: TableView[] = [];
  for (const code of own(root, "pre > code, table")) {
    if (code instanceof HTMLTableElement) {
      const table = code.closest(".widget") ? null : readTable(code, scope);
      if (!table) continue;
      table.calc.evaluate();
      tables.push(table);
      continue;
    }
    const language = blockLanguage(code);
    if (isCalcFence(language)) {
      // Its options (```calc precision=2) are in data-info (markdown.ts).
      calcBlock(code, scope, macros);
    } else if (isMathFence(language)) {
      displayMath(blockOf(code), code.textContent ?? "", code.dataset.line, macros);
    }
  }
  // Cells that needed a name given further down have it now, or once another table's cell has.
  while (tables.map((table) => table.calc.evaluate()).includes(true));
  tables.forEach(drawTable);
  const inTables = new Set(tables.flatMap((table) => table.codes.map((code) => code.el)));
  for (const el of own(root, ".math-display:not(.math-rendered)")) {
    displayMath(el, el.dataset.tex ?? "", el.dataset.line, macros);
  }
  for (const el of own(root, ".math-inline")) {
    const tex = el.dataset.tex ?? "";
    try {
      const out = mathElement("span", mathml(tex, false, macros), "math-inline math-rendered");
      out.title = tex;
      el.replaceWith(out);
    } catch (err) {
      el.classList.add("math-failed");
      el.title = t("math.notShown", { error: texError(err) });
    }
  }
  for (const code of own(root, "code")) {
    if (code.parentElement?.tagName === "PRE" || code.closest(".widget") || inTables.has(code)) continue;
    const expression = inlineCalc(code.textContent ?? "");
    if (expression === null) continue;
    // A name given in a table, alone, is shown as its cell is.
    const decimals = tables.map((table) => table.calc.decimalsOf(expression)).findLast((n) => n !== null) ?? null;
    try {
      code.replaceWith(h("span", { class: "calc-inline", title: `=${expression}` }, evaluateInline(expression, scope, decimals)));
    } catch (err) {
      code.classList.add("calc-failed");
      code.title = err instanceof Error ? err.message : String(err);
    }
  }
}

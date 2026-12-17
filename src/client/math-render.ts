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
 *   after it. Then `` `=expression` `` is replaced by its value, with every variable of the note.
 *
 * Something that cannot be read stays as written, with the reason: a formula's under it (and as
 * its title inline), a calculation's on its line.
 */
import { t } from "../shared/i18n";
import DOMPurify from "dompurify";
import temml from "temml";
import { calcScope, evaluateBlock, evaluateInline, type CalcScope } from "../shared/calc";
import { calcAttribute, calcOptions, inlineCalc, isCalcFence, isMathFence } from "../shared/math";
import { h } from "./dom";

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

/** The note's numeric attributes, as calc variables: in its text and frontmatter, not in widgets' results. */
function attributeScope(root: HTMLElement): CalcScope {
  const found: [string, number][] = [];
  for (const a of root.querySelectorAll<HTMLElement>("a.attribute")) {
    if (a.closest(".widget")) continue;
    const name = a.querySelector(".attribute-name")?.textContent?.replace(/:$/, "") ?? "";
    const value = a.lastElementChild?.textContent ?? "";
    const v = calcAttribute(name, value);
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

/** Typesets the math and evaluates the calculations under `root`. */
export function renderMath(root: HTMLElement): void {
  const macros: Macros = {};
  // Calculations first, in order, so the inline values have every variable.
  const scope = attributeScope(root);
  const blocks = [...root.querySelectorAll<HTMLElement>("pre > code")];
  for (const code of blocks) {
    const language = blockLanguage(code);
    if (isCalcFence(language)) {
      // Its options (```calc precision=2) are in data-info (markdown.ts).
      calcBlock(code, scope, macros);
    } else if (isMathFence(language)) {
      displayMath(blockOf(code), code.textContent ?? "", code.dataset.line, macros);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>(".math-display:not(.math-rendered)")) {
    displayMath(el, el.dataset.tex ?? "", el.dataset.line, macros);
  }
  for (const el of root.querySelectorAll<HTMLElement>(".math-inline")) {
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
  for (const code of root.querySelectorAll<HTMLElement>("code")) {
    if (code.parentElement?.tagName === "PRE" || code.closest(".widget")) continue;
    const expression = inlineCalc(code.textContent ?? "");
    if (expression === null) continue;
    try {
      code.replaceWith(h("span", { class: "calc-inline", title: `=${expression}` }, evaluateInline(expression, scope)));
    } catch (err) {
      code.classList.add("calc-failed");
      code.title = err instanceof Error ? err.message : String(err);
    }
  }
}

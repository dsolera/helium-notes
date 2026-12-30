/**
 * Whether math is typeset and calculations evaluated (`math.enabled` in config.yaml, Requirements:
 * 48), as the server last said with the journal's answer (journal.ts), asked at every note. Until
 * the first answer it is not known: a note shown before then (its copy kept on the device) waits
 * for it, and stays as written if it never comes (offline).
 */
let on: boolean | null = null;
const waiting: ((on: boolean) => void)[] = [];

export function setMathOn(value: unknown): void {
  if (typeof value !== "boolean") return;
  on = value;
  for (const resolve of waiting.splice(0)) resolve(value);
}

/** Whether it is known to be on, now. */
export const isMathOn = (): boolean => on === true;

/** The setting, once known. */
export function mathOn(): Promise<boolean> {
  return on !== null ? Promise.resolve(on) : new Promise((resolve) => waiting.push(resolve));
}

/** Whether a rendered note holds math or a calculation (markdown.ts, math.ts). */
export function hasMath(article: HTMLElement): boolean {
  if (article.querySelector(".math-inline, .math-display, pre > code[class~='language-math' i], pre > code[class~='language-calc' i]")) return true;
  return [...article.querySelectorAll("code")].some((c) => c.parentElement?.tagName !== "PRE" && c.textContent?.startsWith("="));
}

/**
 * Typesets the math and evaluates the calculations in a note shown in view mode, once the
 * setting is known to be on: the code (math-render.ts, with Temml and mathjs) is loaded only
 * then, and only for a note with some. Without that code (offline, not kept yet), it stays as
 * written.
 */
export function renderMathWhenOn(article: HTMLElement): void {
  if (!hasMath(article)) return;
  void mathOn().then((on) => {
    if (!on) return;
    import("./math-render").then(
      (m) => m.renderMath(article),
      () => {},
    );
  });
}

/**
 * Folds: every row that opens and folds something (a `<summary>`, or a button with
 * `aria-expanded`) has the `fold-row` class and ends in this chevron, so they all look and work
 * alike (styles.css): the whole row is the target, with the hover background of the app's rows,
 * and the chevron at its right points right while folded, down while open.
 */

/** A chevron pointing right: at the end of a fold's row, and of rows that open a page. */
export const CHEVRON_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>';

/** The chevron of a fold's row, as HTML: for the folded sections of notes (markdown.ts). */
export const FOLD_CHEVRON_HTML = `<span class="icon fold-chevron" aria-hidden="true">${CHEVRON_ICON}</span>`;

/** The chevron of a fold's row. */
export function foldChevron(): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = "icon fold-chevron";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = CHEVRON_ICON;
  return el;
}

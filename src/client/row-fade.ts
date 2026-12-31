/**
 * Rows of a widget or checklist fading in and out when a tap changes them (Requirements: 11, 27, 49).
 *
 * Only a picture over a drawing already made: the caller draws as it always does, at once, and the
 * rows are compared before and after. New ones fade in, those that stay slide from where they
 * were, and those gone are shown fading a moment longer, out of the list and of reach (`inert`).
 * Nothing waits for it or reads it: cut short by another drawing, or failing, it leaves the page
 * as drawn. Not at all when the device asks for reduced motion.
 */
import { h } from "./dom";

export const FADE_MS = 200;
const TIMING: KeyframeAnimationOptions = { duration: FADE_MS, easing: "ease-out" };

/** What moves as one piece in a widget or checklist. */
const ROWS = ".widget-list > li, .list-add, .fold-row, .list-done-row, .widget-title, .widget-group, .widget-note, .widget-status, .widget-more";

interface Row {
  el: HTMLElement;
  /** Its place, from the widget's top left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Below 1 when it was still fading in. */
  opacity: number;
  onScreen: boolean;
}

/** Names made unique by their order, so two rows alike are still told apart: `Milk`, `Milk` → `0 Milk`, `1 Milk`. */
export function uniqueKeys(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return `${n} ${name}`;
  });
}

/** The line (from 0) that ticking the task on `line` added under it, its next occurrence; null when none. */
export function addedLine(before: string, after: string, line: number): number | null {
  const was = before.split("\n");
  const now = after.split("\n");
  if (now.length !== was.length + 1) return null;
  let i = line + 1;
  while (i < was.length && was[i] === now[i]) i++;
  return i;
}

function still(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** What a row is, whatever its place: ticked and unticked are two, so one fades into the other. */
function rowName(el: HTMLElement): string {
  if (el.matches(".list-add, .fold-row, .list-done-row")) return el.classList[0]!;
  const text = el.querySelector<HTMLElement>(".list-text")?.dataset.text ?? el.textContent;
  return `${el.className} ${el.querySelector("a")?.pathname ?? ""} ${text}`;
}

function readRows(root: HTMLElement): Map<string, Row> {
  const corner = root.getBoundingClientRect();
  const els = [...root.querySelectorAll<HTMLElement>(ROWS)].filter((el) => {
    // Not what is folded away, already leaving, or inside another row (a widget in an item).
    const fold = el.closest("details:not([open])");
    if ((fold && root.contains(fold) && !el.matches("summary")) || el.closest(".row-ghost")) return false;
    const outer = el.parentElement!.closest<HTMLElement>(ROWS);
    return !outer || outer === root || !root.contains(outer);
  });
  const keys = uniqueKeys(els.map(rowName));
  return new Map(
    els.map((el, i) => {
      const r = el.getBoundingClientRect();
      const onScreen = r.bottom > 0 && r.top < innerHeight;
      return [keys[i]!, { el, x: r.left - corner.left, y: r.top - corner.top, width: r.width, height: r.height, opacity: Number(getComputedStyle(el).opacity), onScreen }];
    }),
  );
}

/** Runs `draw`, which draws rows of `root` again, and fades what it changed. */
export function fadeRows(root: HTMLElement, draw: () => void): void {
  if (still()) return draw();
  const height = root.offsetHeight;
  const before = readRows(root);
  draw();
  const after = readRows(root);
  const newHeight = root.offsetHeight;
  for (const [key, row] of after) {
    const was = before.get(key);
    if (!row.onScreen && !was?.onScreen) continue;
    if (!was) row.el.animate([{ opacity: 0 }, { opacity: row.opacity }], TIMING);
    else if (was.x !== row.x || was.y !== row.y || was.opacity !== row.opacity) {
      row.el.animate([{ transform: `translate(${was.x - row.x}px, ${was.y - row.y}px)`, opacity: was.opacity }, { transform: "none", opacity: row.opacity }], TIMING);
    }
  }
  for (const [key, row] of before) if (!after.has(key) && row.onScreen && row.el.matches("li") && !row.el.isConnected) fadeOut(root, row);
  // What follows in the note slides too.
  if (height !== newHeight) root.animate([{ height: `${height}px` }, { height: `${newHeight}px` }], TIMING);
}

/** The row taken out of the list, shown over its old place while it fades. */
function fadeOut(root: HTMLElement, row: Row): void {
  // What finds rows by their item or line must not find it.
  delete row.el.dataset.item;
  delete row.el.dataset.line;
  const ghost = h("div", { class: "row-ghost", "aria-hidden": "true" }, h("ul", { class: "item-list widget-list" }, row.el));
  ghost.inert = true;
  Object.assign(ghost.style, { left: `${row.x}px`, top: `${row.y}px`, width: `${row.width}px`, height: `${row.height}px` });
  root.append(ghost);
  ghost.animate([{ opacity: row.opacity }, { opacity: 0 }], { ...TIMING, fill: "forwards" });
  // By the clock, not the animation's end, which a hidden page puts off.
  setTimeout(() => ghost.remove(), FADE_MS);
}

/** A list item just added to a note: fades in as what follows makes room. */
export function fadeInItem(li: HTMLElement): void {
  if (still()) return;
  const margin = parseFloat(getComputedStyle(li).marginBottom) || 0;
  li.animate([{ opacity: 0, marginBottom: `${margin - li.offsetHeight}px` }, { opacity: 1, marginBottom: `${margin}px` }], TIMING);
}

/** Something just added within a line: fades in where it is. */
export function fadeIn(el: HTMLElement): void {
  if (!still()) el.animate([{ opacity: 0 }, { opacity: Number(getComputedStyle(el).opacity) }], TIMING);
}

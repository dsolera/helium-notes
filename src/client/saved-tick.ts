/**
 * The small tick on Done (the note's and a template's editor) and on Edit (a note's list changes)
 * once everything is saved, in the place of the dot shown until then (styles.css, `data-state`).
 */

/** How long the tick stays. */
const TICK_MS = 1500;

const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Shows the tick on `button` for a moment, then calls `after`, unless something else is shown first. */
export function showSavedTick(button: HTMLElement, after: () => void): void {
  clearSavedTick(button);
  button.dataset.state = "just-saved";
  timers.set(button, setTimeout(after, TICK_MS));
}

/** Another state is about to be shown, or the view closes. */
export function clearSavedTick(button: HTMLElement): void {
  clearTimeout(timers.get(button));
}

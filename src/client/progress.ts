/**
 * A thin moving line at the top of the screen while a page is being loaded (Requirements: 62):
 * only once it takes a moment, so quick loads do not flicker. For the eye only: pages say
 * "Loading…" in their own text.
 */
import { h } from "./dom";

/** How long loading takes before the line shows. */
export const PROGRESS_AFTER_MS = 250;

let line: HTMLElement | null = null;
let loading = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows the line while `work` lasts, together with any other work under way; answers `work`. */
export function showProgress<T>(work: Promise<T>): Promise<T> {
  if (loading++ === 0) {
    timer = setTimeout(() => {
      line ??= h("div", { class: "progress-line", "aria-hidden": "true" });
      document.body.append(line);
    }, PROGRESS_AFTER_MS);
  }
  const done = () => {
    if (--loading) return;
    clearTimeout(timer);
    line?.remove();
  };
  work.then(done, done);
  return work;
}

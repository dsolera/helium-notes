/**
 * What is a note's own on the page, apart from the notes embedded in it (note-embeds.ts): each
 * embedded note is drawn, and its math, code and headings read, on its own.
 */

/** The elements under `root` matching `selector`, without those inside a note embedded in it. */
export function own<T extends HTMLElement = HTMLElement>(root: HTMLElement, selector: string): T[] {
  const home = root.closest(".note-embed");
  return [...root.querySelectorAll<T>(selector)].filter((el) => (el.parentElement?.closest(".note-embed") ?? null) === home);
}

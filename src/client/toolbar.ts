import { h, isIOS } from "./dom";
import type { EditorAction } from "./editor";
import { canLocate } from "./geolocation";
import { ATTACH_ICON, icon, LOCATION_ICON } from "./header";

export { ATTACH_ICON };

const UNDO_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
/** Undo's arrow, mirrored. */
const REDO_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>';
/** A ticked box: Task, unlike the `[ ]` it writes, reads as a to-do at a glance. */
const TASK_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m8 12.5 3 3 5.5-6.5"/></svg>';
/** Lines, the middle ones pushed right by an arrow: nest the list item (Tab). */
const INDENT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16M11 10h9M11 14h9M4 19h16"/><path d="m4 9 3 3-3 3"/></svg>';
/** Lines, the arrow pointing back left: un-nest the list item (Shift+Tab). */
const OUTDENT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16M11 10h9M11 14h9M4 19h16"/><path d="M7 9l-3 3 3 3"/></svg>';
/** Two chain links: a web link. */
const LINK_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
/** A bar beside lines of text: a quote, as view mode draws one. */
const QUOTE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4v16"/><path d="M10 7h9M10 12h9M10 17h6"/></svg>';

/** Dots before lines: a bulleted list. */
const BULLETS_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6h10M10 12h10M10 18h10"/><circle cx="5" cy="6" r="1" fill="currentColor"/><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="5" cy="18" r="1" fill="currentColor"/></svg>';
/** 1 and 2 before lines: a numbered list. */
const NUMBERS_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 6h9M11 12h9M11 18h9"/><path d="M4 5l1.5-1v6" stroke-width="1.6"/><path d="M3.8 14.6a1.6 1.6 0 0 1 3 .4c0 1.3-3 2.6-3 4.5h3.2" stroke-width="1.6"/></svg>';
/** A box around angle brackets: a block of code, as opposed to Code's inline `a`. */
const CODE_BLOCK_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m10 9.5-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/></svg>';

/** A label drawn as text, with a class to style it (styles.css), or an icon. */
type Label = { text: string; class: string } | { svg: string };

/**
 * Toolbar buttons, in order: an action, its accessible name and its label. Eight fit on a phone,
 * Undo last, at the screen's right edge, with Redo just beyond it, half shown; the rest are
 * reached by scrolling the toolbar sideways (decisions.md).
 */
const BUTTONS: [EditorAction, string, Label][] = [
  ["task", "Task", { svg: TASK_ICON }],
  ["wikilink", "Link to a note", { text: "[[]]", class: "tb-text" }],
  // A tag pill, as tags look in the note: not mistaken for the heading's H.
  ["tag", "Tag", { text: "#tag", class: "tb-tag" }],
  ["due", "Due date", { text: "due", class: "tb-text" }],
  ["attach", "Attach a file or photo", { svg: ATTACH_ICON }],
  ["location", "Insert location", { svg: LOCATION_ICON }],
  ["heading", "Heading", { text: "H", class: "tb-heading" }],
  ["undo", "Undo", { svg: UNDO_ICON }],
  ["redo", "Redo", { svg: REDO_ICON }],
  ["bullets", "Bulleted list", { svg: BULLETS_ICON }],
  ["numbers", "Numbered list", { svg: NUMBERS_ICON }],
  ["indent", "Indent", { svg: INDENT_ICON }],
  ["outdent", "Outdent", { svg: OUTDENT_ICON }],
  ["bold", "Bold", { text: "B", class: "tb-bold" }],
  ["italic", "Italic", { text: "I", class: "tb-italic" }],
  ["highlight", "Highlight", { text: "ab", class: "tb-highlight" }],
  ["link", "Web link", { svg: LINK_ICON }],
  ["quote", "Quote", { svg: QUOTE_ICON }],
  // Code's label is drawn like inline code: in a grey box.
  ["code", "Code", { text: "a", class: "tb-code" }],
  ["codeblock", "Code block", { svg: CODE_BLOCK_ICON }],
];

export interface Toolbar {
  el: HTMLElement;
  /** Marks a button as working (the location being found): drawn pulsing, `aria-pressed`. */
  setBusy(action: EditorAction, busy: boolean): void;
  destroy(): void;
}

/**
 * The formatting toolbar shown while editing on a phone (Requirements: 33), just above the
 * on-screen keyboard. Shown only on touch screens.
 *
 * It is not positioned over the page. While it exists, the `editing` class on <html> turns the
 * app into a fixed column (styles.css): the top bar, the note (the only part that scrolls) and
 * this toolbar, in normal flow at the bottom. The page itself never scrolls, so the browser bars
 * never animate under it.
 *
 * - Android Chrome: `interactive-widget=resizes-content` (index.html) makes the keyboard shrink
 *   the page, so the column, and the toolbar with it, ends above the keyboard. CSS only.
 * - iOS Safari ignores that setting and never resizes the page for the keyboard: there the
 *   column is sized to the visual viewport (the part not covered by the keyboard) with two CSS
 *   variables, updated from the VisualViewport API.
 *
 * Buttons never take the focus, so the keyboard stays open while they are used.
 *
 * @param shell The app's outer element; the toolbar is added at its end.
 */
export function formattingToolbar(shell: Element, onAction: (action: EditorAction) => void): Toolbar {
  // The buttons scroll sideways inside the bar, which keeps its background and border still.
  const scroller = h(
    "div",
    { class: "format-toolbar-scroll" },
    // The position is given only over HTTPS: no location button on the development server.
    ...BUTTONS.filter(([action]) => action !== "location" || canLocate()).map(([action, name, label]) => {
      const button = h("button", { type: "button", tabindex: "-1", "aria-label": name, title: name, "data-action": action });
      button.append("svg" in label ? icon(label.svg) : h("span", { class: label.class, "aria-hidden": "true" }, label.text));
      button.addEventListener("click", () => onAction(action));
      return button;
    }),
  );
  const el = h("div", { class: "format-toolbar", role: "toolbar", "aria-label": "Formatting" }, scroller);
  // Keep the focus (and the keyboard) in the editor, for a touch between the buttons too, which
  // starts a scroll. Cancelling pointerdown does not stop the scroll (only touchstart would).
  el.addEventListener("pointerdown", (e) => e.preventDefault());
  el.addEventListener("mousedown", (e) => e.preventDefault());

  // Fade the edge where more buttons are hidden, so the bar reads as scrollable.
  const edges = () => {
    const max = scroller.scrollWidth - scroller.clientWidth;
    scroller.classList.toggle("more-before", scroller.scrollLeft > 1);
    scroller.classList.toggle("more-after", scroller.scrollLeft < max - 1);
  };
  scroller.addEventListener("scroll", edges, { passive: true });
  const resized = new ResizeObserver(edges);
  resized.observe(scroller);

  const root = document.documentElement;
  root.classList.add("editing");
  shell.append(el);

  const viewport = isIOS() ? window.visualViewport : null;
  const fit = () => {
    if (!viewport) return;
    root.style.setProperty("--app-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--app-height", `${viewport.height}px`);
  };
  viewport?.addEventListener("resize", fit);
  viewport?.addEventListener("scroll", fit);
  fit();

  return {
    el,
    setBusy(action, busy) {
      const button = el.querySelector(`[data-action="${action}"]`);
      button?.classList.toggle("busy", busy);
      button?.setAttribute("aria-pressed", String(busy));
    },
    destroy() {
      resized.disconnect();
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      root.classList.remove("editing");
      root.style.removeProperty("--app-top");
      root.style.removeProperty("--app-height");
      el.remove();
    },
  };
}

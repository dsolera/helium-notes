import { h, isIOS } from "./dom";
import type { EditorAction } from "./editor";
import { canLocate } from "./geolocation";
import { ATTACH_ICON, icon, LOCATION_ICON } from "./header";

export { ATTACH_ICON };

const UNDO_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';

/** Toolbar buttons: an action, its accessible name and its label (Markdown it inserts, or an icon's SVG). */
const BUTTONS: [EditorAction, string, string | { svg: string }][] = [
  ["undo", "Undo", { svg: UNDO_ICON }],
  ["task", "Task", "[ ]"],
  ["wikilink", "Link to a note", "[[ ]]"],
  ["tag", "Tag", "#"],
  ["due", "Due date", "due"],
  ["location", "Insert location", { svg: LOCATION_ICON }],
  ["attach", "Attach a file or photo", { svg: ATTACH_ICON }],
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
  const el = h(
    "div",
    { class: "format-toolbar", role: "toolbar", "aria-label": "Formatting" },
    // The position is given only over HTTPS: no location button on the development server.
    ...BUTTONS.filter(([action]) => action !== "location" || canLocate()).map(([action, name, label]) => {
      const button = h("button", { type: "button", tabindex: "-1", "aria-label": name, title: name, "data-action": action });
      button.append(typeof label === "string" ? h("span", { "aria-hidden": "true" }, label) : icon(label.svg));
      // Keep the focus (and the keyboard) in the editor.
      button.addEventListener("pointerdown", (e) => e.preventDefault());
      button.addEventListener("mousedown", (e) => e.preventDefault());
      button.addEventListener("click", () => onAction(action));
      return button;
    }),
  );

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
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      root.classList.remove("editing");
      root.style.removeProperty("--app-top");
      root.style.removeProperty("--app-height");
      el.remove();
    },
  };
}

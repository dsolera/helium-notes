/**
 * A link to a setting, for every text that names Settings (or Account) because something depends on
 * one there: it opens the page at that setting, highlighted (settings-find.ts). From a dialog it
 * closes the dialog, which would stay over the page.
 */
import { h } from "./dom";
import { FIND_PAGES, settingPage, settingUrl } from "./settings-index";

/** `id`: as in settings-index.ts. `onFollow`: run just before the link is followed. */
export function settingLink(id: string, onFollow?: () => void): HTMLAnchorElement {
  const link = h("a", { href: settingUrl(id), "data-nav": true }, FIND_PAGES[settingPage(id)].title());
  link.addEventListener("click", (event) => {
    // Opened in another tab: this one stays as it is.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onFollow?.();
    link.closest("dialog")?.close();
  });
  return link;
}

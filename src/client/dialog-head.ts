/**
 * The title row of every dialog with a title but the confirmations: its title, and × at the right,
 * which closes it as its Cancel or Close does. One way to close every dialog, in the same place;
 * needed most where it is full screen (Help, Widget, Icon on a phone, `full-on-phone`), with
 * nothing outside it to tap and its own buttons a long scroll away. Confirmations keep their
 * question and its answers only (× would be a third way of saying Cancel); the table of contents
 * sheet keeps its own look. × is a control: showModal focuses it unless the dialog names another
 * (`autofocus`, or focusing a field itself).
 */
import { t } from "../shared/i18n";
import { h } from "./dom";
import { icon } from "./header";

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

export function dialogHead(id: string, title: string, close: () => void): HTMLElement {
  const button = h("button", { type: "button", class: "icon-only dialog-close", title: t("dialog.close"), "aria-label": t("dialog.close") }, icon(CLOSE_ICON));
  button.addEventListener("click", close);
  return h("div", { class: "dialog-head" }, h("h2", { id }, title), button);
}

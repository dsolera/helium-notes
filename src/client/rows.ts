/**
 * The rows the settings-like pages are built of (Account, and the styles Settings and Templates
 * share): groups with a small muted title (and a button at its right, when the group has one),
 * each row with its label, one muted line under it, and its control at the right. Styles:
 * `.settings-*` in styles.css.
 */
import { h } from "./dom";
import { chevron } from "./header";

let groups = 0;

type Child = Node | string | null | undefined | false;

/** A group of rows under a small title, with `action` (a small button) at the title's right. */
export function group(title: string, rows: Node[], action?: Node | false): HTMLElement {
  const id = `rows-group-${++groups}`;
  return h(
    "section",
    { class: "settings-group", "aria-labelledby": id },
    h("div", { class: "settings-group-head" }, h("h2", { id, class: "settings-group-title" }, title), action || null),
    h("div", { class: "settings-rows" }, ...rows),
  );
}

/**
 * A row: its label (bold), the muted line under it, and `control` at its right. `note` is the
 * element of the muted line, so the caller can change it later (a status, an error).
 */
export function row(label: Child | Child[], note: HTMLElement | null, control?: Child): HTMLElement {
  return h(
    "div",
    { class: "settings-row" },
    h(
      "div",
      { class: "settings-row-main" },
      h("div", { class: "settings-row-text" }, h("span", { class: "settings-label" }, ...(Array.isArray(label) ? label : [label])), note),
      control ? h("div", { class: "settings-control" }, control) : null,
    ),
  );
}

/** The muted line under a row's label. */
export function note(...children: Child[]): HTMLParagraphElement {
  return h("p", { class: "settings-note" }, ...children);
}

/**
 * A row that opens another page (Templates, Storage): its label, the muted line under it
 * (`summary`, which the caller may fill in later), an optional value, and a chevron at its right.
 */
export function linkRow(href: string, label: string, summary: HTMLElement, value?: HTMLElement): HTMLElement {
  return h(
    "a",
    { href, "data-nav": true, class: "settings-row settings-link" },
    h(
      "span",
      { class: "settings-row-main" },
      h("span", { class: "settings-row-text" }, h("span", { class: "settings-label" }, label), summary),
      h("span", { class: "settings-control" }, value ?? null, chevron()),
    ),
  );
}

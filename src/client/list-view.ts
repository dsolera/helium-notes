/**
 * List blocks in view mode (Requirements: 49): the placeholder the renderer leaves for a
 * ```list block (markdown.ts) drawn as a list to use without the editor: tick and untick an item
 * (it moves under the open ones at once), remove one with ×, add one in the field under the list,
 * remove every ticked item or untick them all. Each change goes to the note view (`onListOp`),
 * which applies it to the note at once and sends it to the server (note-view.ts).
 *
 * Read only (boxes disabled, no field, no buttons) offline, in the kept copy shown while the
 * server is asked, in the Widget dialog's preview, and for a block not at the top of the note (in a
 * quote or a list item: no `data-block`).
 */
import { h } from "./dom";
import { showToast } from "./toast";
import { cleanItemText, MAX_ITEM_LENGTH, parseListItems, parseListSettings, shownOrder, type ListItem, type ListOp, type ListOpResult } from "../shared/list-block";
import { DONE_FOLD_MIN } from "../shared/widgets";

export interface ListViewOptions {
  /** The note the list is in: its folds opened are remembered by note and block. */
  path: string;
  offline?: boolean;
  keptOnly?: boolean;
  preview?: boolean;
  /**
   * Applies a change to the list block numbered `block` in the note shown, and draws it; null
   * when it cannot be made now. Without it, lists are read only.
   */
  onListOp?: (el: HTMLElement, block: number, op: ListOp) => ListOpResult | null;
  /** A list whose settings cannot be read: the error's place, as for other widgets. */
  onError: (el: HTMLElement, kind: string, error: string) => void;
  /** Its title: a heading one level below the one above (widget-view.ts). */
  title: (el: HTMLElement, text: string) => HTMLElement;
}

/** The ticked items folded under their count that the reader opened, by note and block. */
const openFolds = new Set<string>();

/**
 * Draws a list block in its placeholder, from its settings (`data-info`) and body
 * (`data-query`). Drawn again after each change: the add field, made once, stays where it is, so
 * it keeps the focus and the keyboard stays open while items are added one after the other. The
 * field sits under the open items, the ticked ones below it.
 */
export function drawList(el: HTMLElement, options: ListViewOptions): void {
  const parsed = parseListSettings(el.dataset.info ?? "");
  if ("error" in parsed) {
    options.onError(el, "List", parsed.error);
    return;
  }
  const settings = parsed.settings;
  const items = parseListItems(el.dataset.query ?? "");
  const block = el.dataset.block === undefined ? null : Number(el.dataset.block);
  const live = block !== null && !!options.onListOp && !options.offline && !options.keptOnly && !options.preview;
  const change = (op: ListOp) => (live ? options.onListOp!(el, block, op) : null);
  const foldKey = `${options.path}#${block ?? el.dataset.line}`;

  const row = (i: number) => {
    const item = items[i]!;
    const box = h("input", { type: "checkbox", class: "widget-checkbox", checked: item.checked, disabled: !live });
    box.addEventListener("change", () => {
      if (!change({ op: box.checked ? "check" : "uncheck", item: i, text: item.text })) box.checked = !box.checked;
    });
    const remove =
      live &&
      h(
        "button",
        {
          type: "button",
          class: "list-remove",
          "aria-label": `Remove ${item.text}`,
          title: "Remove",
          onclick: () => removed(item, change({ op: "remove", item: i, text: item.text }), change),
        },
        "×",
      );
    return h(
      "li",
      { class: item.checked ? "list-item done" : "list-item" },
      h("label", { class: "list-label" }, h("span", { class: "widget-box" }, box), h("span", { class: "task-text" }, item.text)),
      remove,
    );
  };

  const { open, done } = shownOrder(items, settings.sort);
  const head: HTMLElement[] = [];
  if (settings.title) head.push(options.title(el, settings.title));
  if (!items.length) head.push(h("p", { class: "widget-status muted" }, "Nothing on the list."));
  if (open.length) head.push(h("ul", { class: "widget-list list-items" }, ...open.map(row)));

  // The ticked items, under the add field, and at their end the two actions on them, small and
  // in text: inside the fold when folded, beside the count when only counted.
  const tail: HTMLElement[] = [];
  if (done.length) {
    const count = `${done.length} done`;
    const actions =
      live &&
      h(
        "span",
        { class: "list-actions" },
        h("button", { type: "button", onclick: () => removed(null, change({ op: "clear" }), change) }, "Remove ticked"),
        h("button", { type: "button", onclick: () => change({ op: "reset" }) }, "Untick all"),
      );
    const list = () => h("ul", { class: "widget-list list-items" }, ...done.map(row));
    if (settings.done === "hide") tail.push(h("div", { class: "list-done-row" }, h("span", { class: "list-count" }, count), actions));
    else if (settings.done === "show" || done.length < DONE_FOLD_MIN) tail.push(list(), ...(actions ? [h("div", { class: "list-done-row" }, actions)] : []));
    else {
      const fold = h("details", { class: "list-fold", open: openFolds.has(foldKey) }, h("summary", {}, count), list(), ...(actions ? [h("div", { class: "list-done-row" }, actions)] : []));
      fold.addEventListener("toggle", () => (fold.open ? openFolds.add(foldKey) : openFolds.delete(foldKey)));
      tail.push(fold);
    }
  }

  // Three parts made once: the open items, the add field and the ticked items. Only the first and
  // last are drawn again, so the field, between them, keeps the focus.
  let top = el.querySelector<HTMLElement>(":scope > .list-open");
  let bottom = el.querySelector<HTMLElement>(":scope > .list-done");
  if (!top || !bottom) {
    top = h("div", { class: "list-open" });
    bottom = h("div", { class: "list-done" });
    el.replaceChildren(top, bottom);
  }
  top.replaceChildren(...head);
  bottom.replaceChildren(...tail);
  const form = el.querySelector<HTMLFormElement>(":scope > .list-add");
  if (live && settings.add && !form) top.after(addForm(change));
  else if (!(live && settings.add)) form?.remove();
}

/** The field under the open items: Enter (or +) adds what is typed, and the field stays ready for the next. */
function addForm(change: (op: ListOp) => ListOpResult | null): HTMLFormElement {
  const input = h("input", {
    type: "text",
    name: "item",
    class: "list-add-input",
    placeholder: "Add an item",
    "aria-label": "Add an item",
    autocomplete: "off",
    autocapitalize: "sentences",
    enterkeyhint: "enter",
    maxlength: String(MAX_ITEM_LENGTH),
  });
  const button = h("button", { type: "submit", class: "list-add-button", "aria-label": "Add", title: "Add" }, "+");
  // Tapping + must not take the focus from the field: the keyboard stays open.
  button.addEventListener("pointerdown", (e) => e.preventDefault());
  button.addEventListener("mousedown", (e) => e.preventDefault());
  const form = h("form", { class: "list-add" }, input, button);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = cleanItemText(input.value);
    if (!text) return;
    const result = change({ op: "add", text });
    if (!result) return;
    input.value = "";
    if (result.ok && result.existing) showToast(`${text}: on the list already`);
  });
  return form;
}

/** After a removal: what went, with Undo, which puts the items back at their places. */
function removed(item: ListItem | null, result: ListOpResult | null, change: (op: ListOp) => ListOpResult | null): void {
  if (!result?.ok || !result.removed?.length) return;
  const items = result.removed;
  const what = item ? `Removed ${item.text}` : items.length === 1 ? "Removed 1 item" : `Removed ${items.length} items`;
  showToast(what, { action: { label: "Undo", run: () => void change({ op: "restore", items }) } });
}

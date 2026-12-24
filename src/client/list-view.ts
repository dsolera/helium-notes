/**
 * List blocks in view mode (Requirements: 49): the placeholder the renderer leaves for a
 * ```list block (markdown.ts) drawn as a list to use without the editor: tick and untick an item
 * with its box (it moves under the open ones at once), edit one's text by tapping it (a link in it
 * opens instead), remove one with ×, add one in the field under the list,
 * remove every ticked item or untick them all. Each change goes to the note view (`onListOp`),
 * which applies it to the note at once and sends it to the server (note-view.ts).
 *
 * Offline too, in the copy kept on this device (offline-note-view.ts): the changes wait on the
 * device until they can be sent (list-outbox.ts), and the list says how many are waiting. Read
 * only (boxes disabled, no field, no buttons) in the kept copy shown while the server is asked, in
 * the Widget dialog's preview, and for a block not at the top of the note (in a quote or a list
 * item: no `data-block`).
 */
import { own } from "./embed-scope";
import { t } from "../shared/i18n";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { showToast } from "./toast";
import { cleanItemText, listBlocks, MAX_ITEM_LENGTH, parseListItems, parseListSettings, plainItemText, shownOrder, type ListItem, type ListOp, type ListOpResult } from "../shared/list-block";
import type { Parser } from "../shared/markdown-parse";
import { createItemRenderer } from "./markdown";
import { listOpsWaiting } from "./list-outbox";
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
  /** The notes and other files there are, for the links in items (those to a missing note look so). */
  targets?: () => { notes: readonly string[]; files: readonly string[] };
  /** A list whose settings cannot be read: the error's place, as for other widgets. */
  onError: (el: HTMLElement, kind: string, error: string) => void;
  /** Its title: a heading one level below the one above (widget-view.ts). */
  title: (el: HTMLElement, text: string) => HTMLElement;
}

let renderItem: ReturnType<typeof createItemRenderer> | null = null;

/**
 * An item's text as shown: its inline Markdown (bold, italic, struck, code, highlight, links)
 * drawn, the rest as text (createItemRenderer: its output is only those tags).
 */
function itemText(text: string, options: ListViewOptions): HTMLSpanElement {
  renderItem ??= createItemRenderer();
  // In a span of its own: the item's box is a flex row, where spaces between the text and a
  // formatted word would be lost.
  const inner = h("span", {});
  inner.innerHTML = renderItem(text, { path: options.path, ...(options.targets?.() ?? { notes: [], files: [] }) });
  // With a mouse, dragging a link moves its item, not the link.
  for (const link of inner.querySelectorAll("a")) link.draggable = false;
  return h("span", { class: "task-text list-text", "data-text": text }, inner);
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
    options.onError(el, t("help.lists"), parsed.error);
    return;
  }
  const settings = parsed.settings;
  const items = parseListItems(el.dataset.query ?? "");
  const block = el.dataset.block === undefined ? null : Number(el.dataset.block);
  const live = block !== null && !!options.onListOp && !options.keptOnly && !options.preview;
  const change = (op: ListOp) => (live ? options.onListOp!(el, block, op) : null);
  const foldKey = `${options.path}#${block ?? el.dataset.line}`;
  // Items keep the order written unless sorted by name: only then can they be moved.
  const movable = live && settings.sort === null;
  if (movable) enableMoving(el, items, change);

  const row = (i: number) => {
    const item = items[i]!;
    // Names in labels and toasts without their marks, as they are shown.
    const name = plainItemText(item.text);
    const box = h("input", { type: "checkbox", class: "widget-checkbox", checked: item.checked, disabled: !live, "aria-label": name });
    box.addEventListener("change", () => {
      if (!change({ op: box.checked ? "check" : "uncheck", item: i, text: item.text })) box.checked = !box.checked;
    });
    // Alt+↑ and Alt+↓ move the item among its group, as the editor moves list items.
    if (movable) {
      box.addEventListener("keydown", (e) => {
        if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        const li = box.closest("li")!;
        const sibling = (e.key === "ArrowUp" ? li.previousElementSibling : li.nextElementSibling) as HTMLElement | null;
        if (!sibling?.dataset.item) return;
        const to = Number(sibling.dataset.item);
        change({ op: "move", item: i, text: item.text, to, toText: items[to]!.text, after: e.key === "ArrowDown" });
        focusItem(el, item.text);
      });
    }
    const remove =
      live &&
      h(
        "button",
        {
          type: "button",
          class: "list-remove",
          "aria-label": t("list.removeItem", { text: name }),
          title: t("list.remove"),
          onclick: () => removed(item, change({ op: "remove", item: i, text: item.text }), change),
        },
        "×",
      );
    // Only the box ticks (its label a 44px square around it); the text is edited where it is.
    const text = itemText(item.text, options);
    if (live) {
      // A button cannot hold links: with some, a group that Enter edits.
      text.setAttribute("role", text.querySelector("a") ? "group" : "button");
      text.tabIndex = 0;
      text.setAttribute("aria-label", t("list.editItem", { text: name }));
      text.addEventListener("click", (e) => {
        if ((e.target as Element).closest("a")) return;
        editItem(text, item, (newText) => change({ op: "edit", item: i, text: item.text, newText }));
      });
      text.addEventListener("keydown", (e) => {
        if (e.target !== text || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        text.click();
      });
    }
    return h("li", { class: item.checked ? "list-item done" : "list-item", "data-item": String(i) }, h("label", { class: "widget-box", title: item.checked ? t("list.untick") : t("list.tick") }, box), text, remove);
  };

  const { open, done } = shownOrder(items, settings.sort);
  const seenDone = () => done.map((i) => ({ item: i, text: items[i]!.text }));
  const head: HTMLElement[] = [];
  if (settings.title) head.push(options.title(el, settings.title));
  if (!items.length) head.push(h("p", { class: "widget-status muted" }, t("list.empty")));
  if (open.length) head.push(h("ul", { class: "widget-list list-items" }, ...open.map(row)));

  // The ticked items, under the add field, and at their end the two actions on them, small and
  // in text: inside the fold when folded, beside the count when only counted.
  const tail: HTMLElement[] = [];
  if (done.length) {
    const count = t("list.done", { count: done.length });
    const actions =
      live &&
      h(
        "span",
        { class: "list-actions" },
        // Only the ticked items shown: one ticked on another device meanwhile stays as it is.
        h("button", { type: "button", onclick: () => removed(null, change({ op: "clear", seen: seenDone() }), change) }, t("list.removeTicked")),
        h("button", { type: "button", onclick: () => change({ op: "reset", seen: seenDone() }) }, t("list.untickAll")),
      );
    const list = () => h("ul", { class: "widget-list list-items" }, ...done.map(row));
    if (settings.done === "hide") tail.push(h("div", { class: "list-done-row" }, h("span", { class: "list-count" }, count), actions));
    else if (settings.done === "show" || done.length < DONE_FOLD_MIN) tail.push(list(), ...(actions ? [h("div", { class: "list-done-row" }, actions)] : []));
    else {
      const fold = h("details", { class: "list-fold", open: openFolds.has(foldKey) }, h("summary", { class: "fold-row" }, h("span", {}, count), foldChevron()), list(), ...(actions ? [h("div", { class: "list-done-row" }, actions)] : []));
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
  // Changes made here that the server has not had yet (offline): how many, under the list.
  const unsent = live ? listOpsWaiting(options.path, block) : 0;
  if (unsent) tail.push(h("p", { class: "widget-status muted list-waiting", role: "status" }, t("list.waiting", { count: unsent })));
  top.replaceChildren(...head);
  bottom.replaceChildren(...tail);
  const form = el.querySelector<HTMLFormElement>(":scope > .list-add");
  if (live && settings.add && !form) top.after(addForm(change));
  else if (!(live && settings.add)) form?.remove();
}

/**
 * A list block drawn again after a change to the note's text (`before` to `after`), in place
 * (`draw`), and the source lines of what follows it in the note moved by the lines it gained or
 * lost, so ticking a task below it, or a link to a line, still finds the right line. False when
 * the block is not in the new text: the note is to be drawn again whole.
 */
export function redrawListBlock(el: HTMLElement, md: Parser, block: number, before: string, after: string, draw: () => void): boolean {
  const token = listBlocks(md.parse(after, {}))[block];
  if (!token) return false;
  el.dataset.query = token.content;
  const delta = after.split("\n").length - before.split("\n").length;
  const from = Number(el.dataset.line);
  const article = el.closest("article");
  if (delta && article) {
    for (const node of own(article, "[data-line]")) {
      const line = Number(node.dataset.line);
      if (Number.isInteger(line) && line > from) node.dataset.line = String(line + delta);
    }
  }
  draw();
  return true;
}

/** The field under the open items: Enter (or +) adds what is typed, and the field stays ready for the next. */
function addForm(change: (op: ListOp) => ListOpResult | null): HTMLFormElement {
  const input = h("input", {
    type: "text",
    name: "item",
    class: "list-add-input",
    placeholder: t("list.addItem"),
    "aria-label": t("list.addItem"),
    autocomplete: "off",
    autocapitalize: "sentences",
    enterkeyhint: "enter",
    maxlength: String(MAX_ITEM_LENGTH),
  });
  const button = h("button", { type: "submit", class: "list-add-button", "aria-label": t("list.add"), title: t("list.add") }, "+");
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
    if (result.ok && result.existing) showToast(t("list.already", { text: plainItemText(text) }));
  });
  return form;
}

/** Puts the focus on the checkbox of the item with this text, once the list is drawn again. */
function focusItem(el: HTMLElement, text: string): void {
  for (const li of el.querySelectorAll<HTMLElement>(".list-item")) {
    if (li.querySelector<HTMLElement>(".list-text")?.dataset.text === text) return li.querySelector<HTMLInputElement>(".widget-checkbox")?.focus();
  }
}

/**
 * An item's text turned into a field in its place: Enter or leaving it saves the text (the list
 * is drawn again with it), Escape puts the item back as it was; emptied, nothing changes.
 */
function editItem(text: HTMLElement, item: ListItem, save: (newText: string) => ListOpResult | null): void {
  const input = h("input", {
    type: "text",
    class: "list-edit-input",
    value: item.text,
    "aria-label": t("list.editItem", { text: plainItemText(item.text) }),
    autocomplete: "off",
    autocapitalize: "sentences",
    enterkeyhint: "done",
    maxlength: String(MAX_ITEM_LENGTH),
  });
  let done = false;
  /** Left by a key, the focus goes back to the item; left by tapping elsewhere, it stays there. */
  const finish = (keep: boolean, byKey: boolean) => {
    if (done) return;
    done = true;
    const newText = cleanItemText(input.value);
    if (keep && newText && newText !== item.text && save(newText)) return;
    input.replaceWith(text);
    if (byKey) text.focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true, true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false, true);
    }
  });
  input.addEventListener("blur", () => finish(true, false));
  text.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/** How long a finger rests on an item before it can be dragged: shorter is a tap or a scroll. */
const LONG_PRESS_MS = 400;
/** How far a finger may wander while pressing, and a mouse must move to start a drag. */
const SLOP_PX = 8;
const MOUSE_SLOP_PX = 5;
/** Near the top or bottom of the screen, a drag scrolls the page, faster closer to the edge. */
const EDGE_PX = 72;
const SCROLL_PX = 12;

/** The list block element whose pointer listeners are set, with the items they currently act on. */
const moving = new WeakMap<HTMLElement, { items: ListItem[]; change: (op: ListOp) => ListOpResult | null }>();

/**
 * Moving items by dragging them within their group (open or ticked): a long press then a drag on
 * a touch screen, a press and a drag with a mouse (a click still ticks). While dragged, the item
 * moves among the others as the pointer passes their middle; dropped, its line moves in the file
 * (`move`, just before the next item in the group, or after the last). The page scrolls near the
 * screen's edges. Set once per block element; the items are updated at each drawing.
 */
function enableMoving(el: HTMLElement, items: ListItem[], change: (op: ListOp) => ListOpResult | null): void {
  const known = moving.get(el);
  moving.set(el, { items, change });
  if (known) return;

  let press: { id: number; x: number; y: number; li: HTMLElement; timer: number | undefined; touch: boolean } | null = null;
  let drag: { id: number; li: HTMLElement; ul: HTMLElement; y: number; order: string[]; frame: number } | null = null;
  /** After a drop, the click the browser sends must not tick the item. */
  let swallowClick = false;

  const start = () => {
    if (!press) return;
    const ul = press.li.parentElement!;
    drag = { id: press.id, li: press.li, ul, y: press.y, order: [...ul.children].map((c) => (c as HTMLElement).dataset.item ?? ""), frame: 0 };
    press = null;
    drag.li.classList.add("dragging");
    el.classList.add("is-dragging");
    el.setPointerCapture(drag.id);
    navigator.vibrate?.(10);
    scroll();
  };

  const cancelPress = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };

  /** The dragged item among the others, before the first whose middle is below the pointer. */
  const place = () => {
    if (!drag) return;
    const others = [...drag.ul.querySelectorAll<HTMLElement>(":scope > .list-item")].filter((li) => li !== drag!.li);
    const next = others.find((li) => {
      const r = li.getBoundingClientRect();
      return drag!.y < r.top + r.height / 2;
    });
    if (next ? drag.li.nextElementSibling !== next : drag.ul.lastElementChild !== drag.li) drag.ul.insertBefore(drag.li, next ?? null);
  };

  /** While dragging near an edge of the screen, the page scrolls, and the item follows the pointer. */
  const scroll = () => {
    if (!drag) return;
    const bottom = window.visualViewport?.height ?? window.innerHeight;
    const speed = drag.y < EDGE_PX ? -SCROLL_PX * (1 - drag.y / EDGE_PX) : drag.y > bottom - EDGE_PX ? SCROLL_PX * (1 - (bottom - drag.y) / EDGE_PX) : 0;
    if (speed) {
      window.scrollBy(0, speed);
      place();
    }
    drag.frame = requestAnimationFrame(scroll);
  };

  const finish = (drop: boolean) => {
    if (!drag) return;
    const { li, ul, order } = drag;
    cancelAnimationFrame(drag.frame);
    if (el.hasPointerCapture(drag.id)) el.releasePointerCapture(drag.id);
    drag = null;
    li.classList.remove("dragging");
    el.classList.remove("is-dragging");
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 0);
    const now = [...ul.children].map((c) => (c as HTMLElement).dataset.item ?? "");
    const { items, change } = moving.get(el)!;
    const i = Number(li.dataset.item);
    const next = li.nextElementSibling as HTMLElement | null;
    const prev = li.previousElementSibling as HTMLElement | null;
    const target = next?.dataset.item ? { to: Number(next.dataset.item), after: false } : prev?.dataset.item ? { to: Number(prev.dataset.item), after: true } : null;
    if (!drop || !target || now.join() === order.join()) {
      // Put back as it was: nothing changes.
      for (const id of order) {
        const child = [...ul.children].find((c) => (c as HTMLElement).dataset.item === id);
        if (child) ul.append(child);
      }
      return;
    }
    if (!change({ op: "move", item: i, text: items[i]!.text, to: target.to, toText: items[target.to]!.text, after: target.after })) {
      for (const id of order) {
        const child = [...ul.children].find((c) => (c as HTMLElement).dataset.item === id);
        if (child) ul.append(child);
      }
    }
  };

  el.addEventListener("pointerdown", (e) => {
    if (drag || press || (e.pointerType === "mouse" && e.button !== 0)) return;
    const target = e.target as Element;
    const li = target.closest<HTMLElement>(".list-item");
    // Not from × or an item being edited, and only items in a list of more than one.
    if (!li || !el.contains(li) || target.closest("button, .list-edit-input") || (li.parentElement?.children.length ?? 0) < 2) return;
    const touch = e.pointerType !== "mouse";
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, li, touch, timer: touch ? window.setTimeout(start, LONG_PRESS_MS) : undefined };
  });

  el.addEventListener("pointermove", (e) => {
    if (drag && e.pointerId === drag.id) {
      drag.y = e.clientY;
      place();
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    // A finger moving before the press is long is a scroll; a mouse moving is a drag.
    if (press.touch && moved > SLOP_PX) cancelPress();
    else if (!press.touch && moved > MOUSE_SLOP_PX) {
      press.y = e.clientY;
      start();
    }
  });

  el.addEventListener("pointerup", (e) => {
    if (drag && e.pointerId === drag.id) finish(true);
    else cancelPress();
  });
  el.addEventListener("pointercancel", () => {
    cancelPress();
    finish(false);
  });
  // While dragging with a finger, the page must not scroll under it (the drag scrolls it near the edges).
  el.addEventListener("touchmove", (e) => drag && e.cancelable && e.preventDefault(), { passive: false });
  // A long press opens no menu, and selects no text, on an item.
  el.addEventListener("contextmenu", (e) => {
    if ((e.target as Element).closest(".list-item")) e.preventDefault();
  });
  el.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}

/** After a removal: what went, with Undo, which puts the items back at their places. */
function removed(item: ListItem | null, result: ListOpResult | null, change: (op: ListOp) => ListOpResult | null): void {
  if (!result?.ok || !result.removed?.length) return;
  const items = result.removed;
  const what = item ? t("list.removed", { text: plainItemText(item.text) }) : t("list.removedItems", { count: items.length });
  showToast(what, { action: { label: t("common.undo"), run: () => void change({ op: "restore", items }) } });
}

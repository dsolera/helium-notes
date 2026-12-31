/**
 * Checklists in view mode (Requirements: 49): the lists after a `[list: checklist]` marker, as the
 * renderer drew them (markdown.ts), turned into a list to use without the editor: tick and untick
 * an item with its box (it moves under the open ones at once), edit one's text by tapping it (a
 * link in it opens instead), remove one with ×, add one in the field under the list, remove every
 * ticked item or untick them all. Each change goes to the note view (`onListOp`), which applies it
 * to the note at once and sends it to the server (note-view.ts).
 *
 * Offline too, in the copy kept on this device (offline-note-view.ts): the changes wait on the
 * device until they can be sent (list-outbox.ts), and the list says how many are waiting. Read
 * only (boxes disabled, no field, no buttons) in the kept copy shown while the server is asked, and
 * in a note embedded in another (no `data-block`).
 */
import { own } from "./embed-scope";
import { t } from "../shared/i18n";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { fadeRows } from "./row-fade";
import { showToast } from "./toast";
import { cleanItemText, MAX_ITEM_LENGTH, parseChecklistOptions, plainItemText, shownOrder, type ListItem, type ListOp, type ListOpResult } from "../shared/checklist";
import { localMinute } from "../shared/values";
import { listOpsWaiting } from "./list-outbox";

export interface ListViewOptions {
  /** The note the list is in: its folds opened are remembered by note and checklist. */
  path: string;
  keptOnly?: boolean;
  /**
   * Applies a change to the checklist numbered `block` in the note shown, and draws it; null
   * when it cannot be made now. Without it, lists are read only.
   */
  onListOp?: (el: HTMLElement, block: number, op: ListOp) => ListOpResult | null;
}

/** An item as the renderer drew it: the text of its first paragraph, and what is under it (sub-items, more text), if anything. */
interface DrawnItem extends ListItem {
  /** In progress or cancelled, as written in the editor: only shown. */
  state: "doing" | "cancelled" | null;
  line: string;
  inner: HTMLElement;
  more: HTMLElement | null;
}

/** Each checklist's items, their elements moved into the new rows at each drawing. */
const drawnItems = new WeakMap<HTMLElement, DrawnItem[]>();

/** What each checklist was last drawn from. */
const drawnFrom = new WeakMap<HTMLElement, { items: DrawnItem[]; options: ListViewOptions; settings: string; unsent: number }>();

/** What ends an item's own text, when it is not in a paragraph (a list without blank lines in its items). */
const BLOCKS = new Set(["UL", "OL", "P", "PRE", "DIV", "TABLE", "BLOCKQUOTE", "SECTION", "DETAILS", "HR", "H1", "H2", "H3", "H4", "H5", "H6"]);

/** Takes the items out of a checklist as the renderer drew it. */
function readItems(el: HTMLElement): DrawnItem[] {
  return [...el.querySelectorAll<HTMLElement>(":scope > ul > li[data-item]")].map((li) => {
    // In a span of its own: the item's text is a flex row, where spaces between the text and a
    // formatted word would be lost.
    const inner = h("span", {});
    const first = li.firstElementChild;
    if (first?.tagName === "P" && !first.previousSibling?.textContent?.trim()) {
      inner.append(...first.childNodes);
      first.remove();
    } else {
      while (li.firstChild && !BLOCKS.has((li.firstChild as Element).tagName)) inner.append(li.firstChild);
    }
    // With a mouse, dragging a link or a picture moves its item, not the link.
    for (const child of inner.querySelectorAll<HTMLElement>("a, img")) child.draggable = false;
    const more = li.firstElementChild ? h("div", { class: "list-more" }, ...li.childNodes) : null;
    const state = li.dataset.state;
    return { text: li.dataset.text ?? "", checked: li.dataset.checked !== undefined, state: state === "doing" || state === "cancelled" ? state : null, line: li.dataset.line ?? "", inner, more };
  });
}

/** The ticked items folded under their count that the reader opened, by note and block. */
const openFolds = new Set<string>();

/**
 * Draws a checklist in the renderer's box, from its options (`data-options`) and items. Drawn
 * again after each change: the add field, made once, stays where it is, so it keeps the focus and
 * the keyboard stays open while items are added one after the other. The field sits under the open
 * items, the ticked ones below it. Asked for again with nothing changed (once a change is sent),
 * it stays as it is: rows still fading, or an item being edited, are not cut short.
 */
export function drawList(el: HTMLElement, options: ListViewOptions): void {
  const { settings, error } = parseChecklistOptions(el.dataset.options ?? "");
  let items = drawnItems.get(el)!;
  if (!items) drawnItems.set(el, (items = readItems(el)));
  const block = el.dataset.block === undefined ? null : Number(el.dataset.block);
  const live = block !== null && !!options.onListOp && !options.keptOnly;
  // Changes made here that the server has not had yet (offline): how many, under the list.
  const unsent = live ? listOpsWaiting(options.path, block) : 0;
  const last = drawnFrom.get(el);
  const from = { items, options, settings: el.dataset.options ?? "", unsent };
  if (last && last.items === items && last.options === options && last.settings === from.settings && last.unsent === unsent) return;
  drawnFrom.set(el, from);
  const change = (op: ListOp) => (live ? options.onListOp!(el, block, op) : null);
  const foldKey = `${options.path}#${block ?? el.dataset.line}`;
  // Items keep the order written unless sorted by name: only then can they be moved.
  const movable = live && settings.sort === null;
  if (movable) enableMoving(el, items, change);
  tickSubItems(el, items, change);

  const row = (i: number) => {
    const item = items[i]!;
    // Names in labels and toasts without their marks, as they are shown.
    const name = plainItemText(item.text);
    const box = h("input", { type: "checkbox", class: item.state ? `widget-checkbox ${item.state}` : "widget-checkbox", checked: item.checked, disabled: !live, "aria-label": item.state ? `${name} (${t(item.state === "doing" ? "task.doing" : "task.cancelled")})` : name });
    box.addEventListener("change", () => {
      if (!change({ op: box.checked ? "check" : "uncheck", item: i, text: item.text, date: localMinute(new Date()) })) box.checked = !box.checked;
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
    const text = h("span", { class: "task-text list-text", "data-text": item.text }, item.inner);
    for (const sub of item.more?.querySelectorAll<HTMLInputElement>(".list-sub") ?? []) sub.disabled = !live || sub.dataset.sub === undefined;
    if (live) {
      // A button cannot hold links: with some, a group that Enter edits.
      text.setAttribute("role", text.querySelector("a") ? "group" : "button");
      text.tabIndex = 0;
      text.setAttribute("aria-label", t("list.editItem", { text: name }));
      text.addEventListener("click", (e) => {
        if ((e.target as Element).closest("a, img, button")) return;
        editItem(text, item, (newText) => change({ op: "edit", item: i, text: item.text, newText }));
      });
      text.addEventListener("keydown", (e) => {
        if (e.target !== text || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        text.click();
      });
    }
    return h("li", { class: item.checked ? "list-item done" : "list-item", "data-item": String(i), "data-line": item.line }, h("label", { class: "widget-box", title: item.state === "cancelled" ? t("task.cancelledOpen") : item.checked ? t("list.untick") : t("list.tick") }, box), h("div", { class: "list-main" }, text, item.more), remove);
  };

  const { open, done } = shownOrder(items, settings.sort);
  const seenDone = () => done.map((i) => ({ item: i, text: items[i]!.text }));
  const head: HTMLElement[] = [];
  if (error) head.push(h("p", { class: "widget-status error" }, error));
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
    else if (settings.done === "show" || done.length < settings.foldFrom) tail.push(list(), ...(actions ? [h("div", { class: "list-done-row" }, actions)] : []));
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
  if (unsent) tail.push(h("p", { class: "widget-status muted list-waiting", role: "status" }, t("list.waiting", { count: unsent })));
  top.replaceChildren(...head);
  bottom.replaceChildren(...tail);
  const form = el.querySelector<HTMLFormElement>(":scope > .list-add");
  if (live && settings.add && !form) top.after(addForm(change));
  else if (!(live && settings.add)) form?.remove();
}

/** The changes that fade: moving is already seen under the finger, and an edited text is where it was typed. */
const FADING = new Set<ListOp["op"]>(["add", "check", "uncheck", "remove", "clear", "reset", "restore"]);

/**
 * A checklist drawn again after a change (`op`) to the note's text (`before` to `after`), in place
 * (`draw`): its items taken from the note rendered anew (`html`), and the source lines of what
 * follows it in the note moved by the lines it gained or lost, so ticking a task below it, or a
 * link to a line, still finds the right line. False when it is not in the new text: the note is to
 * be drawn again whole.
 */
export function redrawChecklist(el: HTMLElement, block: number, before: string, after: string, html: string, op: ListOp, draw: () => void): boolean {
  // A template is inert: nothing in the rest of the note is loaded.
  const template = document.createElement("template");
  template.innerHTML = html;
  const fresh = template.content.querySelector<HTMLElement>(`.list-widget[data-block="${block}"]`);
  if (!fresh) return false;
  const delta = after.split("\n").length - before.split("\n").length;
  const from = Number(el.dataset.line);
  const article = el.closest("article");
  if (delta && article) {
    for (const node of own(article, "[data-line]")) {
      const line = Number(node.dataset.line);
      if (Number.isInteger(line) && line > from && !el.contains(node)) node.dataset.line = String(line + delta);
    }
  }
  el.dataset.line = fresh.dataset.line;
  drawnItems.set(el, readItems(fresh));
  if (FADING.has(op.op)) fadeRows(el, draw);
  else draw();
  return true;
}

/** The checklists listening to the boxes nested in their items, with what those act on now. */
const subItems = new WeakMap<HTMLElement, { items: ListItem[]; change: (op: ListOp) => ListOpResult | null }>();

/** Ticking a box nested in an item: changes that box alone, where it is; the item does not move. */
function tickSubItems(el: HTMLElement, items: ListItem[], change: (op: ListOp) => ListOpResult | null): void {
  const known = subItems.has(el);
  subItems.set(el, { items, change });
  if (known) return;
  el.addEventListener("change", (e) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.classList.contains("list-sub")) return;
    // Not a task of the note's (note-view.ts, toggleTask).
    e.stopPropagation();
    const { items, change } = subItems.get(el)!;
    const item = Number(box.closest<HTMLElement>(".list-item")?.dataset.item);
    const sub = box.dataset.sub;
    const made = items[item] && sub !== undefined && change({ op: box.checked ? "check" : "uncheck", item, text: items[item].text, date: localMinute(new Date()), sub: Number(sub), subText: box.dataset.text ?? "" });
    if (!made) box.checked = !box.checked;
  });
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
  // One longer than what can be added (written in the editor) may stay as long as it is.
  const maxLength = Math.max(MAX_ITEM_LENGTH, item.text.length);
  const input = h("input", {
    type: "text",
    class: "list-edit-input",
    value: item.text,
    "aria-label": t("list.editItem", { text: plainItemText(item.text) }),
    autocomplete: "off",
    autocapitalize: "sentences",
    enterkeyhint: "done",
    maxlength: String(maxLength),
  });
  let done = false;
  /** Left by a key, the focus goes back to the item; left by tapping elsewhere, it stays there. */
  const finish = (keep: boolean, byKey: boolean) => {
    if (done) return;
    done = true;
    const newText = cleanItemText(input.value, maxLength);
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

/** The checklist elements whose pointer listeners are set, with the items they currently act on. */
const moving = new WeakMap<HTMLElement, { items: ListItem[]; change: (op: ListOp) => ListOpResult | null }>();

/**
 * Moving items by dragging them within their group (open or ticked): a long press then a drag on
 * a touch screen, a press and a drag with a mouse (a click still ticks). While dragged, the item
 * moves among the others as the pointer passes their middle; dropped, its line moves in the file
 * (`move`, just before the next item in the group, or after the last). The page scrolls near the
 * screen's edges. Set once per checklist; the items are updated at each drawing.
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

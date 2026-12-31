import { t, tNodes, type PlainKey } from "../shared/i18n";
import { h, isIOS } from "./dom";
import { settingLink } from "./setting-link";
import type { EditorAction } from "./editor";
import { DESKTOP_SWAPS, dimmed, PHONE_SWAPS, PLAIN, swapped, type EditContext, type Swap } from "./toolbar-context";
import { canLocate } from "./geolocation";
import { showToast } from "./toast";
import { applyToolbarShown, setToolbarShown } from "./appearance";
import { ATTACH_ICON, HELP_ICON, icon, LOCATION_ICON, SEARCH_ICON } from "./header";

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
/** Four tiles, one of them lifted out: a widget. */
const WIDGET_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" fill="currentColor"/></svg>';
/** Ticked lines above an open one: a checklist, used in view mode. Unlike Task's single box. */
const CHECKLIST_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 6 1.5 1.5L7.5 4.5M3 13l1.5 1.5 3-3M11.5 6H21M11.5 13H21M11.5 19.5H21"/><circle cx="5" cy="19.5" r="1"/></svg>';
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

/** An SVG icon in the toolbar's size and stroke, from its paths. */
const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

/** A page with a chain link at its corner: a link to a note, beside the web link's plain chain. */
const NOTE_LINK_ICON = svg('<path d="M18 9V7.5L13.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h1"/><path d="M13 3.5V8h4.5"/><path d="M14 13.5h-.5a3.5 3.5 0 0 0 0 7h.5M18 13.5h.5a3.5 3.5 0 0 1 0 7H18M14 17h4"/>');
/** A grid of two columns and three rows: a table. */
const TABLE_ICON = svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M12 9.5v10"/>');
/** A star, as "insert a symbol" is often drawn: an icon (`icon:car`), chosen in the Icon dialog (icon-dialog.ts). */
const ICON_ICON = svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>');
/** A calendar page with one day marked: a due date. The journal's page (header.ts) has a line instead. */
const DUE_ICON = svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><rect x="13" y="13" width="4" height="4" rx="0.75" fill="currentColor" stroke-width="1"/>');
/** Two arrows chasing each other in a loop: a task that comes back (`[repeat: …]`). */
const REPEAT_ICON = svg('<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H20"/><path d="m17 3 3 3-3 3"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H4"/><path d="m7 15-3 3 3 3"/>');
/** A row, a plus above or below it: a new row there. */
const ROW_ABOVE_ICON = svg('<rect x="3.5" y="12.5" width="17" height="8" rx="1.5"/><path d="M12 12.5v8"/><path d="M12 3v6M9 6h6"/>');
const ROW_BELOW_ICON = svg('<rect x="3.5" y="3.5" width="17" height="8" rx="1.5"/><path d="M12 3.5v8"/><path d="M12 15v6M9 18h6"/>');
/** A column, a plus left or right of it: a new column there. */
const COLUMN_LEFT_ICON = svg('<rect x="12.5" y="3.5" width="8" height="17" rx="1.5"/><path d="M12.5 12h8"/><path d="M3 12h6M6 9v6"/>');
const COLUMN_RIGHT_ICON = svg('<rect x="3.5" y="3.5" width="8" height="17" rx="1.5"/><path d="M3.5 12h8"/><path d="M15 12h6M18 9v6"/>');
/** A row, or a column, crossed out: delete it. */
const ROW_DELETE_ICON = svg('<rect x="3.5" y="7.5" width="17" height="9" rx="1.5"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>');
const COLUMN_DELETE_ICON = svg('<rect x="7.5" y="3.5" width="9" height="17" rx="1.5"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>');
/** Lines of text as the column is aligned: all full width while it is not aligned. */
const ALIGN_ICONS: Record<string, string> = {
  none: svg('<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>'),
  left: svg('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'),
  center: svg('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'),
  right: svg('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
};
const ALIGN_NAMES: Record<string, PlainKey> = { none: "toolbar.alignNone", left: "toolbar.alignLeft", center: "toolbar.alignCenter", right: "toolbar.alignRight" };
/** Pipes in straight lines between cells of text: the table tidied. */
const TIDY_ICON = svg('<path d="M3.5 4v16M12 4v16M20.5 4v16"/><path d="M6 8h3M14.5 8h3.5M6 12h2M14.5 12h2M6 16h3M14.5 16h3.5"/>');

/** A chevron to a line, the edge the toolbar goes away to: up on a computer, down on a phone. No stem: that reads as a download. */
const HIDE_UP_ICON = svg('<path d="M5 6h14M6 17l6-6 6 6"/>');
const HIDE_DOWN_ICON = svg('<path d="M5 18h14M6 7l6 6 6-6"/>');

/** A label drawn as text, with a class to style it (styles.css), or an icon. */
type Label = { text: string; class: string } | { svg: string };

/** Each button: its accessible name (a catalog key), its label, and its keyboard shortcut (shown on desktop). */
const ACTIONS: Record<EditorAction, { name: PlainKey; label: Label; keys?: string }> = {
  undo: { name: "toolbar.undo", label: { svg: UNDO_ICON }, keys: "Mod+Z" },
  redo: { name: "toolbar.redo", label: { svg: REDO_ICON }, keys: "Mod+Shift+Z" },
  task: { name: "toolbar.task", label: { svg: TASK_ICON } },
  wikilink: { name: "toolbar.wikilink", label: { svg: NOTE_LINK_ICON }, keys: "[[" },
  // A tag pill, as tags look in the note: not mistaken for the heading's H.
  tag: { name: "toolbar.tag", label: { text: "#tag", class: "tb-tag" }, keys: "#" },
  due: { name: "toolbar.due", label: { svg: DUE_ICON } },
  repeat: { name: "toolbar.repeat", label: { svg: REPEAT_ICON } },
  attach: { name: "toolbar.attach", label: { svg: ATTACH_ICON } },
  location: { name: "toolbar.location", label: { svg: LOCATION_ICON } },
  heading: { name: "toolbar.heading", label: { text: "H", class: "tb-heading" } },
  bullets: { name: "toolbar.bullets", label: { svg: BULLETS_ICON } },
  numbers: { name: "toolbar.numbers", label: { svg: NUMBERS_ICON } },
  indent: { name: "toolbar.indent", label: { svg: INDENT_ICON }, keys: "Tab" },
  outdent: { name: "toolbar.outdent", label: { svg: OUTDENT_ICON }, keys: "Shift+Tab" },
  bold: { name: "toolbar.bold", label: { text: "B", class: "tb-bold" }, keys: "Mod+B" },
  italic: { name: "toolbar.italic", label: { text: "I", class: "tb-italic" }, keys: "Mod+I" },
  strike: { name: "toolbar.strike", label: { text: "S", class: "tb-strike" }, keys: "Mod+Shift+X" },
  highlight: { name: "toolbar.highlight", label: { text: "ab", class: "tb-highlight" } },
  link: { name: "toolbar.link", label: { svg: LINK_ICON }, keys: "Mod+K" },
  quote: { name: "toolbar.quote", label: { svg: QUOTE_ICON } },
  // Code's label is drawn like inline code: in a grey box.
  code: { name: "toolbar.code", label: { text: "a", class: "tb-code" }, keys: "Mod+E" },
  codeblock: { name: "toolbar.codeblock", label: { svg: CODE_BLOCK_ICON } },
  icon: { name: "toolbar.icon", label: { svg: ICON_ICON } },
  widget: { name: "toolbar.widget", label: { svg: WIDGET_ICON } },
  checklist: { name: "toolbar.checklist", label: { svg: CHECKLIST_ICON } },
  help: { name: "toolbar.help", label: { svg: HELP_ICON } },
  find: { name: "toolbar.find", label: { svg: SEARCH_ICON }, keys: "Mod+F" },
  table: { name: "toolbar.table", label: { svg: TABLE_ICON } },
  rowAbove: { name: "toolbar.rowAbove", label: { svg: ROW_ABOVE_ICON } },
  rowBelow: { name: "toolbar.rowBelow", label: { svg: ROW_BELOW_ICON }, keys: "Enter" },
  rowDelete: { name: "toolbar.rowDelete", label: { svg: ROW_DELETE_ICON } },
  columnLeft: { name: "toolbar.columnLeft", label: { svg: COLUMN_LEFT_ICON } },
  columnRight: { name: "toolbar.columnRight", label: { svg: COLUMN_RIGHT_ICON } },
  columnDelete: { name: "toolbar.columnDelete", label: { svg: COLUMN_DELETE_ICON } },
  align: { name: "toolbar.align", label: { svg: ALIGN_ICONS.none! } },
  tidy: { name: "toolbar.tidy", label: { svg: TIDY_ICON } },
};

/**
 * The phone's buttons, in order. Eight fit on a phone, Undo last, at the screen's right edge,
 * with Redo just beyond it, half shown; the rest are reached by scrolling the toolbar sideways
 * (decisions.md). Find comes first after Redo, Help last, before the button that hides the bar. Some change with where the cursor is, in
 * place (PHONE_SWAPS, toolbar-context.ts): on a task, Due and Repeat are on the first screen.
 */
const PHONE: EditorAction[] = [
  "task",
  "wikilink",
  "tag",
  "heading",
  "attach",
  "location",
  "bullets",
  "undo",
  "redo",
  "find",
  "numbers",
  "quote",
  "codeblock",
  "bold",
  "italic",
  "strike",
  "highlight",
  "link",
  "code",
  "icon",
  "widget",
  "checklist",
  "help",
];

/**
 * The desktop's buttons, in groups divided by a thin line; Find is editing, not formatting. Some
 * change with where the cursor is, in place (DESKTOP_SWAPS, toolbar-context.ts), so the row keeps
 * its width. Help is in the top bar instead (header.ts). No table buttons on phones (decisions.md,
 * "Table editing").
 */
const DESKTOP: EditorAction[][] = [
  ["undo", "redo", "find"],
  ["heading", "bold", "italic", "strike", "highlight"],
  ["task", "bullets", "numbers", "checklist", "code", "quote", "codeblock", "table", "widget"],
  ["wikilink", "link", "tag", "location", "attach", "icon"],
];

/**
 * In a table, the table controls take the blocks group's place: blocks do not work in a cell,
 * inline code does. As many buttons as the blocks group, so the toolbar keeps its width. Rows
 * move with Alt+↑/↓.
 */
const TABLE_GROUP: EditorAction[] = ["rowAbove", "rowBelow", "rowDelete", "columnLeft", "columnRight", "columnDelete", "align", "tidy", "code"];
/** The group the table controls replace. */
const BLOCKS = 2;

/** A shortcut as written on this computer: Ctrl+B, or ⌘B on a Mac. */
function shortcut(keys: string): string {
  const mac = /Mac/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);
  if (!mac) return keys.replace("Mod", "Ctrl");
  return keys.replace("Mod+Shift+", "⇧⌘").replace("Mod+", "⌘").replace("Shift+", "⇧").replace("Alt+", "⌥");
}

/** The position is given only over HTTPS: no location button on the development server. */
const canShow = (action: EditorAction) => action !== "location" || canLocate();

/** A button that runs `action` and never takes the focus from the editor. */
function button(action: EditorAction, onAction: (action: EditorAction) => void, desktop: boolean): HTMLButtonElement {
  const { label, keys } = ACTIONS[action];
  const name = t(ACTIONS[action].name);
  const title = desktop && keys ? `${name} (${shortcut(keys)})` : name;
  const el = h("button", { type: "button", tabindex: "-1", "aria-label": name, title, "data-action": action });
  // Only real shortcuts: `[[` and `#` are typed, not pressed.
  if (desktop && keys && /Mod|Tab|Alt/.test(keys)) el.setAttribute("aria-keyshortcuts", keys.replace("Mod", "Control").replace("↑", "ArrowUp").replace("↓", "ArrowDown"));
  // Find stays pressed while its bar is open (setPressed).
  if (action === "find") el.setAttribute("aria-pressed", "false");
  el.append("svg" in label ? icon(label.svg) : h("span", { class: `toolbar-label ${label.class}`, "aria-hidden": "true" }, label.text));
  // Not `disabled`, which would let a click on it take the focus from the editor.
  if (action === "undo" || action === "redo") el.setAttribute("aria-disabled", "true");
  el.addEventListener("click", () => {
    if (el.getAttribute("aria-disabled") === "true") return;
    // Unavailable for now (setUnavailable): says why instead.
    if (el.dataset.unavailable) return void showToast(el.dataset.unavailable);
    onAction(action);
  });
  return el;
}

/** Marks Undo and Redo in `bar` as available or not. */
function markHistory(bar: HTMLElement, undo: boolean, redo: boolean): void {
  bar.querySelector('[data-action="undo"]')?.setAttribute("aria-disabled", String(!undo));
  bar.querySelector('[data-action="redo"]')?.setAttribute("aria-disabled", String(!redo));
}

/** Marks a button unavailable for now, with why (Toolbar.setUnavailable), or usable again. */
function markUnavailable(bar: HTMLElement, action: EditorAction, why: string | null): void {
  const button = bar.querySelector<HTMLElement>(`[data-action="${action}"]`);
  if (!button) return;
  if (why) button.dataset.unavailable = why;
  else delete button.dataset.unavailable;
}

/** The buttons for `actions`, each that shares its place followed by the other one, hidden for now. */
function buttons(actions: readonly EditorAction[], swaps: readonly Swap[], onAction: (action: EditorAction) => void, desktop: boolean): HTMLButtonElement[] {
  return actions.flatMap((action) => {
    const other = swaps.find(([text]) => text === action)?.[1];
    return [button(action, onAction, desktop), ...(other ? [button(other, onAction, desktop)] : [])];
  });
}

/** Shows the buttons that fit where the cursor is, and dims those that do not work there. */
function markContext(bar: HTMLElement, context: EditContext, swaps: readonly Swap[], phone: boolean): void {
  const find = (action: EditorAction) => bar.querySelector<HTMLElement>(`[data-action="${action}"]`);
  for (const swap of swaps) {
    const other = swapped(swap, context, phone);
    find(swap[0])?.toggleAttribute("hidden", other);
    find(swap[1])?.toggleAttribute("hidden", !other);
  }
  for (const el of bar.querySelectorAll<HTMLElement>("[data-action]")) {
    const action = el.dataset.action as EditorAction;
    if (action === "undo" || action === "redo" || el.closest("[data-table]")) continue;
    if (dimmed(action, context)) el.setAttribute("aria-disabled", "true");
    else el.removeAttribute("aria-disabled");
  }
}

/** Keeps the focus (and a phone's keyboard) in the editor when the bar is pressed anywhere. */
function keepFocus(el: HTMLElement): void {
  el.addEventListener("pointerdown", (e) => e.preventDefault());
  el.addEventListener("mousedown", (e) => e.preventDefault());
}

/**
 * The button that hides the toolbar on this device, until Settings shows it again: the toast says
 * so, and undoes it, giving the focus (and a phone's keyboard) back to the editor.
 */
function hideButton(desktop: boolean): HTMLButtonElement {
  const name = t("toolbar.hide");
  const el = h("button", { type: "button", tabindex: "-1", class: "toolbar-hide", "aria-label": name, title: name }, icon(desktop ? HIDE_UP_ICON : HIDE_DOWN_ICON));
  el.addEventListener("click", () => {
    const focused = document.activeElement;
    setToolbarShown(false);
    showToast(tNodes("toolbar.hidden", { settings: settingLink("editor-toolbar") }), {
      action: {
        label: t("common.undo"),
        run: () => {
          setToolbarShown(true);
          if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
        },
      },
    });
  });
  return el;
}

/** Marks a button as on (Find, while its bar is open). */
function markPressed(bar: HTMLElement, action: EditorAction, pressed: boolean): void {
  bar.querySelector(`[data-action="${action}"]`)?.setAttribute("aria-pressed", String(pressed));
}

export interface Toolbar {
  el: HTMLElement;
  /**
   * Where the editor's Find bar goes (editor-find.ts): on a computer, a row of the top bar under
   * the buttons; on a touch screen, just above this toolbar, so above the keyboard.
   */
  findHost: HTMLElement;
  /** Marks a button as working (the location being found): drawn pulsing, `aria-pressed`. */
  setBusy(action: EditorAction, busy: boolean): void;
  /**
   * A button that cannot be used now (attaching offline): faint as Undo with nothing to undo, a
   * tap saying `why` in a toast; null makes it usable again.
   */
  setUnavailable(action: EditorAction, why: string | null): void;
  /** Marks a button as on (Find, while its bar is open). */
  setPressed(action: EditorAction, pressed: boolean): void;
  /** Undo and Redo: dimmed, and doing nothing, while there is nothing to undo or redo. */
  setHistory(undo: boolean, redo: boolean): void;
  /** Where the cursor is: the buttons that fit there, on a computer the table controls in a table. */
  setContext(context: EditContext): void;
  destroy(): void;
}

/**
 * The formatting toolbar shown while editing (Requirements: 33): on a computer, a row of every
 * button, in groups, under the top bar's own (see desktopToolbar); on a touch screen, above the
 * on-screen keyboard, as follows.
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
 * Hidden on this device (its last button, or Settings), it is still there, not shown (styles.css):
 * the layout, the place of the Find bar and the buttons' state are as with it.
 *
 * @param shell The app's outer element; the toolbar is added at its end (on a computer, to its top bar).
 * @param omit Buttons left out: attaching and the location, in a template (template-view.ts).
 */
export function formattingToolbar(shell: Element, onAction: (action: EditorAction) => void, omit: readonly EditorAction[] = []): Toolbar {
  const available = (action: EditorAction) => canShow(action) && !omit.includes(action);
  applyToolbarShown();
  if (!matchMedia("(pointer: coarse)").matches) return desktopToolbar(shell, onAction, available);
  // The buttons scroll sideways inside the bar, which keeps its background and border still.
  const scroller = h("div", { class: "format-toolbar-scroll" }, ...buttons(PHONE.filter(available), PHONE_SWAPS, onAction, false), hideButton(false));
  const el = h("div", { class: "format-toolbar", role: "toolbar", "aria-label": t("toolbar.formatting") }, scroller);
  // A touch between the buttons too, which starts a scroll. Cancelling pointerdown does not stop
  // the scroll (only touchstart would).
  keepFocus(el);

  // Fade the edge where more buttons are hidden, so the bar reads as scrollable.
  const edges = () => {
    const max = scroller.scrollWidth - scroller.clientWidth;
    scroller.classList.toggle("more-before", scroller.scrollLeft > 1);
    scroller.classList.toggle("more-after", scroller.scrollLeft < max - 1);
  };
  scroller.addEventListener("scroll", edges, { passive: true });
  const resized = new ResizeObserver(edges);
  resized.observe(scroller);

  markContext(el, PLAIN, PHONE_SWAPS, true);

  const root = document.documentElement;
  root.classList.add("editing");
  const findHost = h("div", { class: "find-host" });
  shell.append(findHost, el);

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
    findHost,
    setHistory: (undo, redo) => markHistory(el, undo, redo),
    setUnavailable: (action, why) => markUnavailable(el, action, why),
    setBusy(action, busy) {
      const button = el.querySelector(`[data-action="${action}"]`);
      button?.classList.toggle("busy", busy);
      button?.setAttribute("aria-pressed", String(busy));
    },
    setPressed: (action, pressed) => markPressed(el, action, pressed),
    // No table controls on phones: Enter, Indent and Outdent work in tables there.
    setContext: (context) => markContext(el, context, PHONE_SWAPS, true),
    destroy() {
      findHost.remove();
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

/**
 * The computer's toolbar: its buttons, in groups, as a second row of the top bar, which stays at
 * the top while the page scrolls. No scrolling: on a narrow window the groups wrap onto another
 * row. Each button's tooltip gives its keyboard shortcut, when it has one.
 */
function desktopToolbar(shell: Element, onAction: (action: EditorAction) => void, available: (action: EditorAction) => boolean): Toolbar {
  const groups = DESKTOP.map((group) =>
    h("div", { class: "desktop-toolbar-group", role: "group" }, ...buttons(group.filter(available), DESKTOP_SWAPS, onAction, true)),
  );
  const blocks = groups[BLOCKS]!;
  const tableGroup = h("div", { class: "desktop-toolbar-group", role: "group", "aria-label": t("toolbar.table"), "data-table": true, hidden: true }, ...TABLE_GROUP.map((a) => button(a, onAction, true)));
  groups.splice(BLOCKS + 1, 0, tableGroup);
  // The groups sit in a box shifted left by one divider, whose left strip is clipped, so the group
  // that starts a row (the first, or one wrapped) has its divider cut off.
  const el = h("div", { class: "desktop-toolbar", role: "toolbar", "aria-label": t("toolbar.formatting") }, h("div", { class: "desktop-toolbar-groups" }, ...groups), hideButton(true));
  keepFocus(el);
  markContext(el, PLAIN, DESKTOP_SWAPS, false);
  const findHost = h("div", { class: "find-host" });
  (shell.querySelector(".topbar") ?? shell).append(el, findHost);
  return {
    el,
    findHost,
    setHistory: (undo, redo) => markHistory(el, undo, redo),
    setUnavailable: (action, why) => markUnavailable(el, action, why),
    setBusy(action, busy) {
      const b = el.querySelector(`[data-action="${action}"]`);
      b?.classList.toggle("busy", busy);
      b?.setAttribute("aria-pressed", String(busy));
    },
    setPressed: (action, pressed) => markPressed(el, action, pressed),
    setContext(context) {
      const { table } = context;
      markContext(el, context, DESKTOP_SWAPS, false);
      blocks.hidden = Boolean(table);
      tableGroup.hidden = !table;
      if (!table) return;
      // The Align button shows how its column is aligned now.
      const align = table.align ?? "none";
      const button = tableGroup.querySelector('[data-action="align"]')!;
      if (button.getAttribute("data-align") === align) return;
      const name = t("toolbar.alignNow", { align: t(ALIGN_NAMES[align]!) });
      button.setAttribute("data-align", align);
      button.setAttribute("aria-label", name);
      button.setAttribute("title", name);
      button.replaceChildren(icon(ALIGN_ICONS[align]!));
    },
    destroy() {
      findHost.remove();
      el.remove();
    },
  };
}

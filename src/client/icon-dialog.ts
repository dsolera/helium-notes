/**
 * The Icon dialog (Requirements: 51), opened by the toolbar's Icon button: every icon, to find one
 * without knowing its name. A search (ranked as the suggestions are, icon-completion.ts: name,
 * word of the name, Font Awesome's search terms), a menu of Font Awesome's categories (with Brands,
 * which they mostly leave out), an Outline switch for the icons that have that style, and the
 * icons used last on this device first. A tap writes `icon:name` at the cursor and closes it.
 * Opened on an icon, it starts with that one searched for, and the one chosen takes its place.
 *
 * The tiles' SVG is drawn only as they come into view: drawing 2,000 at once is slow on a phone.
 * The sets, terms and categories are loaded when it opens (chunks kept by the service worker once
 * used); offline before then, it says so.
 */
import { t } from "../shared/i18n";
import { formatNumber } from "../shared/format";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { IconifyJSON } from "@iconify/types";
import { h } from "./dom";
import { readCookie, writeCookie } from "./device-cookie";
import { dialogHead } from "./dialog-head";
import { iconAtSelection, iconData, rankIcons, type IconData, type IconEntry } from "./icon-completion";
import { GLUES_BEFORE_ICON, iconSvg, iconText } from "../shared/icons";

/** The icons used last on this device, as written after `icon:` (`car`, `bell/outline`), latest first. */
const RECENT_COOKIE = "helium-recent-icons";
export const MAX_RECENT = 16;

/** A category from Font Awesome's metadata (icon-categories.json). */
export interface IconCategory {
  label: string;
  icons: string[];
}

/** What the dialog shows: a search, a category (`all`, `brands` or a category's label), outline only. */
export interface IconFilter {
  query: string;
  category: string;
  outline: boolean;
}

/** An icon as a tile: its name, and whether it is drawn and written in the outline style. */
export interface IconTile {
  name: string;
  outline: boolean;
}

/** A titled run of tiles. */
export interface IconSection {
  title: string | null;
  tiles: IconTile[];
}

/** How an icon is written after `icon:`. */
export const tileText = (t: IconTile) => t.name + (t.outline ? "/outline" : "");

/**
 * The sections to show: with a search, its results (in the category chosen); without one, the
 * category's icons by name, and for All the recent ones first. With Outline, only icons that
 * have that style, drawn in it.
 */
export function dialogSections(entries: readonly IconEntry[], categories: readonly IconCategory[], recent: readonly string[], filter: IconFilter): IconSection[] {
  const query = filter.query.trim().toLowerCase().replace(/^icon:/, "").replace(/\s+/g, "-");
  const category = categories.find((c) => c.label === filter.category);
  const inCategory = category ? new Set(category.icons) : null;
  const wanted = (e: IconEntry) => (!filter.outline || e.outline) && (filter.category === "brands" ? e.brand : inCategory ? inCategory.has(e.name) : true);
  const tile = (e: IconEntry): IconTile => ({ name: e.name, outline: filter.outline });
  const found = rankIcons(entries.filter(wanted), query).map((r) => tile(r.entry));
  if (query || filter.category !== "all") return [{ title: null, tiles: found }];
  const byName = new Map(entries.map((e) => [e.name, e]));
  const recentTiles = recent
    .map((text) => ({ name: text.replace(/\/outline$/, ""), outline: text.endsWith("/outline") }))
    .filter((t) => byName.has(t.name) && (!t.outline || byName.get(t.name)!.outline) && (!filter.outline || t.outline));
  return recentTiles.length ? [{ title: t("icons.recent"), tiles: recentTiles }, { title: t("icons.all"), tiles: found }] : [{ title: null, tiles: found }];
}

/** `recent` with `text` first, once, at most MAX_RECENT. */
export function withRecent(recent: readonly string[], text: string): string[] {
  return [text, ...recent.filter((r) => r !== text)].slice(0, MAX_RECENT);
}

function readRecent(): string[] {
  return (readCookie(RECENT_COOKIE) ?? "").split(" ").filter((t) => /^[a-z0-9-]+(\/outline)?$/.test(t));
}

/**
 * The text written for `icon:` + `text` between `before` and `after` (the characters on either
 * side of the cursor, "" at the ends): a space before it when the one before would glue to it, so
 * it stays an icon, and a space after it unless one is there already.
 */
export function iconInsertion(before: string, after: string, text: string): string {
  return (before && GLUES_BEFORE_ICON.test(before) ? " " : "") + `icon:${text}` + (after && /\s/.test(after) ? "" : " ");
}

/** The change that writes the icon chosen: in place of the one the cursor is on, else of the selection. */
export function iconChange(state: EditorState, tile: IconTile): { from: number; to: number; insert: string } {
  const on = iconAtSelection(state);
  if (on) return { from: on.from, to: on.to, insert: iconText(tile.name, tile.outline) };
  const { from, to } = state.selection.main;
  return { from, to, insert: iconInsertion(state.sliceDoc(from - 1, from), state.sliceDoc(to, to + 1), tileText(tile)) };
}

/** The toolbar's Icon button: the dialog, starting from the icon the cursor is on, if any, and the one chosen written. */
export function insertIcon(view: EditorView): void {
  showIconDialog({
    current: iconAtSelection(view.state),
    onPick: (tile) => {
      const { from, to, insert } = iconChange(view.state, tile);
      view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input", scrollIntoView: true });
    },
    onClose: () => view.focus(),
  });
}

export interface IconDialogOptions {
  /** The icon to start from: its name in the search, and Outline on when it is in that style. */
  current?: IconTile | null;
  onPick: (tile: IconTile) => void;
  onClose?: () => void;
}

/** How long the search rests before the grid is drawn again. */
const SEARCH_DELAY_MS = 120;

export function showIconDialog(options: IconDialogOptions): void {
  if (document.querySelector(".icon-dialog")) return;
  const touch = matchMedia("(pointer: coarse)").matches;
  const search = h("input", {
    type: "search",
    class: "icon-dialog-search",
    placeholder: t("icons.searchPlaceholder"),
    "aria-label": t("icons.search"),
    autocapitalize: "off",
    autocomplete: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  search.value = options.current?.name ?? "";
  const category = h("select", { class: "icon-dialog-category", "aria-label": t("icons.category") }, h("option", { value: "all" }, t("icons.all")), h("option", { value: "brands" }, t("icons.brands")));
  const outline = h("button", { type: "button", class: "icon-dialog-outline", "aria-pressed": String(!!options.current?.outline) }, t("icons.outline"));
  const status = h("p", { class: "icon-dialog-status muted", role: "status" }, t("icons.loading"));
  const grid = h("div", { class: "icon-dialog-grid" });
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone icon-dialog", "aria-labelledby": "icon-dialog-title" },
    dialogHead("icon-dialog-title", t("toolbar.icon"), () => dialog.close()),
    h("div", { class: "icon-dialog-filters" }, search, h("div", { class: "icon-dialog-row" }, category, outline)),
    status,
    grid,
  );
  dialog.addEventListener("close", () => {
    observer.disconnect();
    dialog.remove();
    options.onClose?.();
  });

  let loaded: (IconData & { categories: IconCategory[] }) | null = null;
  // Each tile's SVG once it comes into view (or near it).
  const observer = new IntersectionObserver(
    (seen) => {
      for (const s of seen) {
        if (!s.isIntersecting || !loaded) continue;
        const tile = s.target as HTMLElement;
        observer.unobserve(tile);
        const set: IconifyJSON = tile.hasAttribute("data-outline") ? loaded.regular : loaded.fa;
        // Safe: the bundled set's markup (icons.ts).
        tile.querySelector(".icon-tile-svg")!.innerHTML = iconSvg(set, tile.dataset.name!) ?? "";
      }
    },
    { root: grid, rootMargin: "200px 0px" },
  );

  function pick(tile: IconTile): void {
    writeCookie(RECENT_COOKIE, withRecent(readRecent(), tileText(tile)).join(" "));
    dialog.close();
    options.onPick(tile);
  }

  function tileButton(t: IconTile): HTMLButtonElement {
    const text = tileText(t);
    const b = h(
      "button",
      { type: "button", class: "icon-tile", title: `icon:${text}`, "aria-label": t.name.replaceAll("-", " ") + (t.outline ? " outline" : ""), "data-name": t.name, "data-outline": t.outline },
      h("span", { class: "icon-tile-svg", "aria-hidden": "true" }),
      // The name alone: with Outline on, every tile is in that style, as the button says.
      h("span", { class: "icon-tile-name", "aria-hidden": "true" }, t.name),
    );
    b.addEventListener("click", () => pick(t));
    observer.observe(b);
    return b;
  }

  function draw(): void {
    if (!loaded) return;
    observer.disconnect();
    const filter = { query: search.value, category: category.value, outline: outline.getAttribute("aria-pressed") === "true" };
    const sections = dialogSections(loaded.entries, loaded.categories, readRecent(), filter);
    const count = sections.at(-1)!.tiles.length;
    status.textContent = t("icons.count", { count });
    grid.replaceChildren(
      ...sections.flatMap((s) => [
        ...(s.title ? [h("h3", { class: "icon-dialog-section" }, s.title)] : []),
        h("div", { class: "icon-dialog-tiles", role: "group", "aria-label": s.title ?? t("icons.icons") }, ...s.tiles.map(tileButton)),
      ]),
    );
    grid.scrollTop = 0;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(draw, SEARCH_DELAY_MS);
  });
  search.addEventListener("keydown", (e) => {
    // Enter takes the first icon; ↓ goes into the grid.
    const first = grid.querySelector<HTMLButtonElement>(".icon-tile");
    if (e.key === "Enter" && first) {
      e.preventDefault();
      clearTimeout(timer);
      draw();
      grid.querySelector<HTMLButtonElement>(".icon-tile")?.click();
    } else if (e.key === "ArrowDown" && first) {
      e.preventDefault();
      first.focus();
    }
  });
  category.addEventListener("change", draw);
  outline.addEventListener("click", () => {
    outline.setAttribute("aria-pressed", String(outline.getAttribute("aria-pressed") !== "true"));
    draw();
  });
  grid.addEventListener("keydown", (e) => moveInGrid(e, grid, search));

  document.body.append(dialog);
  dialog.showModal();
  // On a phone the keyboard would cover the icons: the search is a tap away (showModal focuses ×).
  // Its text selected, so typing looks for another icon.
  if (!touch) search.select();

  Promise.all([iconData(), import("./icon-categories.json").then((m) => m.default as IconCategory[])]).then(
    ([data, categories]) => {
      loaded = { ...data, categories };
      category.append(...categories.map((c) => h("option", { value: c.label }, c.label)));
      draw();
    },
    () => {
      status.textContent = t("icons.offline");
    },
  );
}

/** Arrows move between tiles: ← → to the one before or after, ↑ ↓ a row up or down (to the search from the first row). */
function moveInGrid(e: KeyboardEvent, grid: HTMLElement, search: HTMLInputElement): void {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
  const tiles = [...grid.querySelectorAll<HTMLButtonElement>(".icon-tile")];
  const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  const here = tiles[at]!.getBoundingClientRect();
  let next: HTMLButtonElement | undefined;
  if (e.key === "ArrowLeft") next = tiles[at - 1];
  else if (e.key === "ArrowRight") next = tiles[at + 1];
  else {
    // The nearest tile in the next row up or down, by its centre.
    const down = e.key === "ArrowDown";
    const rows = tiles.filter((t) => {
      const r = t.getBoundingClientRect();
      return down ? r.top > here.top + 1 : r.top < here.top - 1;
    });
    const rowTop = rows.length ? (down ? Math.min(...rows.map((t) => t.getBoundingClientRect().top)) : Math.max(...rows.map((t) => t.getBoundingClientRect().top))) : null;
    const centre = here.left + here.width / 2;
    next = rows
      .filter((t) => Math.abs(t.getBoundingClientRect().top - rowTop!) < 1)
      .sort((a, b) => Math.abs(a.getBoundingClientRect().left + a.offsetWidth / 2 - centre) - Math.abs(b.getBoundingClientRect().left + b.offsetWidth / 2 - centre))[0];
    if (!next && !down) return search.focus();
  }
  next?.focus();
  next?.scrollIntoView({ block: "nearest" });
}

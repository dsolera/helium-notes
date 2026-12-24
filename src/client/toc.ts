import { own } from "./embed-scope";
import { t } from "../shared/i18n";
import { readCookie, writeCookie } from "./device-cookie";
import { h } from "./dom";
import { icon } from "./header";
import { headingSlug } from "../shared/links";
import type { Editor } from "./editor";
import { uniqueAnchor } from "./markdown";

/**
 * The note's table of contents in view mode (Requirements: 4; decisions.md, "Table of
 * contents"): a column of short dashes at the right edge, one per heading, longer for higher
 * levels, the section being read in the accent colour. With a mouse it opens into the list of
 * headings on hover (or a click, or the keyboard); on touch screens it shows while the page
 * scrolls, and a tap opens the list as a sheet at the bottom. A heading in the list scrolls the
 * page to it and puts its anchor in the address. While editing (Requirements: 4; decisions.md,
 * "Table of contents while editing") the same table lists the headings of the text being written,
 * and choosing one scrolls the editor to its line. Where the headings come from, and how to get
 * to one, is a TocSource.
 *
 * With a mouse, the list can be pinned (decisions.md, "Pinning the table of contents"): it then
 * stays open beside the note, in the margin right of the text column, instead of the dashes.
 * Only while that margin is wide enough (canPin); per device (a cookie); a narrower window shows
 * the dashes again, and the list pinned once there is room.
 */

/** A heading of the note, as the table of contents lists it. */
export interface TocHeading {
  level: number;
  text: string;
  anchor: string;
  /** Whether it is the first thing in the note, where its title goes. */
  top?: boolean;
}

/** A listed heading and how far it is indented: 0 to 3; `at` is its place among all the headings. */
export interface TocEntry extends TocHeading {
  depth: number;
  at: number;
}

/** Fewer headings than this: no table of contents, as a single one needs no list to get to it. */
export const TOC_MIN = 2;

/** How much of a heading must be on the first screen for it to count as seen there, in px: a line. */
const HEADING_LINE = 24;

/**
 * Whether the table of contents is worth showing: a listed heading starts below the first screen
 * (the fold), so the note cannot be seen whole without scrolling to it. `tops` are where the
 * headings would be from the top of the window with the note scrolled to its top.
 */
export function belowFold(tops: readonly number[], windowHeight: number): boolean {
  return tops.some((t) => t + HEADING_LINE > windowHeight);
}

/**
 * The headings listed: every one, the note's `#` title too (a first heading that is the note's only
 * `#`; with several, they are all at the outer level, none a title), but counted apart: of the others, the three highest levels,
 * indented by rank, so a note with `##` and `####` only indents once, and none below TOC_MIN of
 * them, so a title and one section make no table. The title is at the outer level, the others one
 * in (depth 1 to 3).
 */
export function tocEntries(headings: readonly TocHeading[]): TocEntry[] {
  const first = headings[0];
  const titled = first?.level === 1 && headings.filter((x) => x.level === 1).length === 1;
  const rest = headings.map((x, at) => ({ ...x, at })).slice(titled ? 1 : 0);
  const levels = [...new Set(rest.map((x) => x.level))].sort((a, b) => a - b).slice(0, 3);
  const shift = titled ? 1 : 0;
  const entries = rest.filter((x) => levels.includes(x.level)).map((x) => ({ ...x, depth: levels.indexOf(x.level) + shift }));
  if (entries.length < TOC_MIN) return [];
  return titled ? [{ ...first, at: 0, depth: 0 }, ...entries] : entries;
}

/**
 * The heading to mark: the first one on screen, its top between `top` (the top bar's bottom) and
 * `bottom` (the window's). With none on screen, the section being read: the last heading above
 * `top`; -1 above the first.
 */
export function currentIndex(tops: readonly number[], top: number, bottom: number): number {
  const visible = tops.findIndex((t) => t >= top && t < bottom);
  if (visible >= 0) return visible;
  return tops.findLastIndex((t) => t < top);
}

/** The heading with this anchor in the note, if any (anchors are attributes: see markdown.ts). */
export function headingAt(article: HTMLElement, anchor: string): HTMLElement | null {
  return article.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`);
}

/**
 * Scrolls the page so the heading starts just under the top bar, and puts its anchor in the
 * address, replacing it (no history entry: Back leaves the note, as before).
 */
export function scrollToHeading(heading: HTMLElement, topBarBottom: number, smooth: boolean): void {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({
    top: heading.getBoundingClientRect().top + window.scrollY - topBarBottom - 8,
    behavior: smooth && !reduced ? "smooth" : "instant",
  });
  const hash = `#${encodeURIComponent(heading.dataset.anchor ?? "")}`;
  if (location.hash !== hash) history.replaceState(history.state, "", location.pathname + location.search + hash);
}

/** Where a table of contents gets its headings from, and how it gets to one. */
export interface TocSource {
  /** All the headings now, in order. */
  headings(): TocHeading[];
  /** How far down the window each heading of `headings()` starts, in px, in the same order. */
  tops(): number[];
  /** How far the note is scrolled, in px: `tops()` plus this is where they are with the note at its top. */
  scrolled(): number;
  /** Goes to the heading at this place among `headings()`. */
  goTo(index: number): void;
  /** Calls `changed` whenever the headings may have changed; returns what stops it. */
  watch?(changed: () => void): () => void;
}

/** The headings of the note on the page, widget titles included (they get an anchor here), those of notes embedded in it left out. */
export function articleSource(article: HTMLElement, topBarBottom: () => number): TocSource {
  let els: HTMLElement[] = [];
  return {
    headings() {
      els = own(article, "h1, h2, h3, h4, h5, h6");
      const used = new Set(els.map((el) => el.dataset.anchor).filter((a): a is string => !!a));
      return els.map((el) => {
        const text = (el.textContent ?? "").trim();
        el.dataset.anchor ??= uniqueAnchor(headingSlug(text), used);
        return { level: Number(el.tagName[1]), text, anchor: el.dataset.anchor, top: el === article.firstElementChild };
      });
    },
    tops: () => els.map((el) => el.getBoundingClientRect().top),
    scrolled: () => window.scrollY,
    goTo(index) {
      if (els[index]) scrollToHeading(els[index], topBarBottom(), true);
    },
    // Widget titles are headings too, added once their widget is filled.
    watch(changed) {
      const observer = new MutationObserver(changed);
      observer.observe(article, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
  };
}

/** The headings of the text in the editor; its changes are told to `Toc.refresh`. */
export function editorSource(editor: Pick<Editor, "headings" | "lineTop" | "scrollToLine" | "scrolled">, topBarBottom: () => number): TocSource {
  let found: ReturnType<Editor["headings"]> = [];
  return {
    headings() {
      found = editor.headings();
      const used = new Set<string>();
      return found.map((x) => ({ level: x.level, text: x.text, anchor: uniqueAnchor(headingSlug(x.text), used), top: x.top }));
    },
    tops: () => found.map((x) => editor.lineTop(x.line)),
    scrolled: () => editor.scrolled(),
    goTo(index) {
      const target = found[index];
      if (target) editor.scrollToLine(target.line, topBarBottom() + 8);
    },
  };
}

export interface Toc {
  /** The headings may have changed: look again soon. */
  refresh(): void;
  destroy(): void;
}

/**
 * How far below the top bar the rail starts, in px: its first dash then sits beside the first line
 * of the note's text (the rail's 8px padding, then the dash in the middle of its 8px, 11px on touch
 * screens).
 */
const RAIL_BELOW_TOP_BAR = 22;

/** The cookie that keeps the list pinned on this device. */
export const PIN_COOKIE = "helium-toc";
/** The narrowest margin right of the text column the list is pinned in, in rem. */
export const PIN_ROOM_REM = 15;
/** The widest the pinned list gets, in rem, and the space on each side of it. */
const PIN_WIDTH_REM = 22;
const PIN_GAP_REM = 1;

/**
 * Where the pinned list goes and how wide it is, in px, from the text column's right edge and the
 * window's width; null when the margin is narrower than PIN_ROOM_REM.
 */
export function pinnedPlace(columnRight: number, windowWidth: number, rem: number): { left: number; width: number } | null {
  const room = windowWidth - columnRight;
  if (room < PIN_ROOM_REM * rem) return null;
  return { left: columnRight + PIN_GAP_REM * rem, width: Math.min(PIN_WIDTH_REM * rem, room - 2 * PIN_GAP_REM * rem) };
}

/** A pushpin, Helium Notes' own line icon (decisions.md, "Interface icons"). */
const PIN_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8"/><path d="M9.5 3v6.5L6 14h12l-3.5-4.5V3"/><path d="M12 14v7"/></svg>';

/** How long the dashes stay after scrolling stops, on touch screens. */
const SHOW_AFTER_SCROLL_MS = 1500;
/** How long the list stays open after the pointer leaves it, so it does not flicker. */
const CLOSE_DELAY_MS = 250;

/**
 * Shows the table of contents of the headings of `source`, in `container`, and keeps it up to
 * date: the section being read, and headings added or changed later. It shows only for two
 * headings or more (TOC_MIN), and while one is below the first screen (belowFold), looked at again as the window or the note changes size.
 * It starts under `topBar`, moving with it as it changes height (the Find bar opening in it while
 * editing on a computer).
 */
export function createToc(source: TocSource, container: HTMLElement, topBarBottom: () => number, topBar?: HTMLElement | null): Toc {
  const hover = matchMedia("(hover: hover) and (pointer: fine)");
  const rail = h("button", {
    type: "button",
    class: "toc-rail",
    "aria-label": t("toc.contents"),
    title: t("toc.contents"),
    "aria-expanded": "false",
    "aria-haspopup": "true",
  });
  const pin = h("button", { type: "button", class: "toc-pin", "aria-pressed": "false", onclick: () => setPinned(!wantPinned) }, icon(PIN_ICON));
  const head = h("div", { class: "toc-head", hidden: true }, h("span", {}, t("toc.contents")), pin);
  const panel = h("div", { class: "toc-panel", hidden: true });
  const nav = h("nav", { class: "toc", "aria-label": t("toc.contents"), hidden: true }, rail, panel);
  container.append(nav);

  let entries: TocEntry[] = [];
  let links: HTMLAnchorElement[] = [];
  let signature = "";
  let current = -1;
  let sheet: HTMLDialogElement | null = null;
  let closeTimer = 0;
  let scrollTimer = 0;
  let frame = 0;
  /** Whether the list is pinned on this device, and whether it is now (with a mouse, and room for it). */
  let wantPinned = readCookie(PIN_COOKIE) === "pinned";
  let pinned = false;

  function build(): void {
    const next = tocEntries(source.headings());
    const sig = JSON.stringify(next);
    if (sig === signature) return;
    signature = sig;
    entries = next;
    rail.style.setProperty("--toc-count", String(entries.length));
    rail.replaceChildren(...entries.map((e) => h("span", { class: "toc-dash", "data-depth": e.depth })));
    links = entries.map((e) => tocLink(e));
    panel.replaceChildren(head, ...links);
    current = -1;
    update();
  }

  function tocLink(e: TocEntry): HTMLAnchorElement {
    return h(
      "a",
      {
        href: `#${encodeURIComponent(e.anchor)}`,
        class: "toc-link",
        "data-depth": e.depth,
        title: e.text,
        onclick: (event: MouseEvent) => {
          event.preventDefault();
          sheet?.close();
          close(false);
          source.goTo(e.at);
        },
      },
      e.text,
    );
  }

  /**
   * Shows the table only while a heading is below the first screen, and marks the first heading
   * on screen (or the section being read), in the dashes and the list.
   */
  function update(): void {
    frame = 0;
    nav.style.setProperty("--toc-top", `${topBarBottom() + RAIL_BELOW_TOP_BAR}px`);
    place();
    const tops = source.tops();
    const entryTops = entries.map((e) => tops[e.at]!);
    const scrolled = source.scrolled();
    const hidden = !belowFold(
      entryTops.map((t) => t + scrolled),
      window.innerHeight,
    );
    if (hidden !== nav.hidden) {
      nav.hidden = hidden;
      if (hidden) {
        close(false);
        sheet?.close();
      }
    }
    const next = currentIndex(entryTops, topBarBottom(), window.innerHeight);
    if (next === current) return;
    current = next;
    [...rail.children].forEach((dash, i) => dash.classList.toggle("is-current", i === current));
    links.forEach((link, i) => {
      if (i === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    // Pinned, the list follows the reading, as the dashes do: its own scrolling only (scrollIntoView
    // could stop the page's smooth scroll to a heading).
    const link = links[current];
    if (pinned && !nav.hidden && link) {
      if (link.offsetTop < panel.scrollTop) panel.scrollTop = link.offsetTop;
      else if (link.offsetTop + link.offsetHeight > panel.scrollTop + panel.clientHeight) panel.scrollTop = link.offsetTop + link.offsetHeight - panel.clientHeight;
    }
  }

  /**
   * Pins the list beside the note, or puts the dashes back: pinned when it is wanted and there is
   * room for it (with a mouse only). The pin is offered only where the list could be pinned.
   */
  function place(): void {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const spot = hover.matches ? pinnedPlace(container.getBoundingClientRect().right, document.documentElement.clientWidth, rem) : null;
    head.hidden = !spot;
    const next = wantPinned && spot !== null;
    if (spot) {
      nav.style.setProperty("--toc-left", `${spot.left}px`);
      nav.style.setProperty("--toc-width", `${spot.width}px`);
    }
    if (next === pinned) return;
    pinned = next;
    nav.classList.toggle("is-pinned", pinned);
    rail.hidden = pinned;
    clearTimeout(closeTimer);
    panel.hidden = !pinned;
    rail.setAttribute("aria-expanded", String(pinned));
  }

  function setPinned(on: boolean): void {
    wantPinned = on;
    writeCookie(PIN_COOKIE, on ? "pinned" : null);
    pin.setAttribute("aria-pressed", String(on));
    const label = on ? t("toc.unpin") : t("toc.pin");
    pin.setAttribute("aria-label", label);
    pin.title = label;
    place();
    if (!on && !nav.matches(":hover")) close(false);
  }

  function onScroll(): void {
    frame ||= requestAnimationFrame(update);
    if (hover.matches) return;
    // Touch screens: the dashes show while the page scrolls, then fade.
    nav.classList.add("is-scrolling");
    clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => nav.classList.remove("is-scrolling"), SHOW_AFTER_SCROLL_MS);
  }

  function open(focus: boolean): void {
    clearTimeout(closeTimer);
    if (panel.hidden) {
      panel.hidden = false;
      rail.setAttribute("aria-expanded", "true");
      (links[current] ?? links[0])?.scrollIntoView({ block: "nearest" });
    }
    if (focus) (links[current] ?? links[0])?.focus();
  }

  function close(delayed: boolean): void {
    clearTimeout(closeTimer);
    if (pinned) return;
    const shut = () => {
      panel.hidden = true;
      rail.setAttribute("aria-expanded", "false");
    };
    if (delayed) closeTimer = window.setTimeout(shut, CLOSE_DELAY_MS);
    else shut();
  }

  /** Touch screens: the list in a sheet at the bottom, over the page. */
  function openSheet(): void {
    sheet?.remove();
    const sheetLinks = entries.map((e, i) => {
      const link = tocLink(e);
      if (i === current) link.setAttribute("aria-current", "location");
      return link;
    });
    sheet = h(
      "dialog",
      { class: "dialog toc-sheet", "aria-labelledby": "toc-sheet-title" },
      h("h2", { id: "toc-sheet-title" }, t("toc.contents")),
      h("div", { class: "toc-sheet-list" }, ...sheetLinks),
    );
    sheet.addEventListener("close", () => sheet?.remove());
    container.append(sheet);
    sheet.showModal();
    const target = sheetLinks[current] ?? sheetLinks[0];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }

  rail.addEventListener("click", () => {
    if (!hover.matches) return openSheet();
    if (panel.hidden) open(true);
    else close(false);
  });
  nav.addEventListener("mouseenter", () => hover.matches && open(false));
  nav.addEventListener("mouseleave", () => hover.matches && !nav.contains(document.activeElement) && close(true));
  nav.addEventListener("focusout", (event) => {
    if (!nav.contains(event.relatedTarget as Node | null) && !nav.matches(":hover")) close(false);
  });
  nav.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden && !pinned) {
      event.preventDefault();
      close(false);
      rail.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (panel.hidden) return open(true);
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    links[Math.max(0, Math.min(links.length - 1, at < 0 ? 0 : at + step))]?.focus();
  });

  // In the capture phase, to hear the box the note scrolls in too, while editing on a touch screen.
  document.addEventListener("scroll", onScroll, { passive: true, capture: true });
  window.addEventListener("resize", onScroll, { passive: true });
  // The note's height changes without a resize of the window too: images loading, widgets filling.
  const resized = new ResizeObserver(() => {
    frame ||= requestAnimationFrame(update);
  });
  resized.observe(container);
  if (topBar) resized.observe(topBar);
  let rebuild = 0;
  const refresh = () => {
    clearTimeout(rebuild);
    rebuild = window.setTimeout(build, 100);
  };
  const unwatch = source.watch?.(refresh);
  setPinned(wantPinned);
  build();

  return {
    refresh,
    destroy() {
      unwatch?.();
      resized.disconnect();
      clearTimeout(rebuild);
      clearTimeout(closeTimer);
      clearTimeout(scrollTimer);
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      sheet?.remove();
      nav.remove();
    },
  };
}

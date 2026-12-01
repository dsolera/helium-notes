import { h } from "./dom";
import { headingSlug } from "../shared/links";
import { uniqueAnchor } from "./markdown";

/**
 * The note's table of contents in view mode (Requirements: 4; decisions.md, "Table of
 * contents"): a column of short dashes at the right edge, one per heading, longer for higher
 * levels, the section being read in the accent colour. With a mouse it opens into the list of
 * headings on hover (or a click, or the keyboard); on touch screens it shows while the page
 * scrolls, and a tap opens the list as a sheet at the bottom. A heading in the list scrolls the
 * page to it and puts its anchor in the address.
 */

/** A heading of the note, as the table of contents lists it. */
export interface TocHeading {
  level: number;
  text: string;
  anchor: string;
  /** Whether it is the first thing in the note, where its title goes. */
  top?: boolean;
}

/** A listed heading and how far it is indented: 0, 1 or 2. */
export interface TocEntry extends TocHeading {
  depth: number;
}

/** Fewer headings than this: no table of contents, the note is short enough to see whole. */
export const TOC_MIN = 3;

/**
 * The headings listed: not the note's title (a first heading that is a `#`, at the top of the
 * note or its only one), and only the
 * three highest levels left, indented by rank, so a note with `##` and `####` only indents once.
 * Empty below TOC_MIN.
 */
export function tocEntries(headings: readonly TocHeading[]): TocEntry[] {
  const first = headings[0];
  const titled = first?.level === 1 && (first.top || headings.filter((x) => x.level === 1).length === 1);
  const rest = titled ? headings.slice(1) : headings;
  const levels = [...new Set(rest.map((x) => x.level))].sort((a, b) => a - b).slice(0, 3);
  const entries = rest.filter((x) => levels.includes(x.level)).map((x) => ({ ...x, depth: levels.indexOf(x.level) }));
  return entries.length >= TOC_MIN ? entries : [];
}

/**
 * The section being read: the last heading whose top (on screen, in `tops`) has passed `line`,
 * just under the top bar; -1 above the first. At the end of the page, the last heading on screen,
 * since the ones near the end may never reach the line.
 */
export function currentIndex(tops: readonly number[], line: number, atEnd: boolean, screenBottom: number): number {
  let current = -1;
  tops.forEach((top, i) => {
    if (top <= line || (atEnd && top < screenBottom)) current = i;
  });
  return current;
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

/** The headings of the note on the page, widget titles included (they get an anchor here). */
function pageHeadings(article: HTMLElement): [TocHeading, HTMLElement][] {
  const els = [...article.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")];
  const used = new Set(els.map((el) => el.dataset.anchor).filter((a): a is string => !!a));
  return els.map((el) => {
    const text = (el.textContent ?? "").trim();
    el.dataset.anchor ??= uniqueAnchor(headingSlug(text), used);
    return [{ level: Number(el.tagName[1]), text, anchor: el.dataset.anchor, top: el === article.firstElementChild }, el];
  });
}

export interface Toc {
  destroy(): void;
}

/** How long the dashes stay after scrolling stops, on touch screens. */
const SHOW_AFTER_SCROLL_MS = 1500;
/** How long the list stays open after the pointer leaves it, so it does not flicker. */
const CLOSE_DELAY_MS = 250;

/**
 * Shows the table of contents of the note in `article`, in `container`, and keeps it up to date
 * with the page: the section being read, and headings added later (widget titles).
 */
export function createToc(article: HTMLElement, container: HTMLElement, topBarBottom: () => number): Toc {
  const hover = matchMedia("(hover: hover) and (pointer: fine)");
  const rail = h("button", {
    type: "button",
    class: "toc-rail",
    "aria-label": "Contents",
    title: "Contents",
    "aria-expanded": "false",
    "aria-haspopup": "true",
  });
  const panel = h("div", { class: "toc-panel", hidden: true });
  const nav = h("nav", { class: "toc", "aria-label": "Contents", hidden: true }, rail, panel);
  container.append(nav);

  let entries: TocEntry[] = [];
  let elements: HTMLElement[] = [];
  let links: HTMLAnchorElement[] = [];
  let signature = "";
  let current = -1;
  let sheet: HTMLDialogElement | null = null;
  let closeTimer = 0;
  let scrollTimer = 0;
  let frame = 0;

  function build(): void {
    const found = pageHeadings(article);
    const next = tocEntries(found.map(([x]) => x));
    const sig = JSON.stringify(next);
    if (sig === signature) return;
    signature = sig;
    entries = next;
    const byAnchor = new Map(found.map(([x, el]) => [x.anchor, el]));
    elements = entries.map((e) => byAnchor.get(e.anchor)!);
    nav.hidden = entries.length === 0;
    rail.style.setProperty("--toc-count", String(entries.length));
    rail.replaceChildren(...entries.map((e) => h("span", { class: "toc-dash", "data-depth": e.depth })));
    links = entries.map((e) => tocLink(e));
    panel.replaceChildren(...links);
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
          const el = headingAt(article, e.anchor);
          sheet?.close();
          close(false);
          if (el) scrollToHeading(el, topBarBottom(), true);
        },
      },
      e.text,
    );
  }

  /** Marks the section being read, in the dashes and the list. */
  function update(): void {
    frame = 0;
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const next = currentIndex(
      elements.map((el) => el.getBoundingClientRect().top),
      topBarBottom() + 16,
      atEnd,
      window.innerHeight,
    );
    if (next === current) return;
    current = next;
    [...rail.children].forEach((dash, i) => dash.classList.toggle("is-current", i === current));
    links.forEach((link, i) => {
      if (i === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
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
      h("h2", { id: "toc-sheet-title" }, "Contents"),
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
    if (event.key === "Escape" && !panel.hidden) {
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

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  // Widget titles are headings too, added once their widget is filled.
  let rebuild = 0;
  const observer = new MutationObserver(() => {
    clearTimeout(rebuild);
    rebuild = window.setTimeout(build, 100);
  });
  observer.observe(article, { childList: true, subtree: true });
  build();

  return {
    destroy() {
      observer.disconnect();
      clearTimeout(rebuild);
      clearTimeout(closeTimer);
      clearTimeout(scrollTimer);
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      sheet?.remove();
      nav.remove();
    },
  };
}

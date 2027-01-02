import { joinList, t } from "../shared/i18n";
import { api, onNoteWrite } from "./api";
import { h } from "./dom";
import { localDate, localMinute } from "../shared/values";
import { colourDueDates } from "./due-colours";
import { setFaviconDot } from "./favicon";

/**
 * The due dot (Requirements: 21): open tasks overdue or due today, counted by the server at this
 * device's time (`GET /api/counts`), shown as a dot on the menu button, a Due item at the top of the
 * menu that opens them in search, a count on the installed app's icon where the browser has one
 * (Badging API), a count before the page title, and the dot on the tab's icon (favicon.ts).
 *
 * The same answer says how many files notes link to are missing (Requirements: 30): a count on
 * the menu's Attachments row only, never on the dot, the badge or the title. A missing file is
 * not urgent and may stay so for weeks; a dot that never goes away would hide the due tasks.
 */

export interface DueCounts {
  overdue: number;
  today: number;
}

/** What the dot shows: red with anything overdue, amber with only tasks due today, else nothing. */
export type DueLevel = "overdue" | "today" | null;

export function dueLevel(c: DueCounts | null): DueLevel {
  if (!c) return null;
  return c.overdue > 0 ? "overdue" : c.today > 0 ? "today" : null;
}

/** How many tasks need doing by today: the number on the app icon and before the title. */
export function dueTotal(c: DueCounts | null): number {
  return c ? c.overdue + c.today : 0;
}

/** The search the Due item opens: open tasks due by `today`, the device's date (not the server's `today`). */
export function dueSearchUrl(today: string): string {
  return `/search?q=${encodeURIComponent(`is:open due<=${today}`)}`;
}

/** The menu button's name for screen readers, with what is due. */
export function menuLabel(c: DueCounts | null): string {
  const parts: string[] = [];
  if (c?.overdue) parts.push(t("due.overdue", { count: c.overdue }));
  if (c?.today) parts.push(t("due.dueToday", { count: c.today }));
  return parts.length ? t("due.menuLabel", { tasks: joinList(parts, "unit") }) : t("nav.menu");
}

/** The page title with the number due before it, as mail and chat apps do: "(3) Home". */
export function titleWithCount(title: string, c: DueCounts | null): string {
  const n = dueTotal(c);
  return n ? `(${n}) ${title}` : title;
}

/** The Attachments item's link: straight to the missing files while there are some. */
export function attachmentsUrl(missing: number): string {
  return missing > 0 ? "/settings/attachments?show=missing" : "/settings/attachments";
}

/** The Attachments item's name for screen readers, with the missing files. */
export function attachmentsLabel(missing: number): string {
  return missing > 0 ? t("due.attachmentsMissing", { count: missing }) : t("attachments.title");
}

/** The last counts, kept for this tab so the dot does not flicker between pages; wiped with the rest (wipe.ts). */
const KEY = "helium.due";

let counts: DueCounts | null = null;
/** Files notes link to that are not there; not tied to a day. */
let missing = 0;
/** The device's date the counts are for: on another day, they are stale. */
let countedOn: string | null = null;
/** When the next task of today becomes overdue (`YYYY-MM-DD HH:MM`), as last counted. */
let next: string | null = null;
let pageTitle = "Helium Notes";

try {
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { date: string; overdue: number; today: number; missing?: number } | null;
  missing = saved?.missing ?? 0;
  if (saved && saved.date === localDate(new Date())) {
    counts = { overdue: saved.overdue, today: saved.today };
    countedOn = saved.date;
  }
} catch {
  // No storage, or something else in it: counted again soon.
}

/** Sets the page title (main.ts), with the number due before it. */
export function setPageTitle(title: string): void {
  pageTitle = title;
  document.title = titleWithCount(title, counts);
}

/**
 * Shows the counts known now on everything on screen: the dot (through `data-due` on the page's
 * root, so a bar drawn later follows at once), the menu buttons' names, the Due items, the title
 * and the app icon. Run after every page is drawn (main.ts) and when the counts change.
 */
export function reflectDue(): void {
  const level = countedOn === localDate(new Date()) ? dueLevel(counts) : null;
  const shown = level ? counts : null;
  const root = document.documentElement;
  if (level) root.dataset.due = level;
  else delete root.dataset.due;
  for (const b of document.querySelectorAll<HTMLElement>(".menu-button")) {
    b.setAttribute("aria-label", menuLabel(shown));
  }
  for (const item of document.querySelectorAll<HTMLElement>(".menu-due")) fillDueItem(item, shown);
  for (const item of document.querySelectorAll<HTMLElement>(".menu-attachments")) fillAttachmentsItem(item, missing);
  document.title = titleWithCount(pageTitle, shown);
  setBadge(dueTotal(shown));
  void setFaviconDot(level);
}

/** The installed app's icon badge, where the browser has one (desktop Chrome and Edge, iOS); nothing elsewhere (Chrome on Android, Firefox). */
function setBadge(n: number): void {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  const done = n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.();
  done?.catch(() => {
    // Not allowed here (not installed, or no permission): the dot and the title still show it.
  });
}

/** The Due item's counts and link, for the day it is now on this device. */
function fillDueItem(item: HTMLElement, c: DueCounts | null): void {
  item.setAttribute("href", dueSearchUrl(localDate(new Date())));
  const counts = item.querySelector(".menu-due-counts")!;
  counts.replaceChildren(
    ...(c?.overdue ? [h("span", { class: "due-count due-overdue" }, t("due.overdue", { count: c.overdue }))] : []),
    ...(c?.today ? [h("span", { class: "due-count due-today" }, t("due.today2", { count: c.today }))] : []),
  );
}

/** The Attachments item's count and link. */
function fillAttachmentsItem(item: HTMLElement, n: number): void {
  item.setAttribute("href", attachmentsUrl(n));
  item.setAttribute("aria-label", attachmentsLabel(n));
  item.querySelector(".menu-counts")!.replaceChildren(...(n > 0 ? [h("span", { class: "due-count due-overdue" }, t("due.missing", { count: n }))] : []));
}

/**
 * Attachments, in the menu (header.ts): the attachment manager, with how many files are missing
 * at the end of the row, in red as overdue tasks are; it then opens on the missing ones.
 */
export function attachmentsMenuItem(icon: (svg: string) => HTMLElement, svg: string): HTMLAnchorElement {
  const item = h(
    "a",
    {
      href: attachmentsUrl(missing),
      "data-nav": true,
      class: "menu-attachments",
      role: "menuitem",
      "aria-current": location.pathname === "/settings/attachments" && "page",
    },
    icon(svg),
    t("attachments.title"),
    h("span", { class: "menu-counts", "aria-hidden": "true" }),
  );
  fillAttachmentsItem(item, missing);
  return item;
}

/** A box with a tick: Due in the menu. */
const DUE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="m8 12.5 3 3 5-6.5"/></svg>';

/** Due, at the top of the menu (header.ts): opens the open tasks due by today, with their counts. */
export function dueMenuItem(icon: (svg: string) => HTMLElement): HTMLAnchorElement {
  const item = h(
    "a",
    { href: dueSearchUrl(localDate(new Date())), "data-nav": true, class: "menu-due", role: "menuitem" },
    icon(DUE_ICON),
    t("due.due"),
    h("span", { class: "menu-due-counts" }),
  );
  fillDueItem(item, countedOn === localDate(new Date()) ? counts : null);
  return item;
}

let asking: Promise<void> | null = null;

/**
 * Asks the server for the counts at this device's time, then shows them. Offline, the last ones
 * stay (for the same day). Run at every start and navigation (main.ts), after a note changes,
 * and as tasks become overdue.
 */
export function refreshDue(): Promise<void> {
  asking ??= (async () => {
    const now = localMinute(new Date());
    const today = now.slice(0, 10);
    try {
      const r = await api<{ due: DueCounts; next: string | null; missingFiles: number }>("GET", `/api/counts?now=${encodeURIComponent(now)}`);
      counts = { overdue: r.due.overdue, today: r.due.today };
      missing = r.missingFiles;
      countedOn = today;
      next = r.next;
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ date: today, ...counts, missing }));
      } catch {
        // No storage: counted again on the next page.
      }
    } catch {
      // Offline or signed out: keep what is known.
    }
    reflectDue();
    colourDueDates();
  })().finally(() => (asking = null));
  return asking;
}

/** Forgets the counts (signed out): no dot, no badge. */
export function clearDue(): void {
  counts = null;
  missing = 0;
  countedOn = null;
  next = null;
  reflectDue();
}

let afterWrite: ReturnType<typeof setTimeout> | undefined;

/**
 * Keeps the counts current: again after a note is saved, renamed or deleted (once the edits
 * pause: saving while typing would ask at every pause otherwise), and as tasks become overdue, at
 * their time or at midnight. As each minute starts, the due dates on the page are coloured again,
 * and the server is asked only when one of today's times has passed, or the day has.
 */
export function watchDue(): void {
  onNoteWrite(() => {
    clearTimeout(afterWrite);
    afterWrite = setTimeout(() => void refreshDue(), 1500);
  });
  const minute = () => {
    const now = new Date();
    setTimeout(minute, 60_000 - (now.getTime() % 60_000) + 50);
    colourDueDates(now);
    // Not signed in: nothing counted.
    if (countedOn && (countedOn !== localDate(now) || (next && next <= localMinute(now)))) void refreshDue();
  };
  minute();
}

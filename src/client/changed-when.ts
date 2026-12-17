import { t } from "../shared/i18n";
import { formatDate, formatTime } from "../shared/format";

/**
 * When a note changed, for query widgets sorted by `modified` (widget-view.ts). Finer the more
 * recent: see docs/decisions.md, "When a note changed, in widgets".
 *
 * - under a minute (or a little in the future, when clocks differ): just now
 * - 1–4 minutes: a few minutes ago
 * - 5–59 minutes: in steps of 5 (15 minutes ago)
 * - 1–5 hours: 3 hours ago (also across midnight)
 * - earlier today: today 08:15
 * - the day before: yesterday 18:30
 * - 2–6 days: 3 days ago
 * - then the date
 */
export function changedWhen(ms: number, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - ms) / 60_000);
  if (minutes < 1) return t("when.justNow");
  if (minutes < 5) return t("when.fewMinutes");
  if (minutes < 60) return t("when.minutesAgo", { count: minutes - (minutes % 5) });
  const hours = Math.floor(minutes / 60);
  if (hours < 6) return t("when.hoursAgo", { count: hours });
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((day(now) - day(new Date(ms))) / 86_400_000);
  const time = () => formatTime(ms);
  if (days <= 0) return t("when.today", { time: time() });
  if (days === 1) return t("when.yesterday", { time: time() });
  if (days < 7) return t("when.daysAgo", { count: days });
  return formatDate(ms);
}

/**
 * The label for a widget row, kept current: it carries the time it shows (`data-changed`), and
 * every such label on the page is recomputed once a minute while the page is visible, so "just
 * now" does not stay on screen for an hour. No request: the time is already there.
 */
export function changedLabel(ms: number): HTMLSpanElement {
  startRefreshing();
  const el = document.createElement("span");
  el.className = "changed-when";
  el.dataset.changed = String(ms);
  el.textContent = changedWhen(ms);
  return el;
}

let refreshing = false;

function startRefreshing(): void {
  if (refreshing) return;
  refreshing = true;
  const refresh = () => {
    if (document.visibilityState !== "visible") return;
    const now = new Date();
    for (const el of document.querySelectorAll<HTMLElement>("[data-changed]")) {
      const text = changedWhen(Number(el.dataset.changed), now);
      if (el.textContent !== text) el.textContent = text;
    }
  };
  setInterval(refresh, 60_000);
  // Back in the foreground: at once, not up to a minute later.
  document.addEventListener("visibilitychange", refresh);
}

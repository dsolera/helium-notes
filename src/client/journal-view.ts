import { monthRange, spokenDate, weekdayName } from "../shared/format";
import { currentLanguage, t, tNodes } from "../shared/i18n";
import { api, errorMessage } from "./api";
import { currentContentWidth } from "./appearance";
import { h } from "./dom";
import { settingLink } from "./setting-link";
import { JOURNAL_PAGE, journalInfo } from "./journal";
import { entryDate } from "../shared/journal";
import { noteUrl } from "../shared/links";
import type { NoteEntry, View } from "./views";

/** Weeks start on Monday: a week of days to name them by, in the language (shared/format.ts). */
const WEEK = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i));

const pad = (n: number) => String(n).padStart(2, "0");

/** A month as `YYYY-MM`, or null when `text` is not one. */
export function parseMonth(text: string | null): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(text ?? "");
  if (!m) return null;
  const month = Number(m[2]) - 1;
  return month >= 0 && month < 12 ? { year: Number(m[1]), month } : null;
}

/**
 * The weeks of a month, Monday first: each a row of seven days, `YYYY-MM-DD`, or null before the
 * first and after the last day.
 */
export function monthWeeks(year: number, month: number): (string | null)[][] {
  const first = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = Array(first).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad(month + 1)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The text a screen reader says for a day: "Monday 30 November 2026". */
function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return spokenDate(new Date(y, m - 1, d));
}

/** A title starting with a capital, as headings do, though the language writes month names in lower case (`dicembre 2026`). */
const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase(currentLanguage()) + text.slice(1);

/** Columns of months: three on a desktop, two on a tablet or in narrow content, one on a phone (the rules of styles.css). */
const WIDE = "(min-width: 1100px)";
const MEDIUM = "(min-width: 768px)";
const columnCount = () => (matchMedia(WIDE).matches && currentContentWidth() !== "narrow" ? 3 : matchMedia(MEDIUM).matches ? 2 : 1);
/** The most weeks a month spans, Monday first. */
const MAX_WEEKS = 6;

/** "July – December 2026", or "November 2026 – April 2027" across a year. */
function rangeTitle(first: { year: number; month: number }, last: { year: number; month: number }): string {
  return monthRange(new Date(first.year, first.month, 1), new Date(last.year, last.month, 1));
}

/**
 * The journal page (Requirements: 26), from the menu: a calendar, the days with an entry
 * highlighted. Every day opens its entry; a day without one starts it, as Today does, and the file
 * is created only once something is written. A phone shows one month; wider screens two or three
 * columns, in two rows when they fit the window's height without scrolling (fitRows), else one.
 * The month in the address (`?month=2026-11`, this month by default) comes last, as a journal looks
 * back; the arrows move by as many months as are shown. Going back returns to the same months.
 * With the journal off, the page says how to turn it on.
 */
export function journalView(): View {
  const content = h("section", { class: "journal-page" }, h("p", { class: "muted" }, t("common.loading")));
  let onResize = () => {};
  let frame = 0;
  const resized = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => onResize());
  };
  addEventListener("resize", resized);

  void Promise.all([journalInfo(), api<{ notes: NoteEntry[] }>("GET", "/api/notes")]).then(
    ([{ folder, today }, { notes }]) => {
      if (!folder) {
        content.replaceChildren(
          h(
            "div",
            { class: "card narrow" },
            h("p", {}, ...tNodes("journal.off", { settings: settingLink("journal.folder") })),
          ),
        );
        return;
      }
      const entries = new Set(notes.map((n) => entryDate(n.path, folder)).filter((d): d is string => d !== null));
      const now = parseMonth(today.slice(0, 7))!;
      /** The last month shown. */
      let shown = parseMonth(new URLSearchParams(location.search).get("month")) ?? now;
      let columns = columnCount();
      /** Rows of months: two when they fit the window's height (fitRows). */
      let rows = columns > 1 ? 2 : 1;
      let count = columns * rows;
      const add = (m: { year: number; month: number }, by: number) => {
        const d = new Date(m.year, m.month + by, 1);
        return { year: d.getFullYear(), month: d.getMonth() };
      };
      const keyOf = ({ year, month }: { year: number; month: number }) => `${year}-${pad(month + 1)}`;

      const title = h("h2", { class: "calendar-title", "aria-live": "polite" });
      const months = h("div", { class: "calendar-months" });
      const summary = h("p", { class: "calendar-summary muted" });
      const thisMonth = h("button", { type: "button", class: "calendar-today" }, t("journal.thisMonth"));
      const previous = h("button", { type: "button", class: "icon-button", onclick: () => step(-count) }, "‹");
      const next = h("button", { type: "button", class: "icon-button", onclick: () => step(count) }, "›");

      /** One month's table; with several shown, under its own name. */
      function monthTable({ year, month }: { year: number; month: number }): HTMLElement {
        const grid = h(
          "tbody",
          {},
          ...monthWeeks(year, month).map((week) =>
            h(
              "tr",
              {},
              ...week.map((date) => {
                if (!date) return h("td", {});
                const has = entries.has(date);
                return h(
                  "td",
                  {},
                  h(
                    "a",
                    {
                      href: noteUrl(`${folder}/${date}`),
                      "data-nav": true,
                      class: has ? "calendar-day has-entry" : "calendar-day",
                      "aria-current": date === today && "date",
                      "aria-label": has ? t("journal.dayWithEntry", { day: longDate(date) }) : longDate(date),
                    },
                    String(Number(date.slice(8))),
                  ),
                );
              }),
            ),
          ),
        );
        const name = capitalized(monthRange(new Date(year, month, 1)));
        return h(
          "div",
          { class: "calendar-month" },
          count > 1 && h("h3", { class: "calendar-month-title" }, name),
          h(
            "table",
            { class: "calendar", "aria-label": name },
            h("thead", {}, h("tr", {}, ...WEEK.map((day) => h("th", { scope: "col" }, h("abbr", { title: weekdayName(day, "long") }, weekdayName(day)))))),
            grid,
          ),
        );
      }

      function show(): void {
        const first = add(shown, -(count - 1));
        const shownMonths = Array.from({ length: count }, (_, i) => add(first, i));
        title.textContent = capitalized(rangeTitle(first, shown));
        const key = keyOf(shown);
        const url = key === keyOf(now) ? JOURNAL_PAGE : `${JOURNAL_PAGE}?month=${key}`;
        if (location.pathname + location.search !== url) history.replaceState(history.state, "", url);
        months.replaceChildren(...shownMonths.map(monthTable));
        const keys = shownMonths.map(keyOf);
        const n = [...entries].filter((d) => keys.includes(d.slice(0, 7))).length;
        summary.textContent = count === 1 ? t("journal.entriesMonth", { count: n }) : t("journal.entriesMonths", { count: n, months: count });
        thisMonth.hidden = keys.includes(keyOf(now));
        for (const [button, label] of [
          [previous, count === 1 ? t("journal.previousMonth") : t("journal.previousMonths", { count })],
          [next, count === 1 ? t("journal.nextMonth") : t("journal.nextMonths", { count })],
        ] as const) {
          button.setAttribute("aria-label", label);
          button.title = label;
        }
      }

      /**
       * Two rows of months when they fit below the head and above the foot without scrolling the
       * page, else one. Measured on the months drawn, as if each spanned six weeks, so the rows do
       * not change from one block of months to the next. The answer does not depend on the rows
       * drawn, so drawing again with it settles.
       */
      function fitRows(): number {
        if (columns === 1) return 1;
        const tables = [...months.querySelectorAll<HTMLElement>(".calendar-month")];
        const tallest = Math.max(
          ...tables.map((m) => {
            const weeks = m.querySelectorAll("tbody tr");
            // A week's step, with the spacing between rows.
            const row = weeks.length > 1 ? weeks[1]!.getBoundingClientRect().top - weeks[0]!.getBoundingClientRect().top : 0;
            return m.getBoundingClientRect().height + (MAX_WEEKS - weeks.length) * row;
          }),
        );
        const gap = parseFloat(getComputedStyle(months).rowGap) || 0;
        const top = months.getBoundingClientRect().top + scrollY;
        // The foot under the months, and the page's padding under it.
        const page = content.closest(".content") ?? content;
        const below = foot.getBoundingClientRect().bottom - months.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(page).paddingBottom) || 0);
        return top + 2 * tallest + gap + below <= innerHeight ? 2 : 1;
      }

      /** Draws the months, then again if the rows that fit are not the ones drawn. */
      function layout(): void {
        count = columns * rows;
        show();
        const fit = fitRows();
        if (fit !== rows) {
          rows = fit;
          count = columns * rows;
          show();
        }
      }

      const step = (by: number) => ((shown = add(shown, by)), show());
      thisMonth.addEventListener("click", () => ((shown = now), show()));
      onResize = () => {
        columns = columnCount();
        layout();
      };

      const foot = h("div", { class: "calendar-foot" }, summary, thisMonth);
      content.replaceChildren(h("div", { class: "calendar-head" }, previous, title, next), months, foot);
      layout();
    },
    (err) => content.replaceChildren(h("p", { class: "error" }, errorMessage(err))),
  );

  return {
    title: t("menu.journal"),
    content,
    dispose() {
      removeEventListener("resize", resized);
      cancelAnimationFrame(frame);
    },
  };
}

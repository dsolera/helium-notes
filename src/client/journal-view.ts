import { api, errorMessage } from "./api";
import { h } from "./dom";
import { JOURNAL_PAGE, journalInfo } from "./journal";
import { entryDate } from "../shared/journal";
import { noteUrl } from "../shared/links";
import type { NoteEntry, View } from "./views";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Weeks start on Monday. */
const WEEKDAYS: [short: string, long: string][] = [
  ["Mo", "Monday"],
  ["Tu", "Tuesday"],
  ["We", "Wednesday"],
  ["Th", "Thursday"],
  ["Fr", "Friday"],
  ["Sa", "Saturday"],
  ["Su", "Sunday"],
];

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
  const weekday = WEEKDAYS[(new Date(y, m - 1, d).getDay() + 6) % 7]![1];
  return `${weekday} ${d} ${MONTHS[m - 1]} ${y}`;
}

/**
 * The journal page (Requirements: 26), from the menu: a month's calendar, the days with an entry
 * highlighted. Every day opens its entry; a day without one starts it, as Today does, and the file
 * is created only once something is written. The month shown is in the address (`?month=2026-11`),
 * so going back returns to it. With the journal off, the page says how to turn it on.
 */
export function journalView(): View {
  const content = h("section", { class: "journal-page" }, h("p", { class: "muted" }, "Loading…"));

  void Promise.all([journalInfo(), api<{ notes: NoteEntry[] }>("GET", "/api/notes")]).then(
    ([{ folder, today }, { notes }]) => {
      if (!folder) {
        content.replaceChildren(
          h(
            "div",
            { class: "card narrow" },
            h("p", {}, "The journal is off. To turn it on, name its folder, inside the notes folder, in config.yaml in the data folder:"),
            h("pre", { class: "help-example" }, h("code", {}, "journal:\n  folder: Journal")),
            h("p", { class: "muted" }, "Markling reads the file again at every use: no restart is needed."),
          ),
        );
        return;
      }
      const entries = new Set(notes.map((n) => entryDate(n.path, folder)).filter((d): d is string => d !== null));
      const now = parseMonth(today.slice(0, 7))!;
      let shown = parseMonth(new URLSearchParams(location.search).get("month")) ?? now;

      const title = h("h2", { class: "calendar-title", "aria-live": "polite" });
      const grid = h("tbody");
      const summary = h("p", { class: "calendar-summary muted" });
      const thisMonth = h("button", { type: "button", class: "calendar-today" }, "This month");

      function show(): void {
        const { year, month } = shown;
        const key = `${year}-${pad(month + 1)}`;
        title.textContent = `${MONTHS[month]} ${year}`;
        const url = key === today.slice(0, 7) ? JOURNAL_PAGE : `${JOURNAL_PAGE}?month=${key}`;
        if (location.pathname + location.search !== url) history.replaceState(history.state, "", url);
        grid.replaceChildren(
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
                      "aria-label": `${longDate(date)}${has ? ", entry" : ""}`,
                    },
                    String(Number(date.slice(8))),
                  ),
                );
              }),
            ),
          ),
        );
        const count = [...entries].filter((d) => d.startsWith(key + "-")).length;
        summary.textContent = count === 0 ? "No entries this month." : count === 1 ? "1 entry this month." : `${count} entries this month.`;
        thisMonth.hidden = year === now.year && month === now.month;
      }

      const step = (by: number) => {
        const d = new Date(shown.year, shown.month + by, 1);
        shown = { year: d.getFullYear(), month: d.getMonth() };
        show();
      };
      thisMonth.addEventListener("click", () => ((shown = now), show()));

      content.replaceChildren(
        h(
          "div",
          { class: "calendar-head" },
          h("button", { type: "button", class: "icon-button", "aria-label": "Previous month", title: "Previous month", onclick: () => step(-1) }, "‹"),
          title,
          h("button", { type: "button", class: "icon-button", "aria-label": "Next month", title: "Next month", onclick: () => step(1) }, "›"),
        ),
        h(
          "table",
          { class: "calendar" },
          h("thead", {}, h("tr", {}, ...WEEKDAYS.map(([short, long]) => h("th", { scope: "col" }, h("abbr", { title: long }, short))))),
          grid,
        ),
        h("div", { class: "calendar-foot" }, summary, thisMonth),
      );
      show();
    },
    (err) => content.replaceChildren(h("p", { class: "error" }, errorMessage(err))),
  );

  return { title: "Journal", content };
}

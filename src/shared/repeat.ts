/**
 * Recurring due dates (Requirements: 21): the `repeat` attribute beside `due`, and the next due
 * date of a task that repeats, used when it is ticked (tasks.ts). English only, like `today` in
 * searches. A value not understood is a plain attribute: parseRepeat returns null for it.
 */
import { parseDate } from "./values";

/** How a task repeats: every `n` days, weeks, months or years, or on some days of the week. */
export type Repeat = { unit: "day" | "week" | "month" | "year"; n: number } | { weekdays: number[] };

const UNITS: Record<string, "day" | "week" | "month" | "year"> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
};

/** Day names, as `Date.getUTCDay` numbers them (Sunday 0). Three letters are enough. */
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function dayNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (w.length < 3) return null;
  const i = DAY_NAMES.findIndex((d) => d.startsWith(w));
  return i < 0 ? null : i;
}

/**
 * Reads a `repeat` value: `daily`, `weekly`, `monthly`, `yearly`; `every N days|weeks|months|years`
 * (`every day`, `every 2 weeks`); `weekdays` (Monday to Friday); a day of the week or several
 * (`monday`, `mon, thu`, `every monday`). Case does not matter. Null for anything else.
 */
export function parseRepeat(value: string): Repeat | null {
  const text = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (UNITS[text]) return { unit: UNITS[text], n: 1 };
  if (text === "weekdays") return { weekdays: [1, 2, 3, 4, 5] };
  const every = /^every (?:(\d{1,3}) )?(day|week|month|year)s?$/.exec(text);
  if (every) {
    const n = every[1] === undefined ? 1 : Number(every[1]);
    // "every 2 week" is fine, "every week" too; "every 0 days" is not.
    return n >= 1 ? { unit: every[2] as "day" | "week" | "month" | "year", n } : null;
  }
  const days = text.replace(/^every /, "").split(/ ?(?:,|\band\b) ?/).filter(Boolean);
  if (!days.length) return null;
  const numbers = days.map(dayNumber);
  if (numbers.some((d) => d === null)) return null;
  return { weekdays: [...new Set(numbers as number[])].sort((a, b) => a - b) };
}

/**
 * A repeat as it is written, the shortest way parseRepeat reads back: `weekly`, `every 2 weeks`,
 * `weekdays`, `monday, thursday` (Monday first, as the dialog shows them).
 */
export function repeatText(repeat: Repeat): string {
  if ("unit" in repeat) {
    if (repeat.n === 1) return { day: "daily", week: "weekly", month: "monthly", year: "yearly" }[repeat.unit];
    return `every ${repeat.n} ${repeat.unit}s`;
  }
  const days = [...new Set(repeat.weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (days.join() === "1,2,3,4,5") return "weekdays";
  return days.map((d) => DAY_NAMES[d]).join(", ");
}

/** `YYYY-MM-DD` of a UTC date. */
function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** The date `n` units after `date` (`YYYY-MM-DD`); a month or year step past a month's end lands on its last day. */
function step(date: string, unit: "day" | "week" | "month" | "year", n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  if (unit === "day" || unit === "week") return iso(new Date(Date.UTC(y, m - 1, d + n * (unit === "week" ? 7 : 1))));
  const months = unit === "year" ? 12 * n : n;
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))));
}

/** The first date after `date` that falls on one of `weekdays`. */
function nextWeekday(date: string, weekdays: number[]): string {
  let next = step(date, "day", 1);
  while (!weekdays.includes(new Date(next + "T00:00:00Z").getUTCDay())) next = step(next, "day", 1);
  return next;
}

/**
 * The next due date of a task due on `due` (a date as parseDate reads it, with or without a
 * time) that repeats as `repeat`, ticked on `today` (`YYYY-MM-DD`): one step after `due`, and if
 * that is not after today, the first step that is, so ticking a task weeks late does not leave a
 * trail of overdue ones. Counted from the due date, not from the day it was done. A time is
 * kept. Null when `due` is not a date.
 */
export function nextDue(due: string, repeat: Repeat, today: string): string | null {
  const parsed = parseDate(due);
  if (!parsed) return null;
  const time = parsed.slice(10); // "" or " HH:MM"
  const start = parsed.slice(0, 10);
  let next: string;
  if ("unit" in repeat) {
    // Each step counted from the due date, so skipping months from the 31st keeps the 31st where
    // a month has one, rather than staying on the 28th after February.
    let k = 1;
    next = step(start, repeat.unit, repeat.n);
    while (next <= today && k < 100_000) next = step(start, repeat.unit, repeat.n * ++k);
  } else {
    next = nextWeekday(start, repeat.weekdays);
    for (let i = 0; next <= today && i < 100_000; i++) next = nextWeekday(next, repeat.weekdays);
  }
  return next + time;
}

/**
 * The date as written in a note, in the style of `written` (the value it replaces): with `/` if
 * that used `/`, and `T` before the time if it did.
 */
export function writeDate(date: string, written: string): string {
  let out = date;
  if (written.includes("/")) out = out.slice(0, 10).replaceAll("-", "/") + out.slice(10);
  if (/\dT\d/.test(written)) out = out.replace(" ", "T");
  return out;
}

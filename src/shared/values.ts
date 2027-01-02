/**
 * Attribute values with a type (Requirements: 19–21), shared by the index (which stores them)
 * and the query parser (which compares with them): a date, a number, or text.
 */

/**
 * A date, `2026-12-15` or `2026/12/15` (year first, one separator throughout), optionally with a
 * time, `2026-12-15 14:30` (or with `T`; the hour may have one digit, `9:00`), as `YYYY-MM-DD` or `YYYY-MM-DD HH:MM`: strings in this
 * form sort like the dates they are. Null when the text is not a date, or not a real one
 * (`2026-02-30`). Day or month first (`15/12/2026`) is not read: `03/04/2026` would be a guess.
 */
export function parseDate(text: string): string | null {
  const m = /^(\d{4})([-/])(\d{2})\2(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [, y, , mo, d, h, mi] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) {
    return null;
  }
  if (h === undefined) return `${y}-${mo}-${d}`;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  return `${y}-${mo}-${d} ${h.padStart(2, "0")}:${mi}`;
}

/** A number, `4`, `-2`, `2.5`; null otherwise (`30 min` is text). */
export function parseNumber(text: string): number | null {
  return /^-?\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : null;
}

/**
 * The name a new note gets when none is given: the local date and time, as "2026-11-30 14.05"
 * (the New note dialog's first suggestion, notes shared offline, shared pages, the REST API's quick capture).
 */
export function defaultNoteName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}`;
}

/** The local date `days` from `now`, as `YYYY-MM-DD`. */
export function localDate(now: Date, days = 0): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A local time as `YYYY-MM-DD HH:MM`, the form due times are indexed in. */
export function localMinute(date: Date): string {
  return `${localDate(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Where `today`, `tomorrow` and `yesterday` are, in days from today. */
const DAYS: Record<string, number> = { yesterday: -1, today: 0, tomorrow: 1 };

/**
 * `today`, `tomorrow`, `yesterday`, each optionally with `+N` or `-N` days (`today+7`,
 * `tomorrow+1`), in a query, as a date; null for anything else.
 */
export function relativeDate(text: string, now: Date): string | null {
  const m = /^(today|tomorrow|yesterday)(?:([+-])(\d{1,4}))?$/i.exec(text.trim());
  if (!m) return null;
  return localDate(now, DAYS[m[1]!.toLowerCase()]! + (m[2] ? (m[2] === "-" ? -1 : 1) * Number(m[3]) : 0));
}

/** How soon a due date is (Requirements: 21): past, today, tomorrow, or within a week. */
export type DueState = "overdue" | "today" | "tomorrow" | "soon";

/**
 * How soon the due date `value` is, on the local date of `now`; null when it is not a date or
 * more than a week away. With a time, it is overdue from that minute on; without one, due today
 * is today until midnight. The server counts tasks the same way (search-index.ts, `dueCounts`).
 */
export function dueState(value: string, now: Date): DueState | null {
  const due = parseDate(value);
  if (!due) return null;
  const date = due.slice(0, 10);
  const today = localDate(now);
  if (date < today || (due.length > 10 && due <= localMinute(now))) return "overdue";
  if (date === today) return "today";
  if (date === localDate(now, 1)) return "tomorrow";
  return date <= localDate(now, 7) ? "soon" : null;
}

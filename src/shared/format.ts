import { t } from "./i18n";
/**
 * Dates, times, numbers and sizes as the interface shows them (Requirements: 54), in the forms
 * chosen in config.yaml: `appearance.dates` (`iso`, the default: 2026-12-17 15:04; `local`: the
 * language's own, 17/12/2026 15:04 in Italian) and `appearance.numbers` (`plain`, the default:
 * 1234.5; `local`: 1.234,5 in Italian). Every date or number the interface shows goes through
 * here, on the client and the server (notifications), never through `toLocaleString()` or an
 * `Intl.DateTimeFormat` of its own (format.test.ts checks the client).
 *
 * Only what is shown: what is written in notes (`[due: 2026-12-24]`, journal names, `{{date}}`),
 * searches, file names, logs and agents' answers stay ISO and plain whatever the choice, and so do
 * calculation results, which sit beside expressions written with a `.`.
 *
 * Times are in the time zone they are in today: the device's in the browser, `TZ` on the server.
 * Weekday names follow the language (`locale`: the interface's language tag; undefined, the
 * device's) in both forms.
 */

export const DATE_FORMATS = ["iso", "local"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export const NUMBER_FORMATS = ["plain", "local"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];

export interface Formats {
  dates: DateFormat;
  numbers: NumberFormat;
  /** The language tag for local forms and weekday names; undefined: the device's (or the server's). */
  locale?: string;
}

let current: Formats = { dates: "iso", numbers: "plain" };

/** Sets the forms used from now on (appearance.ts on the client, at startup and on each server answer). */
export function setFormats(formats: Partial<Formats>): void {
  current = { ...current, ...formats };
}

export function currentFormats(): Formats {
  return current;
}

/** What `show` returns with `formats` in place of the current ones: the Settings page's examples of each choice. */
export function withFormats<T>(formats: Partial<Formats>, show: () => T): T {
  const saved = current;
  current = { ...current, ...formats };
  try {
    return show();
  } finally {
    current = saved;
  }
}

/** `iso` or `local`, any case, or null. */
export function validDateFormat(value: unknown): DateFormat | null {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (DATE_FORMATS as readonly string[]).includes(v) ? (v as DateFormat) : null;
}

/** `plain` or `local`, any case, or null. */
export function validNumberFormat(value: unknown): NumberFormat | null {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (NUMBER_FORMATS as readonly string[]).includes(v) ? (v as NumberFormat) : null;
}

const two = (n: number) => String(n).padStart(2, "0");

/** A day as `YYYY-MM-DD`, in local time: the form written in notes, whatever the choice. */
export function isoDate(when: Date | number): string {
  const d = new Date(when);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** A time as `HH:MM` or `HH:MM:SS`, 24-hour, in local time. */
export function isoTime(when: Date | number, seconds = false): string {
  const d = new Date(when);
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ""}`;
}

// Intl formatters are slow to make: one per locale and options, kept.
const formatters = new Map<string, Intl.DateTimeFormat>();
function dateTimeFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${current.locale ?? ""}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(current.locale, options)));
  return f;
}

/** The weekday's name in the language: `Wed`, `mer`; `long`: `Wednesday`, `mercoledì`. */
export function weekdayName(when: Date | number, width: "short" | "long" = "short"): string {
  return dateTimeFormat({ weekday: width }).format(when);
}

/** A month and its year, in the language: `December 2026`, `dicembre 2026`; with `last`, the range up to it: `July – December 2026`. */
export function monthRange(first: Date, last = first): string {
  const f = dateTimeFormat({ month: "long", year: "numeric" });
  return first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth() ? f.format(first) : f.formatRange(first, last);
}

/** A day in words, as a screen reader says it: `Monday 30 November 2026` (in the language's order). */
export function spokenDate(when: Date): string {
  return dateTimeFormat({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(when);
}

export interface DateOptions {
  /** With the time: `minutes` (15:04) or `seconds` (15:04:09). */
  time?: "minutes" | "seconds";
  /** With the short weekday first: `Wed 2026-12-17`. */
  weekday?: boolean;
}

/** A day, with its time and weekday when asked: `Wed 2026-12-17 15:04`, or `mer 17/12/2026, 15:04` when local in Italian. */
export function formatDate(when: Date | number, options: DateOptions = {}): string {
  const weekday = options.weekday ? `${weekdayName(when)} ` : "";
  if (current.dates === "iso") {
    return `${weekday}${isoDate(when)}${options.time ? ` ${isoTime(when, options.time === "seconds")}` : ""}`;
  }
  return weekday + dateTimeFormat({ day: "2-digit", month: "2-digit", year: "numeric", ...timeParts(options.time) }).format(when);
}

/** A time of day alone: `15:04`, or the language's own form when local (`3:04 PM` in English). */
export function formatTime(when: Date | number, seconds = false): string {
  if (current.dates === "iso") return isoTime(when, seconds);
  return dateTimeFormat(timeParts(seconds ? "seconds" : "minutes")).format(when);
}

function timeParts(time: DateOptions["time"]): Intl.DateTimeFormatOptions {
  if (!time) return {};
  return { hour: "2-digit", minute: "2-digit", ...(time === "seconds" ? { second: "2-digit" } : {}) };
}

/**
 * A number: as it is when plain (1234.5), grouped and with the language's decimal sign when local
 * (1.234,5 in Italian). `decimals` fixes the digits after the sign.
 */
export function formatNumber(n: number, decimals?: number): string {
  if (current.numbers === "plain") return decimals === undefined ? String(n) : n.toFixed(decimals);
  const digits = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return n.toLocaleString(current.locale, digits);
}

/** A size: 12 bytes, 340 KB, 1.2 MB (1,2 MB with local numbers in Italian). */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return t("format.bytes", { count: bytes });
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? formatNumber(value, 1) : formatNumber(Math.round(value))} ${units[unit]}`;
}

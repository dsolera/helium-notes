/**
 * A template's placeholders filled (server/templates.ts lists them): by the server when a note is
 * created online, and by the app when one is created offline (new-note.ts, Requirements: 34), from
 * the templates' text kept on the device (offline-templates.ts).
 */
import { localDate } from "./values";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const PLACEHOLDER = /\{\{\s*(title|date|weekday|time)\s*(?:([+-])\s*(\d{1,4}))?\s*\}\}/g;

/**
 * A template's text with its placeholders filled (see the top of this file). `day` (`YYYY-MM-DD`)
 * is the day `{{date}}` and `{{weekday}}` stand for: a journal entry's; today without it.
 */
export function fillTemplate(template: string, values: { title: string; now: Date; day?: string }): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const [y, m, d] = values.day ? values.day.split("-").map(Number) : [];
  const day = y ? new Date(y, m! - 1, d) : values.now;
  return template.replace(PLACEHOLDER, (whole, name: string, sign?: string, days?: string) => {
    if (name === "date") return localDate(day, sign ? (sign === "-" ? -1 : 1) * Number(days) : 0);
    if (sign) return whole; // Only dates take a number of days.
    if (name === "title") return values.title;
    if (name === "weekday") return WEEKDAYS[day.getDay()]!;
    return `${pad(values.now.getHours())}:${pad(values.now.getMinutes())}`;
  });
}

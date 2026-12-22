/**
 * A template's placeholders filled (server/templates.ts lists them): by the server when a note is
 * created online, and by the app when one is created offline (new-note.ts, Requirements: 34), from
 * the templates' text kept on the device (offline-templates.ts). Also the folder a template names
 * for its notes (templateFolder), read the same way in both.
 */
import { localDate } from "./values";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const PLACEHOLDER = /\{\{\s*(title|date|weekday|time)\s*(?:([+-])\s*(\d{1,4}))?\s*\}\}/g;

/**
 * A line saying where a template's notes go: `{{folder: Work/Meetings}}`, alone on its line, other
 * placeholders allowed in it (`{{folder: Log/{{date}}}}`).
 */
const FOLDER_LINE = /^[ \t]*\{\{[ \t]*folder[ \t]*:((?:[^{}\r\n]|\{\{[^{}\r\n]*\}\})*)\}\}[ \t]*(?:\r\n|\n|\r)?$/;

/** A text's lines, each with its line end. */
const linesOf = (text: string): string[] => text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];

/**
 * A template without its folder lines and the empty lines around them: what its notes start as.
 * Between two texts one empty line stays, if there was any, so their paragraphs do not become one.
 */
export function withoutFolderLine(template: string): string {
  const lines = linesOf(template);
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!FOLDER_LINE.test(lines[i]!)) {
      kept.push(lines[i]!);
      continue;
    }
    let empty: string | undefined;
    while (kept.length && !kept.at(-1)!.trim()) empty = kept.pop();
    while (i + 1 < lines.length && !lines[i + 1]!.trim()) empty = lines[++i];
    if (empty !== undefined && kept.length && i + 1 < lines.length) kept.push(empty);
  }
  return kept.join("");
}

/**
 * The folder a template names for its notes, from its first folder line: `""` for the top one,
 * null when it names none. Dates, weekday and time are filled for `now`, the time as `09.05`: a
 * colon is not allowed in a folder's name on Windows and network shares (as defaultNoteName).
 * `{{title}}` is not filled: the folder is shown before the name is typed.
 */
export function templateFolder(template: string, now: Date): string | null {
  const line = linesOf(template).find((l) => FOLDER_LINE.test(l));
  if (line === undefined) return null;
  const filled = fillPlaceholders(FOLDER_LINE.exec(line)![1]!, { now, timeSeparator: "." });
  return filled.trim().replace(/^\/+|\/+$/g, "");
}

/**
 * A template's text with its placeholders filled (see the top of this file), its folder lines
 * taken out. `day` (`YYYY-MM-DD`) is the day `{{date}}` and `{{weekday}}` stand for: a journal
 * entry's; today without it.
 */
export function fillTemplate(template: string, values: { title: string; now: Date; day?: string }): string {
  return fillPlaceholders(withoutFolderLine(template), values);
}

function fillPlaceholders(text: string, values: { title?: string; now: Date; day?: string; timeSeparator?: string }): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const [y, m, d] = values.day ? values.day.split("-").map(Number) : [];
  const day = y ? new Date(y, m! - 1, d) : values.now;
  return text.replace(PLACEHOLDER, (whole, name: string, sign?: string, days?: string) => {
    if (name === "date") return localDate(day, sign ? (sign === "-" ? -1 : 1) * Number(days) : 0);
    if (sign) return whole; // Only dates take a number of days.
    if (name === "title") return values.title ?? whole;
    if (name === "weekday") return WEEKDAYS[day.getDay()]!;
    return `${pad(values.now.getHours())}${values.timeSeparator ?? ":"}${pad(values.now.getMinutes())}`;
  });
}

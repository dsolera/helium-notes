/**
 * Note templates (Requirements: 13, 18, 25). Templates are Markdown files in `/data/templates/`,
 * next to the notes rather than inside them: they are not indexed, so their tasks, tags and words
 * never show up in searches and widgets. They are created, edited, renamed and deleted on the
 * Templates page (the routes in notes.ts), or on disk. The file name is the template's name
 * (`Meeting.md`: "Meeting"). Tags a new note should have are written in its template.
 *
 * Default and Journal (FIXED_NAMES) are always listed, with or without their file, and can be
 * edited but neither renamed nor deleted from the app, and no other template takes their names in
 * another case. Without their file, their built-in text is used, and saving one writes the file.
 *
 * `Default.md`, when there is one, is the default template: chosen at first in the New note
 * dialog, and what a note starts as when a link to a missing note is opened. Without it, the
 * built-in blank template (the name as the heading) is.
 *
 * `Journal.md` is what a journal entry starts as (Requirements: 25), however it is opened: Today,
 * a link, or its address. Without it, the built-in journal template (journalTemplate) is. Its
 * dates are the entry's day, not the day it is written: yesterday's entry written this morning
 * gets yesterday's date.
 *
 * Placeholders, filled when a note is created from a template:
 * - `{{title}}`: the new note's name;
 * - `{{date}}`, `{{date+7}}`, `{{date-1}}`: today's date (the server's, as `today` in searches),
 *   or another day;
 * - `{{weekday}}`: that day's name (`Friday`), in English like the rest of Markling;
 * - `{{time}}`: the time now, `HH:MM`.
 * Anything else between `{{` and `}}` stays as written: no scripting (Requirements: 28).
 */
import { t } from "../shared/i18n";
import { mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { localDate } from "../shared/values";

export const TEMPLATES_DIR = "templates";

/**
 * The built-in blank template: the note's name as its heading, level 2: the top bar already
 * shows the name in large type, so a level-1 heading repeated it as large again.
 */
export const BLANK_TEMPLATE = "## {{title}}\n\n";

/** The default template's name: `Default.md`. */
export const DEFAULT_NAME = "Default";

/** The journal template's name: `Journal.md`. */
export const JOURNAL_NAME = "Journal";

/**
 * The journal template Markling starts with (written as `Journal.md` on the first start), and
 * uses when there is no `Journal.md`: the day as a level-2 heading (as the blank template's),
 * the `#journal` tag, and a Notes section one level below it. No widget of tasks due: a query shows what is due when the entry is read, not on its
 * day, so an old entry would list today's tasks; the menu's Due item shows them instead.
 */
export function journalTemplate(): string {
  return `## {{weekday}} {{date}}

#journal

### ${t("home.journalNotes")}

`;
}

/** Default and Journal: always listed, never renamed or deleted from the app. */
export const FIXED_NAMES: readonly string[] = [DEFAULT_NAME, JOURNAL_NAME];

/** A fixed template's built-in text (used without its file, and by Reset), or null for another name. */
export function builtInTemplate(name: string): string | null {
  return name === DEFAULT_NAME ? BLANK_TEMPLATE : name === JOURNAL_NAME ? journalTemplate() : null;
}

/** The fixed name `name` is, ignoring case ("default": Default), or null. */
export function fixedNameLike(name: string): string | null {
  return FIXED_NAMES.find((f) => f.toLowerCase() === name.toLowerCase()) ?? null;
}

/** Largest template read or saved: templates are short. */
export const MAX_TEMPLATE_BYTES = 256 * 1024;

/** Whether `name` may be a template's name: one file name in the templates folder, not hidden. */
export function validName(name: string): boolean {
  return name.length > 0 && name.length <= 200 && !/[/\\\0]/.test(name) && !name.startsWith(".") && name.trim() === name;
}

/** The templates' names (their file names without `.md`), sorted; none when the folder is missing. */
export async function listTemplates(dataDir: string): Promise<string[]> {
  const dir = join(dataDir, TEMPLATES_DIR);
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".md") && validName(e.name.slice(0, -3)))
    .map((e) => e.name.slice(0, -3))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * A template's text, or null when there is no such template. Never outside the templates folder,
 * also through a symbolic link.
 */
export async function readTemplate(dataDir: string, name: string): Promise<string | null> {
  const file = await templateFile(dataDir, name);
  if (!file) return null;
  try {
    if ((await stat(file)).size > MAX_TEMPLATE_BYTES) return null;
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * A template's file, when there is one: its real path, inside the templates folder (also through
 * a symbolic link), or null.
 */
export async function templateFile(dataDir: string, name: string): Promise<string | null> {
  if (!validName(name)) return null;
  try {
    const root = await realpath(join(dataDir, TEMPLATES_DIR));
    const real = await realpath(join(root, name + ".md"));
    if (!real.startsWith(root + sep)) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * Where a template is written: its file (templateFile), or, when there is none, a new one in the
 * templates folder, created if missing. Null for a name refused, or a link that leaves the folder.
 */
export async function writableTemplateFile(dataDir: string, name: string): Promise<string | null> {
  if (!validName(name)) return null;
  const existing = await templateFile(dataDir, name);
  if (existing) return existing;
  try {
    await mkdir(join(dataDir, TEMPLATES_DIR), { recursive: true });
    const root = await realpath(join(dataDir, TEMPLATES_DIR));
    const target = join(root, name + ".md");
    // Something there that is not a template file (a folder, a link out of the folder): refused.
    if (await stat(target).catch(() => null)) return null;
    return target;
  } catch {
    return null;
  }
}

/** A template in the Templates page's list. */
export interface TemplateItem {
  name: string;
  /** Default or Journal: never renamed or deleted from the app. */
  fixed: boolean;
  /** Whether its file is there (a fixed one without it uses its built-in text). */
  exists: boolean;
  /** Its first line with text, to recognise it by (often its heading). */
  firstLine: string;
}

/** Every template, Default and Journal first (with or without their file), then the others by name. */
export async function listTemplateItems(dataDir: string): Promise<TemplateItem[]> {
  const names = await listTemplates(dataDir);
  const others = names.filter((n) => !FIXED_NAMES.includes(n));
  return Promise.all(
    [...FIXED_NAMES, ...others].map(async (name) => {
      const exists = (await templateFile(dataDir, name)) !== null;
      const shown = (await readTemplate(dataDir, name)) ?? builtInTemplate(name) ?? "";
      const firstLine = shown.split("\n").find((l) => l.trim())?.trim().slice(0, 200) ?? "";
      return { name, fixed: FIXED_NAMES.includes(name), exists, firstLine };
    }),
  );
}

/** The default template: `Default.md` when there is one, the built-in blank one otherwise. */
export async function readDefaultTemplate(dataDir: string): Promise<string> {
  return (await readTemplate(dataDir, DEFAULT_NAME)) ?? BLANK_TEMPLATE;
}

/** The journal template: `Journal.md` when there is one, the built-in one otherwise. */
export async function readJournalTemplate(dataDir: string): Promise<string> {
  return (await readTemplate(dataDir, JOURNAL_NAME)) ?? journalTemplate();
}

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

/**
 * Query widgets (Requirements: 27–28): a fenced code block in the `query` language, whose body
 * is a search query and whose opening line holds a few settings.
 *
 *     ```query title="This week" limit=5 show=tasks sort=name
 *     is:open due<=today+7
 *     ```
 *
 * In other Markdown editors it stays a readable code block. Shared by the renderer (which
 * leaves a placeholder) and the client code that fills it (widget-view.ts).
 */
import { parseSort, type Sort } from "./query";

/** What a widget shows: one group of results, or (null) every group the search page would. */
export const SHOWS = ["notes", "tasks", "files"] as const;
export type Show = (typeof SHOWS)[number];

export interface QueryWidget {
  /** The search query: the block's lines, joined by spaces. */
  query: string;
  /** The card's heading; null for the query itself. */
  title: string | null;
  /** Rows per group. */
  limit: number;
  show: Show | null;
  /** Null: best match first when the query has words, by name otherwise (the server's default). */
  sort: Sort | null;
}

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 100;

/** Whether a fenced block's info string makes it a query widget: its first word is `query`. */
export function isQueryWidget(info: string): boolean {
  return /^query(\s|$)/.test(info.trim());
}

/** A setting on the opening line: `name=value` or `name="value with spaces"`. */
const SETTING = /^([a-z]+)=(?:"([^"]*)"|([^"\s]\S*))\s*/;

/**
 * The widget a fenced block describes, from its info string (`query title=…`) and its body, or
 * an error to show in its place: an unknown setting, a bad value, or no query.
 */
export function parseWidget(info: string, body: string): { widget: QueryWidget } | { error: string } {
  const widget: QueryWidget = { query: body.split("\n").map((l) => l.trim()).filter(Boolean).join(" "), title: null, limit: DEFAULT_LIMIT, show: null, sort: null };
  let rest = info.trim().replace(/^query\s*/, "");
  while (rest) {
    const m = SETTING.exec(rest);
    if (!m) return { error: `Not a setting: ${rest.split(/\s/)[0]}` };
    const [whole, name, quoted, plain] = m;
    const value = quoted ?? plain!;
    rest = rest.slice(whole.length);
    if (name === "title") widget.title = value.trim() || null;
    else if (name === "limit") {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) return { error: `limit must be a whole number from 1 to ${MAX_LIMIT}` };
      widget.limit = Math.min(n, MAX_LIMIT);
    } else if (name === "show") {
      const show = SHOWS.find((s) => s === value);
      if (!show) return { error: `show must be ${SHOWS.join(", ")}` };
      widget.show = show;
    } else if (name === "sort") {
      const sort = parseSort(value);
      if (!sort) return { error: "sort must be relevance, name or modified" };
      widget.sort = sort;
    } else return { error: `Unknown setting: ${name} (title, limit, show, sort)` };
  }
  if (!widget.query) return { error: "No query: write it on the lines inside the block" };
  return { widget };
}

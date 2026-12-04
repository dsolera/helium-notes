/**
 * Widgets (Requirements: 27–28): fenced code blocks in the `query` or `tags` language, with a
 * few settings on the opening line. In other Markdown editors they stay readable code blocks.
 * Shared by the renderer (which leaves a placeholder), the index (which leaves their text out)
 * and the client code that fills them (widget-view.ts).
 *
 *     ```query title="This week" limit=5 show=tasks sort=name open=line changed=no
 *     is:open due<=today+7
 *     ```
 *
 *     ```tags limit=20 sort=name
 *     #garden #work -#garden/archive
 *     ```
 */
import { parseSort, type Sort } from "./query";

export const WIDGET_KINDS = ["query", "tags"] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

/** What a query widget shows: one group of results, or (null) every group the search page would. */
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
  /**
   * Where a row opens its note: at the top (the default: a widget used as a list of notes, on
   * Home or a dashboard), or at the line the search found (a task, the matching words), as the
   * search page does.
   */
  open: Open;
  /**
   * Whether a note's row says when it last changed ("2 hours ago"): `changed=yes|no`. Without the
   * setting, only when sorted by it (`sort=modified`).
   */
  changed: boolean;
}

export const OPENS = ["top", "line"] as const;
export type Open = (typeof OPENS)[number];

/** The Tags widget: every tag with its number of notes, nested tags under their parents. */
export interface TagsWidget {
  /** The card's heading; null for "Tags". */
  title: string | null;
  /** Top-level tags shown at first; the rest behind "Show all". */
  limit: number;
  /** Most used first, or by name. */
  sort: "count" | "name";
  /**
   * Only these tags and the tags nested under them (lowercased, without `#`); empty for every
   * tag.
   */
  include: string[];
  /** Never these tags, nor the tags nested under them, even inside an included one. */
  exclude: string[];
}

export const DEFAULT_LIMIT = 10;
export const DEFAULT_TAGS_LIMIT = 20;
export const MAX_LIMIT = 100;

/**
 * A query widget's rows, fetched with one row more than its limit: without the note the widget
 * sits in (when `self` is given), cut to the limit. `more` is the server's (more than limit + 1
 * matched) or whether rows were left over after the cut.
 */
export function rowsShown<T extends { path: string }>(
  rows: T[],
  more: boolean,
  limit: number,
  self: string | null,
): { rows: T[]; more: boolean } {
  const kept = self === null ? rows : rows.filter((r) => r.path !== self);
  return { rows: kept.slice(0, limit), more: more || kept.length > limit };
}

/** The kind of widget a fenced block is, from its info string's first word, or null for code. */
export function widgetKind(info: string): WidgetKind | null {
  const word = /^(\S+)/.exec(info.trim())?.[1];
  return WIDGET_KINDS.find((k) => k === word) ?? null;
}

/** A setting on the opening line: `name=value` or `name="value with spaces"`. */
const SETTING = /^([a-z]+)=(?:"([^"]*)"|([^"\s]\S*))\s*/;

/** The settings after the widget's kind, in order, or an error for text that is not one. */
function settings(info: string): [string, string][] | { error: string } {
  const out: [string, string][] = [];
  let rest = info.trim().replace(/^\S+\s*/, "");
  while (rest) {
    const m = SETTING.exec(rest);
    if (!m) return { error: `Not a setting: ${rest.split(/\s/)[0]}` };
    out.push([m[1]!, m[2] ?? m[3]!]);
    rest = rest.slice(m[0].length);
  }
  return out;
}

function parseLimit(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_LIMIT) : null;
}

const LIMIT_ERROR = `limit must be a whole number from 1 to ${MAX_LIMIT}`;

/**
 * The query widget a fenced block describes, from its info string (`query title=…`) and its
 * body, or an error to show in its place: an unknown setting, a bad value, or no query.
 */
export function parseWidget(info: string, body: string): { widget: QueryWidget } | { error: string } {
  const widget: QueryWidget = { query: body.split("\n").map((l) => l.trim()).filter(Boolean).join(" "), title: null, limit: DEFAULT_LIMIT, show: null, sort: null, open: "top", changed: false };
  let changed: boolean | null = null;
  const list = settings(info);
  if ("error" in list) return list;
  for (const [name, value] of list) {
    if (name === "title") widget.title = value.trim() || null;
    else if (name === "limit") {
      const n = parseLimit(value);
      if (n === null) return { error: LIMIT_ERROR };
      widget.limit = n;
    } else if (name === "show") {
      const show = SHOWS.find((s) => s === value);
      if (!show) return { error: `show must be ${SHOWS.join(", ")}` };
      widget.show = show;
    } else if (name === "sort") {
      const sort = parseSort(value);
      if (!sort) return { error: "sort must be relevance, name or modified" };
      widget.sort = sort;
    } else if (name === "open") {
      const open = OPENS.find((o) => o === value);
      if (!open) return { error: `open must be ${OPENS.join(" or ")}` };
      widget.open = open;
    } else if (name === "changed") {
      if (value !== "yes" && value !== "no") return { error: "changed must be yes or no" };
      changed = value === "yes";
    } else return { error: `Unknown setting: ${name} (title, limit, show, sort, open, changed)` };
  }
  widget.changed = changed ?? widget.sort === "modified";
  if (!widget.query) return { error: "No query: write it on the lines inside the block" };
  return { widget };
}

/**
 * The Tags widget a fenced block describes (`tags limit=… sort=count|name`). Its body lists
 * zero or more tags, separated by spaces or lines: `#garden` keeps only the tags it names and
 * those nested under them (any of them, when several), `-#garden/archive` leaves one out with
 * those under it. Empty: every tag.
 */
export function parseTagsWidget(info: string, body: string): { widget: TagsWidget } | { error: string } {
  const widget: TagsWidget = { title: null, limit: DEFAULT_TAGS_LIMIT, sort: "count", include: [], exclude: [] };
  const list = settings(info);
  if ("error" in list) return list;
  for (const [name, value] of list) {
    if (name === "title") widget.title = value.trim() || null;
    else if (name === "limit") {
      const n = parseLimit(value);
      if (n === null) return { error: LIMIT_ERROR };
      widget.limit = n;
    } else if (name === "sort") {
      if (value !== "count" && value !== "name") return { error: "sort must be count or name" };
      widget.sort = value;
    } else return { error: `Unknown setting: ${name} (title, limit, sort)` };
  }
  for (const word of body.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(-?)#?([\p{L}\p{N}_][\p{L}\p{N}_/-]*)$/u.exec(word);
    const tag = m?.[2]?.replace(/[/-]+$/, "").toLowerCase();
    if (!m || !tag) return { error: `Inside the block: tags such as #garden, or -#garden to leave one out (not "${word}")` };
    const list = m[1] ? widget.exclude : widget.include;
    if (!list.includes(tag)) list.push(tag);
  }
  return { widget };
}

/**
 * The search for the notes a Tags widget is about, for its title's link: its tags as
 * alternatives (`#garden,work`: any of them), or any tag (`is:tagged`), without the ones left
 * out (`-#garden/archive`). A note with an excluded tag is left out even when it also has a shown
 * one: the search is about notes, the widget about tags.
 */
export function tagsWidgetQuery(widget: Pick<TagsWidget, "include" | "exclude">): string {
  const include = widget.include.length ? "#" + widget.include.join(",") : "is:tagged";
  return [include, ...widget.exclude.map((t) => "-#" + t)].join(" ");
}

/** A tag in the Tags widget, with the tags nested directly under it. */
export interface TagNode {
  tag: string;
  notes: number;
  children: TagNode[];
}

/**
 * The tags (from `/api/tags`: every tag and every parent of a nested one, with its number of
 * notes) as a tree: each tag under its parent, each level most used first (then by name), or
 * by name. With tags to include, only those and the ones nested under them; never the excluded
 * ones nor those under them. A tag whose parent is left out goes to the top level. Numbers stay
 * as the index counts them: a parent still counts the notes of an excluded child.
 */
export function tagTree(tags: readonly { tag: string; notes: number }[], widget: Pick<TagsWidget, "sort" | "include" | "exclude">): TagNode[] {
  const nodes = new Map<string, TagNode>();
  const top: TagNode[] = [];
  const within = (tag: string, list: readonly string[]) => list.some((t) => tag === t || tag.startsWith(t + "/"));
  const kept = tags.filter((t) => (widget.include.length === 0 || within(t.tag, widget.include)) && !within(t.tag, widget.exclude));
  // Parents first: a parent's name is a prefix of its children's, so it is shorter.
  for (const t of [...kept].sort((a, b) => a.tag.length - b.tag.length)) {
    const node: TagNode = { tag: t.tag, notes: t.notes, children: [] };
    nodes.set(t.tag, node);
    const slash = t.tag.lastIndexOf("/");
    const parent = slash < 0 ? undefined : nodes.get(t.tag.slice(0, slash));
    (parent ? parent.children : top).push(node);
  }
  const byName = (a: TagNode, b: TagNode) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0);
  const order = widget.sort === "name" ? byName : (a: TagNode, b: TagNode) => b.notes - a.notes || byName(a, b);
  const sortAll = (list: TagNode[]) => {
    list.sort(order);
    for (const n of list) sortAll(n.children);
  };
  sortAll(top);
  return top;
}

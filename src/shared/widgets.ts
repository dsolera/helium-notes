/**
 * Widgets (Requirements: 27–28, 67): fenced code blocks in the `query`, `tags` or `map` language,
 * with a few settings on the opening line. In other Markdown editors they stay readable code blocks.
 * Shared by the renderer (which leaves a placeholder), the index (which leaves their text out)
 * and the client code that fills them (widget-view.ts). Each kind's settings are described once
 * (WIDGET_SETTINGS), for the parser, the Help dialog and the editor's widget tools.
 *
 *     ```query title="This week" limit=5 show=tasks sort=name open=line changed=no group=note columns=3
 *     is:open due<=today+7
 *     ```
 *
 *     ```tags limit=20 sort=name
 *     #garden #work -#garden/archive
 *     ```
 *
 *     ```map height=large limit=200 open=top
 *     #garden
 *     ```
 */
import { formatNumber } from "./format";
import { joinList, t } from "./i18n";
import { parseSort, type Sort } from "./query";

export const WIDGET_KINDS = ["query", "tags", "map"] as const;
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
  /** `group=note`: the tasks under a heading for each note they are in, instead of one list. */
  group: "note" | null;
  /** Columns of rows on a computer (`columns=1…6`), fewer where they do not fit; phones always have one. */
  columns: number;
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
  /** Columns of tags on a computer (`columns=1…6`), fewer where they do not fit; null for as many as fit. Phones have one. */
  columns: number | null;
}

/** The Map widget: the places (`location` attributes) of the notes or tasks a search finds, on a map. */
export interface MapWidget {
  /** The search query, as a query widget's; empty for every place in the notes. */
  query: string;
  /** The heading over the map; null for none. */
  title: string | null;
  /** Places at most. */
  limit: number;
  height: MapHeight;
  /** Where a place opens its note: at its line (the default: a note may have many), or at the top. */
  open: Open;
  /** Columns of the list of places under the map, on a computer, as a query widget's rows. */
  columns: number;
}

export const MAP_HEIGHTS = ["small", "medium", "large"] as const;
export type MapHeight = (typeof MAP_HEIGHTS)[number];
export const DEFAULT_PLACES = 100;
export const MAX_PLACES = 500;

export const DEFAULT_LIMIT = 10;
/** A query widget's columns on a computer without the setting. */
export const DEFAULT_COLUMNS = 2;
export const MAX_COLUMNS = 6;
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

/** A value a setting can take: what is written, and what it means in a form. */
export interface SettingValue {
  value: string;
  label: string;
}

/**
 * A setting a widget's opening line can have. Its one description, read by the parser, the Help
 * dialog, the editor's suggestions and the Widget dialog, so they cannot drift apart.
 */
export interface SettingSpec {
  name: string;
  /** Its name in a form. */
  label: string;
  /** `text`: any words, written quoted; `int`: a whole number, min to max; `choice`: one of `values`. */
  type: "text" | "int" | "choice";
  values?: readonly SettingValue[];
  min?: number;
  /** Larger numbers are read as this one, not refused. */
  max?: number;
  /** What the widget does without the setting, when that is one of its values; none when it depends. */
  default?: string;
  /** For a `choice` without a default: the form's name for leaving it out ("All", "Default"). */
  unset?: string;
  /** For `text`: the value Help shows as an example. */
  example?: string;
  /** What it does, in a few words: Help's line, and the suggestion's detail. */
  help: string;
}

const LIMIT_RANGE = { min: 1, max: MAX_LIMIT } as const;

/**
 * Gives `item` its words as getters, read from the catalog each time they are used, so they are in
 * the interface's language of that moment (these tables are made when the module loads, before
 * the language is known).
 */
function words<T extends object, P extends "label" | "help" | "unset" | "example">(item: T, texts: Record<P, () => string>): T & Record<P, string> {
  for (const [prop, text] of Object.entries(texts) as [P, () => string][]) Object.defineProperty(item, prop, { get: text, enumerable: true });
  return item as T & Record<P, string>;
}

/** A value of a choice, with its name in a form. */
const value = (v: string, label: () => string): SettingValue => words({ value: v }, { label });

/** `columns=1|2|3|4|5|6`: rows side by side on a computer, at most. */
const columnValues = () => Array.from({ length: MAX_COLUMNS }, (_, i) => value(String(i + 1), () => formatNumber(i + 1)));

const QUERY_SETTINGS: readonly SettingSpec[] = [
  words({ name: "title", type: "text" as const }, { label: () => t("widget.title"), example: () => t("widget.titleExample"), help: () => t("widget.titleHelp") }),
  words(
    { name: "limit", type: "int" as const, ...LIMIT_RANGE, default: String(DEFAULT_LIMIT) },
    { label: () => t("widget.rows"), help: () => t("widget.rowsHelp", { max: MAX_LIMIT }) },
  ),
  words(
    {
      name: "show",
      type: "choice" as const,
      values: [value("notes", () => t("widget.showNotes")), value("tasks", () => t("widget.showTasks")), value("files", () => t("widget.showFiles"))],
    },
    { label: () => t("widget.show"), unset: () => t("widget.showAll"), help: () => t("widget.showHelp") },
  ),
  words(
    {
      name: "sort",
      type: "choice" as const,
      values: [value("relevance", () => t("widget.sortRelevance")), value("name", () => t("widget.sortName")), value("modified", () => t("widget.sortModified"))],
      // What the search does without it: best match when the query has words, by name otherwise.
      default: "relevance",
    },
    { label: () => t("widget.sort"), help: () => t("widget.sortHelp") },
  ),
  words(
    { name: "open", type: "choice" as const, values: [value("top", () => t("widget.openTop")), value("line", () => t("widget.openLine"))], default: "top" },
    { label: () => t("widget.open"), help: () => t("widget.openHelp") },
  ),
  words(
    { name: "changed", type: "choice" as const, values: [value("yes", () => t("widget.yes")), value("no", () => t("widget.no"))] },
    { label: () => t("widget.changed"), unset: () => t("widget.default"), help: () => t("widget.changedHelp", { example: "sort=modified" }) },
  ),
  words(
    { name: "group", type: "choice" as const, values: [value("note", () => t("widget.groupNote"))] },
    { label: () => t("widget.group"), unset: () => t("widget.no"), help: () => t("widget.groupHelp") },
  ),
  words(
    { name: "columns", type: "choice" as const, values: columnValues(), default: String(DEFAULT_COLUMNS) },
    { label: () => t("widget.columns"), help: () => t("widget.columnsHelp", { columns: formatNumber(DEFAULT_COLUMNS) }) },
  ),
];

const TAGS_SETTINGS: readonly SettingSpec[] = [
  words({ name: "title", type: "text" as const }, { label: () => t("widget.title"), example: () => t("widget.tagsTitleExample"), help: () => t("widget.tagsTitleHelp") }),
  words(
    { name: "limit", type: "int" as const, ...LIMIT_RANGE, default: String(DEFAULT_TAGS_LIMIT) },
    { label: () => t("widget.rows"), help: () => t("widget.tagsRowsHelp") },
  ),
  words(
    { name: "sort", type: "choice" as const, values: [value("count", () => t("widget.sortCount")), value("name", () => t("widget.sortName"))], default: "count" },
    { label: () => t("widget.sort"), help: () => t("widget.tagsSortHelp") },
  ),
  words(
    { name: "columns", type: "choice" as const, values: columnValues() },
    { label: () => t("widget.columns"), unset: () => t("widget.columnsFit"), help: () => t("widget.tagsColumnsHelp") },
  ),
];

const MAP_SETTINGS: readonly SettingSpec[] = [
  words({ name: "title", type: "text" as const }, { label: () => t("widget.title"), example: () => t("widget.mapTitleExample"), help: () => t("widget.titleHelp") }),
  words(
    { name: "limit", type: "int" as const, min: 1, max: MAX_PLACES, default: String(DEFAULT_PLACES) },
    { label: () => t("widget.places"), help: () => t("widget.placesHelp", { max: MAX_PLACES }) },
  ),
  words(
    {
      name: "height",
      type: "choice" as const,
      values: [value("small", () => t("widget.heightSmall")), value("medium", () => t("widget.heightMedium")), value("large", () => t("widget.heightLarge"))],
      default: "medium",
    },
    { label: () => t("widget.height"), help: () => t("widget.heightHelp") },
  ),
  words(
    { name: "open", type: "choice" as const, values: [value("line", () => t("widget.openPlace")), value("top", () => t("widget.openTop"))], default: "line" },
    { label: () => t("widget.open"), help: () => t("widget.mapOpenHelp") },
  ),
  words(
    { name: "columns", type: "choice" as const, values: columnValues(), default: String(DEFAULT_COLUMNS) },
    { label: () => t("widget.listColumns"), help: () => t("widget.mapColumnsHelp", { columns: formatNumber(DEFAULT_COLUMNS) }) },
  ),
];

/** Each kind's settings, in the order they are written. */
export const WIDGET_SETTINGS: Record<WidgetKind, readonly SettingSpec[]> = { query: QUERY_SETTINGS, tags: TAGS_SETTINGS, map: MAP_SETTINGS };

/** A setting as Help shows it: `title="This week"`, `limit=10`, `sort=relevance|name|modified`. */
export function settingExample(spec: SettingSpec): string {
  if (spec.type === "text") return `${spec.name}="${spec.example ?? ""}"`;
  if (spec.type === "int") return `${spec.name}=${spec.default ?? spec.min ?? 1}`;
  return `${spec.name}=${(spec.values ?? []).map((v) => v.value).join("|")}`;
}


/** A setting's value as the widget reads it (a number cut to its maximum), or an error. */
function settingValue(spec: SettingSpec, value: string): { value: string } | { error: string } {
  if (spec.type === "text") return { value };
  if (spec.type === "int") {
    const n = Number(value);
    const min = spec.min ?? 1;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min) {
      return { error: spec.max ? t("widget.errorRange", { name: spec.name, min, max: spec.max }) : t("widget.errorFrom", { name: spec.name, min }) };
    }
    return { value: String(spec.max ? Math.min(n, spec.max) : n) };
  }
  const values = (spec.values ?? []).map((v) => v.value);
  return values.includes(value) ? { value } : { error: t("widget.errorChoice", { name: spec.name, values: joinList(values, "disjunction") }) };
}

/**
 * The settings written on a widget's opening line (`query title="This week" limit=5`), checked
 * against its kind's: only those written (a setting left out stays out, even when its value
 * would be the default), the last one winning when one is written twice. Or the error to show:
 * text that is not a setting, an unknown setting, a bad value.
 */
export function readSettings(kind: WidgetKind, info: string): { settings: Record<string, string> } | { error: string } {
  return readSettingsFrom(WIDGET_SETTINGS[kind], info);
}

/** readSettings, with the settings described by `specs`. */
export function readSettingsFrom(specs: readonly SettingSpec[], info: string): { settings: Record<string, string> } | { error: string } {
  const settings: Record<string, string> = {};
  let rest = info.trim().replace(/^\S+\s*/, "");
  while (rest) {
    const m = SETTING.exec(rest);
    if (!m) return { error: t("widget.errorNotSetting", { text: rest.split(/\s/)[0]! }) };
    const name = m[1]!;
    const spec = specs.find((s) => s.name === name);
    if (!spec) return { error: t("widget.errorUnknown", { name, names: specs.map((s) => s.name).join(", ") }) };
    const value = settingValue(spec, m[2] ?? m[3]!);
    if ("error" in value) return value;
    settings[name] = value.value;
    rest = rest.slice(m[0].length);
  }
  return { settings };
}

/**
 * A widget's opening line from its settings, without the fence: the kind, then the settings in
 * their usual order, leaving out the empty ones and those saying what the widget does without
 * them. A title is quoted, its `"` written as `”` (a quoted value cannot hold one). Unknown
 * settings are dropped.
 */
export function writeInfo(kind: WidgetKind, settings: Readonly<Record<string, string>>): string {
  const words: string[] = [kind];
  for (const spec of WIDGET_SETTINGS[kind]) {
    const value = settings[spec.name]?.trim();
    if (!value || value === spec.default) continue;
    words.push(spec.type === "text" ? `${spec.name}="${value.replaceAll('"', "”")}"` : `${spec.name}=${value}`);
  }
  return words.join(" ");
}

/**
 * The settings of an opening line the Widget dialog can keep, and the words it cannot, as
 * written (`colour=red`, `limit=two`, a stray word), to say they will be dropped. Unlike
 * readSettings, a mistake does not stop the reading.
 */
export function keptSettings(kind: WidgetKind, info: string): { settings: Record<string, string>; dropped: string[] } {
  const specs = WIDGET_SETTINGS[kind];
  const settings: Record<string, string> = {};
  const dropped: string[] = [];
  let rest = info.trim().replace(/^\S+\s*/, "");
  while (rest) {
    const m = SETTING.exec(rest);
    if (!m) {
      const word = /^\S+\s*/.exec(rest)![0];
      dropped.push(word.trim());
      rest = rest.slice(word.length);
      continue;
    }
    const spec = specs.find((s) => s.name === m[1]);
    const value = spec && settingValue(spec, m[2] ?? m[3]!);
    if (value && "value" in value) settings[m[1]!] = value.value;
    else dropped.push(m[0].trim());
    rest = rest.slice(m[0].length);
  }
  return { settings, dropped };
}

/**
 * A whole widget block's lines, fences included: the opening line (writeInfo), then the body's
 * lines, trimmed, without empty ones. `fence` is the block's own (```` ``` ````, `~~~`).
 */
export function widgetBlock(kind: WidgetKind, settings: Readonly<Record<string, string>>, body: string, fence = "```"): string[] {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  return [fence + writeInfo(kind, settings), ...lines, fence];
}

/**
 * The query widget a fenced block describes, from its info string (`query title=…`) and its
 * body, or an error to show in its place: an unknown setting, a bad value, or no query.
 */
export function parseWidget(info: string, body: string): { widget: QueryWidget } | { error: string } {
  const read = readSettings("query", info);
  if ("error" in read) return read;
  const s = read.settings;
  const sort = parseSort(s.sort);
  const widget: QueryWidget = {
    query: body.split("\n").map((l) => l.trim()).filter(Boolean).join(" "),
    title: s.title?.trim() || null,
    limit: s.limit ? Number(s.limit) : DEFAULT_LIMIT,
    show: SHOWS.find((v) => v === s.show) ?? null,
    sort,
    open: OPENS.find((v) => v === s.open) ?? "top",
    changed: s.changed ? s.changed === "yes" : sort === "modified",
    group: s.group === "note" ? "note" : null,
    columns: s.columns ? Number(s.columns) : DEFAULT_COLUMNS,
  };
  if (!widget.query) return { error: t("widget.errorNoQuery") };
  return { widget };
}

/**
 * The Tags widget a fenced block describes (`tags limit=… sort=count|name`). Its body lists
 * zero or more tags, separated by spaces or lines: `#garden` keeps only the tags it names and
 * those nested under them (any of them, when several), `-#garden/archive` leaves one out with
 * those under it. Empty: every tag.
 */
export function parseTagsWidget(info: string, body: string): { widget: TagsWidget } | { error: string } {
  const read = readSettings("tags", info);
  if ("error" in read) return read;
  const s = read.settings;
  const widget: TagsWidget = {
    title: s.title?.trim() || null,
    limit: s.limit ? Number(s.limit) : DEFAULT_TAGS_LIMIT,
    sort: s.sort === "name" ? "name" : "count",
    include: [],
    exclude: [],
    columns: s.columns ? Number(s.columns) : null,
  };
  for (const word of body.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(-?)#?([\p{L}\p{N}_][\p{L}\p{N}_/-]*)$/u.exec(word);
    const tag = m?.[2]?.replace(/[/-]+$/, "").toLowerCase();
    if (!m || !tag) return { error: t("widget.errorTags", { word }) };
    const list = m[1] ? widget.exclude : widget.include;
    if (!list.includes(tag)) list.push(tag);
  }
  return { widget };
}

/** The Map widget a fenced block describes (`map height=… limit=…`), its body a search, or empty for every place. */
export function parseMapWidget(info: string, body: string): { widget: MapWidget } | { error: string } {
  const read = readSettings("map", info);
  if ("error" in read) return read;
  const s = read.settings;
  return {
    widget: {
      query: body.split("\n").map((l) => l.trim()).filter(Boolean).join(" "),
      title: s.title?.trim() || null,
      limit: s.limit ? Number(s.limit) : DEFAULT_PLACES,
      height: MAP_HEIGHTS.find((v) => v === s.height) ?? "medium",
      open: s.open === "top" ? "top" : "line",
      columns: s.columns ? Number(s.columns) : DEFAULT_COLUMNS,
    },
  };
}

/** The search for the notes (or tasks) a Map widget shows, for its title's link. */
export function mapWidgetQuery(widget: Pick<MapWidget, "query">): string {
  return `${widget.query} has:location`.trim();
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

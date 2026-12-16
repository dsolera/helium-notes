/**
 * Widgets (Requirements: 27–28, 49): fenced code blocks in the `query`, `tags` or `list` language,
 * with a few settings on the opening line. In other Markdown editors they stay readable code blocks.
 * Shared by the renderer (which leaves a placeholder), the index (which leaves their text out)
 * and the client code that fills them (widget-view.ts). Each kind's settings are described once
 * (WIDGET_SETTINGS), for the parser, the Help dialog and the editor's widget tools.
 *
 *     ```query title="This week" limit=5 show=tasks sort=name open=line changed=no group=note
 *     is:open due<=today+7
 *     ```
 *
 *     ```tags limit=20 sort=name
 *     #garden #work -#garden/archive
 *     ```
 */
import { parseSort, type Sort } from "./query";

export const WIDGET_KINDS = ["query", "tags", "list"] as const;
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

const QUERY_SETTINGS: readonly SettingSpec[] = [
  { name: "title", label: "Title", type: "text", example: "This week", help: "a title: a heading one level below the one above the widget" },
  { name: "limit", label: "Rows", type: "int", ...LIMIT_RANGE, default: String(DEFAULT_LIMIT), help: `rows shown, 1 to ${MAX_LIMIT}` },
  {
    name: "show",
    label: "Show",
    type: "choice",
    values: [
      { value: "notes", label: "Notes" },
      { value: "tasks", label: "Tasks" },
      { value: "files", label: "Files" },
    ],
    unset: "All",
    help: "one group only",
  },
  {
    name: "sort",
    label: "Sort",
    type: "choice",
    values: [
      { value: "relevance", label: "Best match" },
      { value: "name", label: "Name" },
      { value: "modified", label: "Last changed" },
    ],
    // What the search does without it: best match when the query has words, by name otherwise.
    default: "relevance",
    help: "how notes and files are sorted: best match (by name when the search has no words), name or last changed",
  },
  {
    name: "open",
    label: "Opens at",
    type: "choice",
    values: [
      { value: "top", label: "Top of the note" },
      { value: "line", label: "The line found" },
    ],
    default: "top",
    help: "a row opens its note at the top, or at the line found",
  },
  {
    name: "changed",
    label: "Changed",
    type: "choice",
    values: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" },
    ],
    unset: "Default",
    help: "whether notes say when they last changed; yes with sort=modified",
  },
  {
    name: "group",
    label: "Group tasks",
    type: "choice",
    values: [{ value: "note", label: "By note" }],
    unset: "No",
    help: "tasks under a heading for each note",
  },
];

const TAGS_SETTINGS: readonly SettingSpec[] = [
  { name: "title", label: "Title", type: "text", example: "Tags", help: "a title, as for query" },
  { name: "limit", label: "Rows", type: "int", ...LIMIT_RANGE, default: String(DEFAULT_TAGS_LIMIT), help: "tags shown" },
  {
    name: "sort",
    label: "Sort",
    type: "choice",
    values: [
      { value: "count", label: "Most used" },
      { value: "name", label: "Name" },
    ],
    default: "count",
    help: "most used first, or by name",
  },
];

/** From this many ticked items, a list block (`done=fold`) folds them under their count. */
export const DONE_FOLD_MIN = 5;

/** A list block's settings (list-block.ts). */
export const LIST_SETTINGS: readonly SettingSpec[] = [
  { name: "title", label: "Title", type: "text", example: "Groceries", help: "a title: a heading one level below the one above the list" },
  {
    name: "done",
    label: "Ticked",
    type: "choice",
    values: [
      { value: "fold", label: "Folded from five" },
      { value: "show", label: "Shown" },
      { value: "hide", label: "Hidden" },
    ],
    default: "fold",
    help: `ticked items, after the open ones: folded under their count from ${DONE_FOLD_MIN}, all shown, or only counted`,
  },
  {
    name: "add",
    label: "Add field",
    type: "choice",
    values: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" },
    ],
    default: "yes",
    help: "a field to add items",
  },
  {
    name: "sort",
    label: "Sort",
    type: "choice",
    values: [{ value: "name", label: "Name" }],
    unset: "As written",
    help: "items by name; as written otherwise",
  },
];

/** Each kind's settings, in the order they are written. */
export const WIDGET_SETTINGS: Record<WidgetKind, readonly SettingSpec[]> = { query: QUERY_SETTINGS, tags: TAGS_SETTINGS, list: LIST_SETTINGS };

/** A setting as Help shows it: `title="This week"`, `limit=10`, `sort=relevance|name|modified`. */
export function settingExample(spec: SettingSpec): string {
  if (spec.type === "text") return `${spec.name}="${spec.example ?? ""}"`;
  if (spec.type === "int") return `${spec.name}=${spec.default ?? spec.min ?? 1}`;
  return `${spec.name}=${(spec.values ?? []).map((v) => v.value).join("|")}`;
}

/** `a, b or c`. */
function either(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

/** A setting's value as the widget reads it (a number cut to its maximum), or an error. */
function settingValue(spec: SettingSpec, value: string): { value: string } | { error: string } {
  if (spec.type === "text") return { value };
  if (spec.type === "int") {
    const n = Number(value);
    const min = spec.min ?? 1;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min) return { error: `${spec.name} must be a whole number from ${min}${spec.max ? ` to ${spec.max}` : " up"}` };
    return { value: String(spec.max ? Math.min(n, spec.max) : n) };
  }
  const values = (spec.values ?? []).map((v) => v.value);
  return values.includes(value) ? { value } : { error: `${spec.name} must be ${either(values)}` };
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
    if (!m) return { error: `Not a setting: ${rest.split(/\s/)[0]}` };
    const name = m[1]!;
    const spec = specs.find((s) => s.name === name);
    if (!spec) return { error: `Unknown setting: ${name} (${specs.map((s) => s.name).join(", ")})` };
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
  };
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
  const read = readSettings("tags", info);
  if ("error" in read) return read;
  const s = read.settings;
  const widget: TagsWidget = {
    title: s.title?.trim() || null,
    limit: s.limit ? Number(s.limit) : DEFAULT_TAGS_LIMIT,
    sort: s.sort === "name" ? "name" : "count",
    include: [],
    exclude: [],
  };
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

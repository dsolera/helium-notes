/**
 * Widgets in view mode (Requirements: 27–28): each placeholder the renderer leaves for a
 * ```query or ```tags block, or checklist (markdown.ts), is filled once the note is on the page.
 *
 * - Query: the results of its query, from the same search API and in the same rows as the
 *   search page, compact: no snippets. The note it sits in is left out of its notes (Home is not
 *   listed in its own "Recently changed"); that note's tasks are not. Open tasks can be ticked from the widget; the task's
 *   note is saved with the same version check as any save.
 * - Tags: every tag with its number of notes, nested tags under their parents.
 * - Map: the places of what its search finds, on a map (map-view.ts), with a list of them under it,
 *   hidden until asked for. The list alone while maps are off in Settings (it says how to turn them on),
 *   offline, and when the map's code cannot be loaded.
 * - List: a checklist's items, to tick, add and remove (list-view.ts); drawn at once from the
 *   block itself, nothing fetched.
 *
 * A widget is drawn at once from its last results on this device (widget-cache.ts), or as grey
 * bars the first time, then filled with fresh results, redrawn only when they changed, so the
 * page neither waits nor jumps. Offline, the last results are shown read only, with when they
 * are from.
 *
 * A widget is filled again when its note is shown again, a few seconds after a task is ticked (the
 * task stays meanwhile, so it can be unticked), when the app returns to the
 * foreground, and after a change made elsewhere (change-watch.ts). Once it has shown results, a refresh that fails keeps them, and tries
 * once more a little later: on Android, coming back to the foreground often happens before the
 * network is back, and the reader should not see an error for a moment.
 */
import { joinList, t, tNodes } from "../shared/i18n";
import { withHere } from "./near-here";
import { withThisNote } from "../shared/query";
import { changedLabel } from "./changed-when";
import { api, ApiError, errorMessage, NetworkError } from "./api";
import { changedWhen } from "./changed-when";
import { keepWidget, keptWidget, retainWidgets, widgetKey } from "./widget-cache";
import { h } from "./dom";
import { own } from "./embed-scope";
import { noteUrl, tagUrl } from "../shared/links";
import { createParser, extractNote } from "../shared/markdown-parse";
import { DEFAULT_COLUMNS, mapWidgetQuery, parseMapWidget, parseTagsWidget, parseWidget, rowsShown, tagsWidgetQuery, tagTree, type MapWidget, type QueryWidget, type TagNode, type TagsWidget } from "../shared/widgets";
import { fileItem, lineAnchor, markedText, noteItem, taskDetails, taskResultClass, type SearchResponse, type TaskResult } from "./search-view";
import { isOpen } from "../shared/task-state";
import { setTask } from "../shared/tasks";
import { localMinute } from "../shared/values";
import { drawList, type ListViewOptions } from "./list-view";
import { isDemo } from "./demo";
import { placeRows, type PlaceRowOptions } from "./place-row";
import { fadeRows, FADE_MS } from "./row-fade";
import { settingLink } from "./setting-link";
import { knownMapSource, mapSource } from "./maps";
import type { MapSource, Place } from "../shared/location";

let parser: ReturnType<typeof createParser> | null = null;

export interface WidgetOptions {
  /** The note the widgets sit in: its query widgets leave it out of their notes. */
  path: string;
  /** Called after a task was ticked in a note: the note shown may be that one. */
  onNoteChanged: (path: string) => void;
  /** Offline (offline-note-view.ts): the last results only, read only, nothing fetched. */
  offline?: boolean;
  /** The note's kept copy, drawn while the server is asked (note-view.ts): the last results only, fetched once it answers. */
  keptOnly?: boolean;
  /**
   * The Widget dialog's preview (widget-dialog.ts): nothing read from or kept on the device,
   * tasks drawn but not ticked; the dialog keeps its links from opening.
   */
  preview?: boolean;
  /** In a note embedded in another, maybe one section only: the results of its other widgets are kept. */
  embedded?: boolean;
  /**
   * A widget whose block cannot be read gets a Fix… button calling this with the block's source
   * line (from 0): the note view opens the editor there, with the Widget dialog.
   */
  onFix?: (line: number) => void;
  /** Applies a change to a checklist of the note shown (list-view.ts); without it, lists are read only. */
  onListOp?: ListViewOptions["onListOp"];
}

/** The results each widget shows, as the server answered them: unchanged results are not drawn again. */
const shownBody = new WeakMap<HTMLElement, string>();

/**
 * Before fetching: the widget's last results, drawn at once, or, the first time, grey bars about
 * as tall as its rows will be. Offline, the last results say when they are from, and without
 * them the widget says it is not available. True when the widget shows results.
 */
function drawFirst(el: HTMLElement, title: HTMLElement | null, options: WidgetOptions, rows: number, draw: (body: unknown) => void): boolean {
  if (el.dataset.filled === "true") return true;
  const kept = options.preview ? null : keptWidget(options.path, widgetKey(el));
  if (kept) {
    draw(kept.body);
    shownBody.set(el, widgetKey(el) + JSON.stringify(kept.body));
    el.dataset.kept = String(kept.kept);
    if (options.offline) offlineNotice(el, kept.kept, false);
    return true;
  }
  if (options.offline) {
    el.replaceChildren(...(title ? [title] : []), h("p", { class: "widget-status muted" }, t("widgets.notOffline")));
    return false;
  }
  el.setAttribute("aria-busy", "true");
  el.replaceChildren(
    ...(title ? [title] : []),
    h("ul", { class: `widget-skeleton ${el.dataset.kind === "tags" ? "tags" : ""}`, "aria-hidden": "true" }, ...Array.from({ length: rows }, () => h("li", {}, h("span", {})))),
  );
  return false;
}

/**
 * Under the title: the results are the last ones kept, from `kept` (ms), the server out of reach.
 * In the offline view, whose strip already says it is offline, only when they are from.
 */
function offlineNotice(el: HTMLElement, kept: number, sayOffline = true): void {
  el.querySelector(".widget-offline")?.remove();
  const when = changedWhen(kept);
  const notice = h("p", { class: "widget-status muted widget-offline" }, sayOffline ? t("widgets.offlineResults", { when }) : t("widgets.resultsFrom", { when }));
  const title = el.querySelector(".widget-title");
  if (title) title.after(notice);
  else el.prepend(notice);
  // Ticking needs the server.
  el.querySelectorAll<HTMLInputElement>(".widget-checkbox").forEach((b) => (b.disabled = true));
}

/**
 * Fresh results arrived: drawn unless they are the ones shown (then only the notices go), and
 * kept on this device.
 */
function drawFresh(el: HTMLElement, options: WidgetOptions, body: unknown, draw: () => void): void {
  // With the settings: the preview changes them over the same answer.
  const json = widgetKey(el) + JSON.stringify(body);
  el.removeAttribute("aria-busy");
  if (shownBody.get(el) === json && el.dataset.filled === "true") {
    el.querySelectorAll(".widget-notice, .widget-offline").forEach((n) => n.remove());
    el.querySelectorAll<HTMLInputElement>(".widget-checkbox").forEach((b) => (b.disabled = false));
  } else draw();
  shownBody.set(el, json);
  delete el.dataset.kept;
  if (!options.preview) keepWidget(options.path, widgetKey(el), body);
}

/** Pause before trying again a refresh that failed. */
const RETRY_MS = 3000;

/**
 * A widget's results could not be loaded. The first time, the error takes their place; when it
 * already shows results, they stay, and `retry` runs once more after a pause.
 */
function failed(el: HTMLElement, title: HTMLElement | null, kind: string, err: unknown, retry: (() => void) | null): void {
  el.style.minHeight = "";
  el.removeAttribute("aria-busy");
  if (el.dataset.filled === "true") {
    if (retry) setTimeout(() => el.isConnected && retry(), RETRY_MS);
    // Still the last results kept, and the server out of reach: say when they are from.
    else if (err instanceof NetworkError && el.dataset.kept) offlineNotice(el, Number(el.dataset.kept));
    return;
  }
  el.replaceChildren(...(title ? [title] : []), h("p", { class: "widget-status error" }, title ? errorMessage(err) : t("widgets.error", { kind, error: errorMessage(err) })));
}

/**
 * A widget's title (only when its block sets `title=`): a heading, one level below the heading
 * the widget sits under (h2 with none above it, the level after a note's title; h6 at most), so
 * it fits the note's outline. Its text links to `href`, the widget's search.
 */
function widgetTitle(el: HTMLElement, text: string | null, href: string): HTMLElement | null {
  if (text === null) return null;
  const root = el.closest<HTMLElement>(".markdown") ?? el.parentElement;
  // The preview, away from the note, is told the level of the heading above (`data-above`).
  let above = Number(el.dataset.above) || 1;
  if (!el.dataset.above) for (const heading of root ? own(root, "h1, h2, h3, h4, h5, h6") : []) {
    // Other widgets' titles do not count: only the note's own headings.
    if (heading.closest(".widget")) continue;
    if (!(heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    above = Number(heading.tagName[1]);
  }
  const level = Math.min(6, above + 1) as 2 | 3 | 4 | 5 | 6;
  return h(`h${level}` as const, { class: "widget-title" }, h("a", { href, "data-nav": true }, text));
}

/** Fills every widget placeholder in `root`, each on its own; those of notes embedded in it are theirs (note-embeds.ts). */
export function fillWidgets(root: HTMLElement, options: WidgetOptions): void {
  const widgets = own(root, ".widget");
  if (!options.offline && !options.preview && !options.embedded) retainWidgets(options.path, new Set(widgets.map(widgetKey)));
  for (const el of widgets) {
    const info = el.dataset.info ?? "";
    const text = el.dataset.query ?? "";
    if (el.dataset.kind === "list") {
      drawListWidget(el, options);
      continue;
    }
    if (el.dataset.kind === "tags") {
      const parsed = parseTagsWidget(info, text);
      setColumns(el, "error" in parsed ? null : parsed.widget.columns);
      if ("error" in parsed) showError(el, t("widgets.tagsWidget"), parsed.error, options);
      else void fillTags(el, parsed.widget, options);
      continue;
    }
    if (el.dataset.kind === "map") {
      const parsed = parseMapWidget(info, text);
      setColumns(el, "error" in parsed ? null : parsed.widget.columns);
      if ("error" in parsed) showError(el, t("widgets.mapWidget"), parsed.error, options);
      else void fillMap(el, parsed.widget, options);
      continue;
    }
    const parsed = parseWidget(info, text);
    setColumns(el, "error" in parsed ? null : parsed.widget.columns);
    if ("error" in parsed) showError(el, t("widgets.queryWidget"), parsed.error, options);
    // A task just ticked in it stays a moment, then it is filled (refillLater).
    else if (!ticking.has(el) && !pending.has(el)) void fill(el, parsed.widget, options);
  }
}

/** Its rows' columns on a computer at most (`columns=`), read by styles.css; none for the default layout. */
function setColumns(el: HTMLElement, columns: number | null): void {
  if (columns === null) {
    delete el.dataset.columns;
    el.style.removeProperty("--columns");
  } else {
    el.dataset.columns = String(columns);
    el.style.setProperty("--columns", String(columns));
  }
}

/** A checklist (list-view.ts), drawn from its items on the page: at once, and again after each change. */
export function drawListWidget(el: HTMLElement, options: WidgetOptions): void {
  drawList(el, options);
}

/** A block the widget cannot read: what is wrong, and Fix… to open it in the Widget dialog. */
function showError(el: HTMLElement, kind: string, error: string, options: WidgetOptions): void {
  shownBody.delete(el);
  const line = el.dataset.line ? Number(el.dataset.line) : NaN;
  const fix =
    options.onFix && !options.offline && Number.isInteger(line)
      ? h("button", { type: "button", class: "widget-fix", onclick: () => options.onFix!(line) }, t("widgets.fix"))
      : null;
  el.replaceChildren(h("p", { class: "widget-status error" }, t("widgets.error", { kind, error }), ...(fix ? [" ", fix] : [])));
}

/**
 * A Tags widget: each tag as its pill (a link to its search) with its number of notes, nested
 * tags indented under their parent. The first `limit` top-level tags, then "Show all".
 */
async function fillTags(el: HTMLElement, w: TagsWidget, options: WidgetOptions, retried = false): Promise<void> {
  const key = widgetKey(el);
  // The title opens the search for the notes with these tags (tagsWidgetQuery), as a query
  // widget's opens its search.
  const titleFor = () => widgetTitle(el, w.title, `/search?q=${encodeURIComponent(tagsWidgetQuery(w))}`);
  drawFirst(el, titleFor(), options, w.limit, (kept) => drawTags(el, w, titleFor(), kept as TagsBody));
  if (options.offline || options.keptOnly) return;
  if (el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  let body: TagsBody;
  try {
    body = await api("GET", "/api/tags");
  } catch (err) {
    if (widgetKey(el) !== key) return;
    return failed(el, titleFor(), t("widgets.tagsWidget"), err, retried ? null : () => void fillTags(el, w, options, true));
  }
  if (!el.isConnected || widgetKey(el) !== key) return;
  drawFresh(el, options, body, () => drawTags(el, w, titleFor(), body));
  el.style.minHeight = "";
}

type TagsBody = { tags: { tag: string; notes: number }[]; indexing: boolean };

function drawTags(el: HTMLElement, w: TagsWidget, title: HTMLElement | null, body: TagsBody): void {
  const tree = tagTree(body.tags, w);
  const list = h("ul", { class: "widget-tags", "aria-label": t("widgetDialog.kindTags") });
  const show = (all: boolean) => list.replaceChildren(...(all ? tree : tree.slice(0, w.limit)).map((node) => tagRow(node)));
  show(false);
  const more =
    tree.length > w.limit &&
    expander(t("widgets.showAllTags", { count: countTags(tree) }), show);
  el.replaceChildren(
    ...(title ? [title] : []),
    ...(tree.length
      ? [list]
      : [
          h(
            "p",
            { class: "widget-status muted" },
            w.include.length ? t("widgets.noTagged", { tags: joinList(w.include.map((tag) => "#" + tag), "disjunction") }) : body.tags.length ? t("widgets.noTagsLeft") : t("widgets.noTags"),
          ),
        ]),
    ...(more ? [more] : []),
    ...(body.indexing ? [h("p", { class: "widget-status muted" }, t("widgets.indexingTags"))] : []),
  );
  el.dataset.filled = "true";
}

/** How many tags there are, nested ones too. */
const countTags = (nodes: readonly TagNode[]): number => nodes.reduce((n, node) => n + 1 + countTags(node.children), 0);

/**
 * The button under a widget's list that shows the rest of it (`all`: "Show all 35 tags"), then
 * "Show less", which folds it again: the same for the tags past the limit and a map's places.
 * `open`: shown whole from the start.
 */
function expander(all: string, show: (all: boolean) => void, open = false): HTMLButtonElement {
  const button = h("button", { type: "button", class: "widget-more" });
  const draw = () => {
    show(open);
    button.textContent = open ? t("widgets.showLess") : all;
    button.setAttribute("aria-expanded", String(open));
  };
  draw();
  button.addEventListener("click", () => {
    open = !open;
    draw();
    // Folding a long list may leave the button above the screen.
    if (!open) button.scrollIntoView({ block: "nearest" });
  });
  return button;
}

/**
 * A tag's row, its nested tags in a list under it. A nested tag shows only the part after its
 * parent's name (`/veg` under `#garden`); its title and accessible name keep the whole tag.
 */
function tagRow(node: TagNode, parent?: TagNode): HTMLLIElement {
  const count = t("count.notes", { count: node.notes });
  const label = `#${node.tag}: ${count}`;
  return h(
    "li",
    {},
    h(
      "a",
      { class: "widget-tag", href: tagUrl(node.tag), "data-nav": true, title: label, "aria-label": label },
      h("span", { class: "hashtag" }, parent ? node.tag.slice(parent.tag.length) : `#${node.tag}`),
      h("span", { class: "widget-tag-count" }, String(node.notes)),
    ),
    node.children.length > 0 && h("ul", { class: "widget-tags" }, ...node.children.map((child) => tagRow(child, node))),
  );
}

/** Grey bars while a map's places are asked for the first time. */
const MAP_SKELETON = 6;

async function fillMap(el: HTMLElement, w: MapWidget, options: WidgetOptions, retried = false): Promise<void> {
  const key = widgetKey(el);
  const titleFor = () => widgetTitle(el, w.title, `/search?q=${encodeURIComponent(withThisNote(mapWidgetQuery(w), options.path))}`);
  drawFirst(el, titleFor(), options, MAP_SKELETON, (kept) => drawPlaces(el, w, options, titleFor(), kept as PlacesBody));
  if (options.offline || options.keptOnly) return;
  if (el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  let body: PlacesBody;
  try {
    const query = await withHere(withThisNote(w.query, options.path));
    body = await api<PlacesBody>("GET", `/api/search?places=yes&q=${encodeURIComponent(query)}&limit=${w.limit}`);
  } catch (err) {
    if (widgetKey(el) !== key) return;
    return failed(el, titleFor(), t("widgets.mapWidget"), err, retried ? null : () => void fillMap(el, w, options, true));
  }
  if (!el.isConnected || widgetKey(el) !== key) return;
  // Drawn without its map, for want of a connection: drawn again, even with the same places.
  if (el.dataset.mapless) shownBody.delete(el);
  drawFresh(el, options, body, () => drawPlaces(el, w, options, titleFor(), body));
  el.style.minHeight = "";
}

type PlacesBody = { places: Place[]; morePlaces: boolean; indexing: boolean };

function drawPlaces(el: HTMLElement, w: MapWidget, options: WidgetOptions, title: HTMLElement | null, body: PlacesBody): void {
  delete el.dataset.mapless;
  const { places } = body;
  const status = (...text: (Node | string)[]) => h("p", { class: "widget-status muted" }, ...text);
  const box = h("div", { class: "map-box", "data-height": w.height });
  const rows: PlaceRowOptions = { path: options.path, onPage: !options.embedded && !options.offline && !options.preview, open: w.open };
  const list = h(
    "ul",
    { class: "item-list widget-list", "aria-label": t("widget.places"), "data-count": String(places.length), hidden: true },
    ...placeRows(places, rows),
  );
  // In the dialog's preview, choosing its columns shows the list they are for.
  const listOpen = Boolean(options.preview) && w.columns !== DEFAULT_COLUMNS;
  const more = expander(t("widgets.showAllPlaces", { count: places.length }), (all) => (list.hidden = !all), listOpen);
  el.replaceChildren(
    ...(title ? [title] : []),
    ...(places.length ? [box, list, more] : [status(w.query ? t("widgets.noPlaces") : t("widgets.noPlacesYet", { example: "[location: 45.46421, 9.19003]" }))]),
    ...(body.morePlaces ? [status(t("widgets.morePlaces", { count: places.length }))] : []),
    ...(body.indexing ? [status(t("widgets.indexingNotes"))] : []),
  );
  el.style.minHeight = "";
  el.dataset.filled = "true";
  if (!places.length) return;

  /** The list in place of the map, whole, under why there is none. */
  const listOnly = (...why: (Node | string)[]) => {
    box.replaceWith(status(...why));
    list.hidden = false;
    more.remove();
  };
  const noConnection = () => {
    el.dataset.mapless = "true";
    listOnly(t("widgets.mapOffline"));
  };
  const draw = (source: MapSource | null) => {
    if (!source) {
      // A demo's visitors cannot change its settings.
      if (isDemo()) return listOnly(t("widgets.mapOffDemo"));
      return listOnly(...tNodes("widgets.mapOff", { settings: settingLink("map-widget.enabled") }));
    }
    if (!navigator.onLine) return noConnection();
    import("./map-view").then((m) => box.isConnected && m.drawMap(box, places, source, rows), noConnection);
  };
  if (options.offline) return noConnection();
  const known = knownMapSource();
  if (known !== undefined) draw(known);
  else void mapSource().then((source) => box.isConnected && draw(source));
}

/** The search page for the widget's query, in the same order, its note named in place of `this`. */
function searchUrl(w: QueryWidget, path: string): string {
  return `/search?q=${encodeURIComponent(withThisNote(w.query, path))}${w.sort ? `&sort=${w.sort}` : ""}`;
}

/** `fade`: after a tick, the rows it changes fade (row-fade.ts); any other time they are just drawn. */
async function fill(el: HTMLElement, w: QueryWidget, options: WidgetOptions, retried = false, fade = false): Promise<void> {
  const key = widgetKey(el);
  const titleFor = () => widgetTitle(el, w.title, searchUrl(w, options.path));
  drawFirst(el, titleFor(), options, w.limit, (kept) => drawQuery(el, w, options, titleFor(), kept as SearchResponse));
  if (options.offline || options.keptOnly) return;
  // Keeps its height while loading again, so the page does not jump.
  if (el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  let body: SearchResponse;
  try {
    const sort = w.sort ? `&sort=${w.sort}` : "";
    // One more than shown: room to leave out the note the widget sits in.
    // `in:this`, `links-to:this`: the note the widget is in; `near:here`: this device's position.
    const query = await withHere(withThisNote(w.query, options.path));
    body = await api<SearchResponse>("GET", `/api/search?q=${encodeURIComponent(query)}&limit=${w.limit + 1}${sort}`);
  } catch (err) {
    if (widgetKey(el) !== key) return;
    return failed(el, titleFor(), t("widgets.queryWidget"), err, retried ? null : () => void fill(el, w, options, true, fade));
  }
  // Gone, or changed meanwhile (the dialog's preview): a later answer is coming.
  if (!el.isConnected || widgetKey(el) !== key) return;
  const draw = () => drawQuery(el, w, options, titleFor(), body);
  drawFresh(el, options, body, () => (fade ? fadeRows(el, draw) : draw()));
  el.style.minHeight = "";
}

function drawQuery(el: HTMLElement, w: QueryWidget, options: WidgetOptions, title: HTMLElement | null, body: SearchResponse): void {
  /** Each group: its name, its lists (one, or one per note), how many rows, and whether more were found. */
  const groups: { name: string; lists: HTMLElement[]; count: number; more: boolean }[] = [];
  const list = (name: string, rows: HTMLLIElement[]) => h("ul", { class: "item-list widget-list", "aria-label": name }, ...rows);
  if (w.show === null || w.show === "notes") {
    const notes = rowsShown(body.results, body.more, w.limit, options.path);
    const rows = notes.rows.map((r) => noteItem(r, w.changed ? [changedLabel(r.modified)] : [], w.open === "line" ? (r.line ?? undefined) : undefined));
    groups.push({ name: t("widget.showNotes"), lists: [list(t("widget.showNotes"), rows)], count: rows.length, more: notes.more });
  }
  if (w.show === null || w.show === "tasks") {
    const tasks = rowsShown(body.tasks, body.moreTasks, w.limit, null);
    // With group=note, a heading and a list for each note, in the order its first task was found.
    const byNote = new Map<string, TaskResult[]>();
    for (const t of tasks.rows) byNote.set(t.path, [...(byNote.get(t.path) ?? []), t]);
    const lists =
      w.group === "note"
        ? [...byNote.values()].flatMap((rows) => [
            h("p", { class: "widget-note" }, h("a", { href: noteUrl(rows[0]!.path), "data-nav": true, title: rows[0]!.folder ? `${rows[0]!.folder}/${rows[0]!.name}` : rows[0]!.name }, rows[0]!.name)),
            list(rows[0]!.name, rows.map((t) => taskRow(t, el, w, options))),
          ])
        : [list(t("widget.showTasks"), tasks.rows.map((task) => taskRow(task, el, w, options)))];
    groups.push({ name: t("widget.showTasks"), lists, count: tasks.rows.length, more: tasks.more });
  }
  if (w.show === null || w.show === "files") {
    const files = rowsShown(body.files, body.moreFiles, w.limit, null);
    groups.push({ name: t("widget.showFiles"), lists: [list(t("widget.showFiles"), files.rows.map(fileItem))], count: files.rows.length, more: files.more });
  }

  const shown = groups.filter((g) => g.count > 0);
  const onlySelf = (w.show === null || w.show === "notes") && body.results.some((r) => r.path === options.path);

  const more = groups.some((g) => g.more);
  el.replaceChildren(
    ...(title ? [title] : []),
    ...shown.flatMap((g) => [...(shown.length > 1 ? [h("p", { class: "widget-group" }, g.name)] : []), ...g.lists]),
    // Without a title, the query says what found nothing. When the note the widget sits in was
    // the only match, left out, it says so: "Nothing" would be wrong.
    ...(shown.length === 0
      ? [
          h(
            "p",
            { class: "widget-status muted" },
            ...(title
              ? [onlySelf ? t("widgets.onlySelf") : t("widgets.nothing")]
              : tNodes(onlySelf ? "widgets.onlySelfQuery" : "widgets.nothingQuery", { query: h("code", {}, w.query) })),
          ),
        ]
      : []),
    ...(body.indexing ? [h("p", { class: "widget-status muted" }, t("widgets.indexingNotes"))] : []),
    ...(more ? [h("a", { class: "widget-more", href: searchUrl(w, options.path), "data-nav": true }, t("widgets.moreInSearch"))] : []),
  );
  el.style.minHeight = "";
  el.dataset.filled = "true";
}

/**
 * A task in a widget: a real checkbox (ticks it in its note) beside a link to its note (at the
 * task's line with `open=line`), with its note and due date under it.
 */
function taskRow(task: TaskResult, el: HTMLElement, w: QueryWidget, options: WidgetOptions): HTMLLIElement {
  // Checked once closed (done or cancelled): ticking closes it as done, unticking opens it again.
  const closed = !isOpen(task.state);
  const box = h("input", {
    type: "checkbox",
    class: `widget-checkbox ${task.state}`,
    checked: closed,
    "aria-label": closed ? (task.state === "cancelled" ? t("task.cancelledOpen") : t("task.markNotDone")) : t("task.markDone"),
  });
  if (options.preview) box.disabled = true;
  else
    box.addEventListener("change", () => {
      ticking.add(el);
      void tick(task, box, el, w, options).finally(() => ticking.delete(el));
    });
  return h(
    "li",
    { class: closed ? "widget-task done" : "widget-task" },
    h("label", { class: "widget-box" }, box),
    h(
      "a",
      { href: noteUrl(task.path) + lineAnchor(w.open === "line" ? task.line : undefined), "data-nav": true, class: taskResultClass(task.state) },
      h("span", { class: "item-head" }, h("span", { class: "task-text" }, ...markedText(task.text))),
      taskDetails(task, w.group !== "note"),
    ),
  );
}

/** The task's text as the index has it, without the marks around matching words. */
function plain(text: string): string {
  return text.replace(/[]/g, "");
}

/** How long a task ticked or unticked in a widget stays shown as it now is, before the widget is filled again. */
const KEEP_MS = 5000;

/** The widgets with a tick being saved, or being filled after one. */
const ticking = new WeakSet<HTMLElement>();

/** Whether a widget in `root` shows a task just ticked in it: the note is drawn again after that (refillLater). */
export function widgetTicked(root: HTMLElement): boolean {
  return own(root, ".widget").some((el) => ticking.has(el) || pending.has(el));
}

/** Per widget: the refill waiting after a tick, and the notes changed meanwhile. */
const pending = new WeakMap<HTMLElement, { timer: ReturnType<typeof setTimeout>; paths: Set<string> }>();

/**
 * After a task was saved: the widget is filled again only once no task has been ticked in it for
 * KEEP_MS, so a task that no longer matches (ticked in an `is:open` widget) stays a moment, and a
 * slip of the finger can be undone. The note shown is reloaded after that, when a task was in it:
 * it draws the widget anew, from the results just kept, so its rows have faded by then.
 */
function refillLater(el: HTMLElement, path: string, w: QueryWidget, options: WidgetOptions): void {
  const waiting = pending.get(el);
  if (waiting) clearTimeout(waiting.timer);
  const paths = waiting?.paths ?? new Set<string>();
  paths.add(path);
  const timer = setTimeout(async () => {
    pending.delete(el);
    if (el.isConnected) {
      ticking.add(el);
      await fill(el, w, options, false, true);
      await new Promise((done) => setTimeout(done, FADE_MS));
      ticking.delete(el);
      // Ticked again meanwhile: with that one.
      const next = pending.get(el);
      if (next) return paths.forEach((p) => next.paths.add(p));
    }
    paths.forEach((p) => options.onNoteChanged(p));
  }, KEEP_MS);
  pending.set(el, { timer, paths });
}

/**
 * Ticks (or unticks) a task in its note: reads the note, checks that the line is still that
 * task, changes that one character (tasks.ts) and saves with the version just read, so a change
 * made meanwhile is never overwritten. The row then shows the task as it now is, and the widget
 * shows its results again a few seconds later (refillLater).
 */
async function tick(task: TaskResult, box: HTMLInputElement, el: HTMLElement, w: QueryWidget, options: WidgetOptions): Promise<void> {
  // Rows drawn from the kept results stay when the server's are the same: from here on, it is asked.
  options = { ...options, keptOnly: false };
  const boxes = [...el.querySelectorAll<HTMLInputElement>(".widget-checkbox")];
  boxes.forEach((b) => (b.disabled = true));
  const failed = (text: string) => {
    box.checked = !box.checked;
    boxes.forEach((b) => (b.disabled = false));
    showNotice(el, text);
  };
  const enc = encodeURIComponent(task.path);
  try {
    const note = await api<{ content: string; version: string }>("GET", `/api/note?path=${enc}`);
    parser ??= createParser();
    const now = extractNote(parser, note.content, task.path).tasks.find((t) => t.line === task.line);
    const next = now && now.text === plain(task.text) ? setTask(note.content, task.line, box.checked, localMinute(new Date())) : null;
    if (next === null) {
      await fill(el, w, options);
      showNotice(el, t("widgets.taskChanged", { name: task.name }));
      return;
    }
    await api("PUT", `/api/note?path=${enc}`, { content: next, base: note.version });
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      await fill(el, w, options);
      showNotice(el, t("widgets.taskConflict", { name: task.name }));
    } else if (err instanceof ApiError && err.status === 404) {
      await fill(el, w, options);
      showNotice(el, t("widgets.taskGone", { name: task.name }));
    } else failed(errorMessage(err));
    return;
  }
  // The row redrawn as the task now is (done, or open), keeping the focus on its box.
  const row = box.closest("li");
  if (row?.isConnected) {
    const focused = document.activeElement === box;
    const redrawn = taskRow({ ...task, state: box.checked ? "done" : "open" }, el, w, options);
    fadeRows(el, () => row.replaceWith(redrawn));
    if (focused) redrawn.querySelector<HTMLInputElement>(".widget-checkbox")?.focus();
  }
  el.querySelectorAll<HTMLInputElement>(".widget-checkbox").forEach((b) => (b.disabled = false));
  refillLater(el, task.path, w, options);
}

/** A message at the top of the widget (under its title, if any), until it is filled again. */
function showNotice(el: HTMLElement, text: string): void {
  el.querySelector(".widget-notice")?.remove();
  const notice = h("p", { class: "widget-status widget-notice", role: "status" }, text);
  const title = el.querySelector(".widget-title");
  if (title) title.after(notice);
  else el.prepend(notice);
}

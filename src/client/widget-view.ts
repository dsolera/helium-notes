/**
 * Widgets in view mode (Requirements: 27–28): each placeholder the renderer leaves for a
 * ```query or ```tags block (markdown.ts) is filled once the note is on the page.
 *
 * - Query: the results of its query, from the same search API and in the same rows as the
 *   search page, compact: no snippets. The note it sits in is left out of its notes (Home is not
 *   listed in its own "Recently changed"); that note's tasks are not. Open tasks can be ticked from the widget; the task's
 *   note is saved with the same version check as any save.
 * - Tags: every tag with its number of notes, nested tags under their parents.
 *
 * A widget is filled again when its note is shown again, a few seconds after a task is ticked (the
 * task stays meanwhile, so it can be unticked), and when the app returns to the foreground. Once it has shown results, a refresh that fails keeps them, and tries
 * once more a little later: on Android, coming back to the foreground often happens before the
 * network is back, and the reader should not see an error for a moment.
 */
import { withHere } from "./near-here";
import { changedLabel } from "./changed-when";
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { noteUrl, tagUrl } from "../shared/links";
import { createParser, extractNote } from "../shared/markdown-parse";
import { parseTagsWidget, parseWidget, rowsShown, tagsWidgetQuery, tagTree, type QueryWidget, type TagNode, type TagsWidget } from "../shared/widgets";
import { fileItem, lineAnchor, markedText, noteItem, taskDetails, taskResultClass, type SearchResponse, type TaskResult } from "./search-view";
import { isOpen } from "../shared/task-state";
import { setTask } from "./tasks";
import { localDate } from "../shared/values";

let parser: ReturnType<typeof createParser> | null = null;

export interface WidgetOptions {
  /** The note the widgets sit in: its query widgets leave it out of their notes. */
  path: string;
  /** Called after a task was ticked in a note: the note shown may be that one. */
  onNoteChanged: (path: string) => void;
}

/** Pause before trying again a refresh that failed. */
const RETRY_MS = 3000;

/**
 * A widget's results could not be loaded. The first time, the error takes their place; when it
 * already shows results, they stay, and `retry` runs once more after a pause.
 */
function failed(el: HTMLElement, title: HTMLElement | null, kind: string, err: unknown, retry: (() => void) | null): void {
  el.style.minHeight = "";
  if (el.dataset.filled === "true") {
    if (retry) setTimeout(() => el.isConnected && retry(), RETRY_MS);
    return;
  }
  el.replaceChildren(...(title ? [title] : []), h("p", { class: "widget-status error" }, `${title ? "" : kind + ": "}${errorMessage(err)}`));
}

/**
 * A widget's title (only when its block sets `title=`): a heading, one level below the heading
 * the widget sits under (h2 with none above it, the level after a note's title; h6 at most), so
 * it fits the note's outline. Its text links to `href`, the widget's search.
 */
function widgetTitle(el: HTMLElement, text: string | null, href: string): HTMLElement | null {
  if (text === null) return null;
  const root = el.closest(".markdown") ?? el.parentElement;
  let above = 1;
  for (const heading of root?.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? []) {
    // Other widgets' titles do not count: only the note's own headings.
    if (heading.closest(".widget")) continue;
    if (!(heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    above = Number(heading.tagName[1]);
  }
  const level = Math.min(6, above + 1) as 2 | 3 | 4 | 5 | 6;
  return h(`h${level}` as const, { class: "widget-title" }, h("a", { href, "data-nav": true }, text));
}

/** Fills every widget placeholder in `root`, each on its own. */
export function fillWidgets(root: HTMLElement, options: WidgetOptions): void {
  for (const el of root.querySelectorAll<HTMLElement>(".widget")) {
    const info = el.dataset.info ?? "";
    const text = el.dataset.query ?? "";
    if (el.dataset.kind === "tags") {
      const parsed = parseTagsWidget(info, text);
      if ("error" in parsed) showError(el, "Tags widget", parsed.error);
      else void fillTags(el, parsed.widget);
      continue;
    }
    const parsed = parseWidget(info, text);
    if ("error" in parsed) showError(el, "Query widget", parsed.error);
    else void fill(el, parsed.widget, options);
  }
}

function showError(el: HTMLElement, kind: string, error: string): void {
  el.replaceChildren(h("p", { class: "widget-status error" }, `${kind}: ${error}`));
}

/**
 * A Tags widget: each tag as its pill (a link to its search) with its number of notes, nested
 * tags indented under their parent. The first `limit` top-level tags, then "Show all".
 */
async function fillTags(el: HTMLElement, w: TagsWidget, retried = false): Promise<void> {
  if (el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  // The title opens the search for the notes with these tags (tagsWidgetQuery), as a query
  // widget's opens its search.
  const title = widgetTitle(el, w.title, `/search?q=${encodeURIComponent(tagsWidgetQuery(w))}`);
  let body: { tags: { tag: string; notes: number }[]; indexing: boolean };
  try {
    body = await api("GET", "/api/tags");
  } catch (err) {
    return failed(el, title, "Tags widget", err, retried ? null : () => void fillTags(el, w, true));
  }
  if (!el.isConnected) return;
  const tree = tagTree(body.tags, w);
  const list = h("ul", { class: "widget-tags", "aria-label": "Tags" });
  const show = (all: boolean) => list.replaceChildren(...(all ? tree : tree.slice(0, w.limit)).map(tagRow));
  show(false);
  const more =
    tree.length > w.limit &&
    h(
      "button",
      {
        type: "button",
        class: "widget-more",
        onclick: (e: Event) => {
          show(true);
          (e.currentTarget as HTMLElement).remove();
        },
      },
      `Show all ${tree.length}`,
    );
  el.replaceChildren(
    ...(title ? [title] : []),
    ...(tree.length ? [list] : [h("p", { class: "widget-status muted" }, w.include.length ? `No notes tagged ${w.include.map((t) => "#" + t).join(" or ")}.` : body.tags.length ? "No tags left." : "No tags yet.")]),
    ...(more ? [more] : []),
    ...(body.indexing ? [h("p", { class: "widget-status muted" }, "The index is still being built: some tags may be missing.")] : []),
  );
  el.style.minHeight = "";
  el.dataset.filled = "true";
}

function tagRow(node: TagNode): HTMLLIElement {
  const count = `${node.notes} ${node.notes === 1 ? "note" : "notes"}`;
  return h(
    "li",
    {},
    h(
      "a",
      { class: "widget-tag", href: tagUrl(node.tag), "data-nav": true, title: `#${node.tag}: ${count}` },
      h("span", { class: "hashtag" }, `#${node.tag}`),
      h("span", { class: "widget-tag-count" }, String(node.notes)),
    ),
    node.children.length > 0 && h("ul", { class: "widget-tags" }, ...node.children.map(tagRow)),
  );
}

/** The search page for the widget's query, in the same order. */
function searchUrl(w: QueryWidget): string {
  return `/search?q=${encodeURIComponent(w.query)}${w.sort ? `&sort=${w.sort}` : ""}`;
}

async function fill(el: HTMLElement, w: QueryWidget, options: WidgetOptions, retried = false): Promise<void> {
  // Keeps its height while loading again, so the page does not jump.
  if (el.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`;
  const title = widgetTitle(el, w.title, searchUrl(w));
  let body: SearchResponse;
  try {
    const sort = w.sort ? `&sort=${w.sort}` : "";
    // One more than shown: room to leave out the note the widget sits in.
    const query = await withHere(w.query);
    body = await api<SearchResponse>("GET", `/api/search?q=${encodeURIComponent(query)}&limit=${w.limit + 1}${sort}`);
  } catch (err) {
    return failed(el, title, "Query widget", err, retried ? null : () => void fill(el, w, options, true));
  }
  if (!el.isConnected) return;

  const groups: [string, HTMLLIElement[], boolean][] = [];
  if (w.show === null || w.show === "notes") {
    const notes = rowsShown(body.results, body.more, w.limit, options.path);
    const rows = notes.rows.map((r) => noteItem(r, w.sort === "modified" ? [changedLabel(r.modified)] : [], w.open === "line" ? (r.line ?? undefined) : undefined));
    groups.push(["Notes", rows, notes.more]);
  }
  if (w.show === null || w.show === "tasks") {
    const tasks = rowsShown(body.tasks, body.moreTasks, w.limit, null);
    groups.push(["Tasks", tasks.rows.map((t) => taskRow(t, el, w, options)), tasks.more]);
  }
  if (w.show === null || w.show === "files") {
    const files = rowsShown(body.files, body.moreFiles, w.limit, null);
    groups.push(["Files", files.rows.map(fileItem), files.more]);
  }

  const shown = groups.filter(([, rows]) => rows.length > 0);
  const more = groups.some(([, , m]) => m);
  el.replaceChildren(
    ...(title ? [title] : []),
    ...shown.flatMap(([name, rows]) => [
      ...(shown.length > 1 ? [h("p", { class: "widget-group" }, name)] : []),
      h("ul", { class: "item-list widget-list", "aria-label": name }, ...rows),
    ]),
    // Without a title, the query says what found nothing.
    ...(shown.length === 0 ? [h("p", { class: "widget-status muted" }, ...(title ? ["Nothing matches."] : ["Nothing matches ", h("code", {}, w.query), "."]))] : []),
    ...(body.indexing ? [h("p", { class: "widget-status muted" }, "The index is still being built: some notes may be missing.")] : []),
    ...(more ? [h("a", { class: "widget-more", href: searchUrl(w), "data-nav": true }, "More in search")] : []),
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
    "aria-label": closed ? (task.state === "cancelled" ? "Cancelled, mark as open" : "Mark as not done") : "Mark as done",
  });
  box.addEventListener("change", () => void tick(task, box, el, w, options));
  return h(
    "li",
    { class: closed ? "widget-task done" : "widget-task" },
    h("label", { class: "widget-box" }, box),
    h(
      "a",
      { href: noteUrl(task.path) + lineAnchor(w.open === "line" ? task.line : undefined), "data-nav": true, class: taskResultClass(task.state) },
      h("span", { class: "item-head" }, h("span", { class: "task-text" }, ...markedText(task.text))),
      taskDetails(task),
    ),
  );
}

/** The task's text as the index has it, without the marks around matching words. */
function plain(text: string): string {
  return text.replace(/[]/g, "");
}

/** How long a task ticked or unticked in a widget stays shown as it now is, before the widget is filled again. */
const KEEP_MS = 5000;

/** Per widget: the refill waiting after a tick, and the notes changed meanwhile. */
const pending = new WeakMap<HTMLElement, { timer: ReturnType<typeof setTimeout>; paths: Set<string> }>();

/**
 * After a task was saved: the widget is filled again only once no task has been ticked in it for
 * KEEP_MS, so a task that no longer matches (ticked in an `is:open` widget) stays a moment, and a
 * slip of the finger can be undone. The note shown is reloaded then too, when a task was in it:
 * doing it at once would draw the widget again.
 */
function refillLater(el: HTMLElement, path: string, w: QueryWidget, options: WidgetOptions): void {
  const waiting = pending.get(el);
  if (waiting) clearTimeout(waiting.timer);
  const paths = waiting?.paths ?? new Set<string>();
  paths.add(path);
  const timer = setTimeout(() => {
    pending.delete(el);
    paths.forEach((p) => options.onNoteChanged(p));
    if (el.isConnected) void fill(el, w, options);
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
    const next = now && now.text === plain(task.text) ? setTask(note.content, task.line, box.checked, localDate(new Date())) : null;
    if (next === null) {
      await fill(el, w, options);
      showNotice(el, `${task.name} changed: here are the latest results. Tick the task again if needed.`);
      return;
    }
    await api("PUT", `/api/note?path=${enc}`, { content: next, base: note.version });
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      await fill(el, w, options);
      showNotice(el, `${task.name} was changed somewhere else: here are the latest results. Tick the task again if needed.`);
    } else if (err instanceof ApiError && err.status === 404) {
      await fill(el, w, options);
      showNotice(el, `${task.name} no longer exists.`);
    } else failed(errorMessage(err));
    return;
  }
  // The row redrawn as the task now is (done, or open), keeping the focus on its box.
  const row = box.closest("li");
  if (row?.isConnected) {
    const focused = document.activeElement === box;
    const redrawn = taskRow({ ...task, state: box.checked ? "done" : "open" }, el, w, options);
    row.replaceWith(redrawn);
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

import { t } from "../shared/i18n";
import { showHelpDialog } from "./help";
import { withHere } from "./near-here";
import { api, errorMessage, MessageError, NetworkError } from "./api";
import { keptIndex, keptNotes } from "./offline-notes";
import { keptNotesList } from "./offline-note-view";
import { drafts } from "./drafts";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { readCookie, writeCookie } from "./device-cookie";
import { CHEVRON_ICON, icon, SEARCH_ICON } from "./header";
import { fileUrl, noteUrl, attachmentUrl, noteFolder, noteName } from "../shared/links";
import { hasThisNote, parseSort, withThisNote } from "../shared/query";
import { suggestQuery } from "./query-suggest";
import { parseRepeat } from "../shared/repeat";
import { isOpen, type TaskState } from "../shared/task-state";
import { dueState, type DueState } from "../shared/values";
import type { View, ViewContext } from "./views";

/** Marks around matching words in a snippet from the server (search-index.ts). */
const MARK_START = "";
const MARK_END = "";

/** Results of each kind shown at first, and added by each "Show more". */
const PAGE = 30;
/** The server's limit (search.ts). */
const MAX_SHOWN = 1000;

/** Wait after typing before searching, so a fast typist sends one request, not one per letter. */
const TYPING_PAUSE_MS = 150;

export interface SearchResult {
  path: string;
  name: string;
  folder: string;
  snippet: string;
  /** The line of the first match, to open the note there; null for the top. */
  line: number | null;
  /** When the file last changed, in milliseconds since 1970. */
  modified: number;
}

/** An attachment found by its name (search-index.ts). */
export interface FileResult {
  path: string;
  name: string;
  folder: string;
  /** The name, matching words between MARK_START and MARK_END. */
  marked: string;
  usedIn: { path: string; name: string }[];
}

/** A task found by `is:task`, `is:open`, `is:done` and the like (search-index.ts). */
export interface TaskResult {
  path: string;
  name: string;
  folder: string;
  line: number;
  /** Matching words between MARK_START and MARK_END. */
  text: string;
  state: TaskState;
  due: string | null;
  /** Its `[repeat: …]` as written (missing from an older server). */
  repeat?: string | null;
}

export interface SearchResponse {
  /** With an empty query only. */
  examples?: SearchExamples;
  results: SearchResult[];
  more: boolean;
  files: FileResult[];
  moreFiles: boolean;
  tasks: TaskResult[];
  moreTasks: boolean;
  indexing: boolean;
}

/**
 * Text with the parts between MARK_START and MARK_END in `<mark>`. Built as DOM nodes, never
 * as HTML: the snippet is note text.
 */
export function markedText(text: string): Node[] {
  const nodes: Node[] = [];
  for (const [i, part] of text.split(MARK_START).entries()) {
    const end = i === 0 ? -1 : part.indexOf(MARK_END);
    if (end < 0) {
      if (part) nodes.push(document.createTextNode(part.replaceAll(MARK_END, "")));
      continue;
    }
    nodes.push(h("mark", {}, part.slice(0, end)));
    const rest = part.slice(end + 1).replaceAll(MARK_END, "");
    if (rest) nodes.push(document.createTextNode(rest));
  }
  return nodes;
}

/** `#L23`: opens a note at that line (from 0 in the index, from 1 in the address, as on GitHub). */
export function lineAnchor(line?: number): string {
  return line === undefined ? "" : `#L${line + 1}`;
}

/**
 * One note in a list of search results or backlinks: its name, its folder and a line of text,
 * all inside one link, a full-width touch target. With `line`, the note opens at that line.
 */
export function noteItem(note: { path: string; name: string; folder: string }, text: Node[], line?: number): HTMLLIElement {
  return h(
    "li",
    {},
    h(
      "a",
      { href: noteUrl(note.path) + lineAnchor(line), "data-nav": true },
      h("span", { class: "item-head" }, h("span", { class: "item-name" }, note.name), note.folder && h("span", { class: "item-folder" }, note.folder)),
      text.length > 0 && h("span", { class: "item-text" }, ...text),
    ),
  );
}

/**
 * An attachment in the search results and query widgets: its name, folder, and the notes that
 * use it. Opens it in the attachment manager (preview, the notes using it, rename, move, delete),
 * which links to the file itself.
 */
export function fileItem(file: FileResult): HTMLLIElement {
  const used = file.usedIn.map((n) => n.name).join(", ");
  return h(
    "li",
    {},
    h(
      "a",
      { href: attachmentUrl(file.path), "data-nav": true, title: file.path },
      h(
        "span",
        { class: "item-head" },
        h("span", { class: "item-name" }, ...markedText(file.marked)),
        file.folder && h("span", { class: "item-folder" }, file.folder),
      ),
      h("span", { class: "item-text" }, used ? t("attachments.usedIn", { notes: used }) : t("search.notUsed")),
    ),
  );
}

/** How a task's state is read out. */
export const STATE_LABELS: Record<TaskState, () => string> = {
  open: () => t("task.open"),
  doing: () => t("task.doing"),
  done: () => t("task.done"),
  cancelled: () => t("task.cancelled"),
};

/** A task in a list: struck through once done or cancelled (styles.css); its box tells which. */
export function taskResultClass(state: TaskState): string {
  return isOpen(state) ? "task-result" : "task-result done";
}

/**
 * A task in the search results: its checkbox state (shown, not a control: a tap opens the note),
 * its text, its note and its due date, in the danger colour once past (this device's date).
 */
function taskItem(task: TaskResult): HTMLLIElement {
  return h(
    "li",
    {},
    h(
      "a",
      { href: noteUrl(task.path) + lineAnchor(task.line), "data-nav": true, class: taskResultClass(task.state) },
      h(
        "span",
        { class: "item-head" },
        h("span", { class: `task-box ${task.state}`, role: "img", "aria-label": STATE_LABELS[task.state]() }),
        h("span", { class: "task-text" }, ...markedText(task.text)),
      ),
      taskDetails(task),
    ),
  );
}

/** Searches taken from the notes (`examples` of an empty `/api/search`), null where there are none yet. */
export interface SearchExamples {
  word: string | null;
  phrase: string | null;
  tag: string | null;
  /** Missing from an older server's answer. */
  otherTag?: string | null;
  attribute: string | null;
}

/**
 * Searches offered while the box is empty, one of each kind of term, with what they find; a tap
 * runs them, and the Help dialog has the rest. A word, a phrase, a tag and an attribute come
 * from the notes themselves, so they find something; until the notes have one, a made-up
 * example stands in (both tags of an `OR` made up, unless the notes have two). The ones about
 * tasks work in any notes.
 */
export function searchExamples(found: SearchExamples | null): [query: string, meaning: string][] {
  const attribute = found?.attribute ?? "status:active";
  const [tag, other] = found?.tag && found.otherTag ? [found.tag, found.otherTag] : ["#garden", "#work"];
  return [
    [found?.word ?? "garden", t("search.tryWord")],
    [found?.phrase ?? '"raised beds"', t("help.search2")],
    [found?.tag ?? "#garden", t("search.tryTag")],
    [attribute, t("search.tryAttribute")],
    ["is:open due<today", t("search.tryOverdue")],
    ["is:done done>=today-7", t("search.tryDoneWeek")],
    [`${tag} OR ${other}`, t("search.tryEither")],
    [`(${tag} ${attribute}) OR ${other}`, t("search.tryParentheses")],
    ["is:open due<=today+7 OR is:doing", t("search.tryWeek")],
  ];
}

/** The cookie keeping the searches to try folded on this device (device-cookie.ts). */
const EXAMPLES_COOKIE = "helium-search-examples";

/** The last examples the server gave, so the page shows them at once when opened again. */
let lastExamples: SearchExamples | null = null;

/** What follows a due date, by how soon it is. */
const DUE_LABEL: Record<DueState, string> = { overdue: " (overdue)", today: " (today)", tomorrow: " (tomorrow)", soon: "" };

/**
 * Under a task: its note, its folder and its due date, coloured by how soon it is (this
 * device's date; styles.css), as `[due: …]` is in a note. Not for a task done. Then, for an open
 * task that repeats (a due date and a `repeat` Helium Notes reads: shared/repeat.ts), how it repeats,
 * as written: ticking it adds the next one.
 */
export function taskDetails(task: TaskResult, withNote = true): HTMLElement {
  const due = !isOpen(task.state) || task.due === null ? null : dueState(task.due, new Date());
  const repeats = isOpen(task.state) && task.due && task.repeat && parseRepeat(task.repeat) ? task.repeat : null;
  return h(
    "span",
    { class: "item-text" },
    withNote && task.name,
    withNote && task.folder && ` · ${task.folder}`,
    withNote && task.due && " · ",
    task.due && h("span", { class: due ? `task-due due-${due}` : "task-due" }, `due ${task.due}${due ? DUE_LABEL[due] : ""}`),
    repeats && " · ",
    repeats && h("span", { class: "task-repeat" }, repeats),
  );
}

/**
 * Offline search (Requirements: 34): the notes among `paths` whose name (without its folder)
 * contains `q`, ignoring case and the spaces around it; all of them when `q` is empty. By name,
 * then folder.
 */
export function namesContaining(paths: readonly string[], q: string): string[] {
  const text = q.trim().toLowerCase();
  return paths
    .filter((p) => noteName(p).toLowerCase().includes(text))
    .sort((a, b) => noteName(a).localeCompare(noteName(b)) || noteFolder(a).localeCompare(noteFolder(b)));
}

/**
 * Search (Requirements: 22–23): a box at the top, results as you type. The query is kept in the
 * address (`/search?q=…`), so going back from a note shows the same results.
 */
export function searchView(ctx: ViewContext): View {
  const params = new URLSearchParams(location.search);
  const initial = params.get("q") ?? "";
  /** The order of notes, from a widget's link (`&sort=name`); kept while searching. No control for it. */
  const sort = parseSort(params.get("sort"));
  const sortParam = sort ? `&sort=${sort}` : "";
  /** How many of each kind to show: grows with "Show more", kept in the address (`&n=60`). */
  let shown = Math.min(Math.max(Number.parseInt(params.get("n") ?? "", 10) || PAGE, PAGE), MAX_SHOWN);
  const showMore = h(
    "button",
    {
      type: "button",
      class: "search-more",
      hidden: true,
      onclick: () => {
        shown = Math.min(shown + PAGE, MAX_SHOWN);
        void run(input.value);
      },
    },
    t("search.showMore"),
  );
  const input = h("input", {
    type: "search",
    class: "search-input",
    value: initial,
    placeholder: t("search.placeholder"),
    "aria-label": t("search.placeholder"),
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const status = h("p", { class: "muted search-status", role: "status" });
  suggestQuery(input);
  // Shown while the box is empty: a few searches to try, each one a tap away, and the full
  // syntax in the Help dialog (help.ts), opened at its Search section, over this page. They fold
  // under "Try", open at first, as last chosen on this device (a cookie).
  const tryExample = (q: string) => {
    if (timer) clearTimeout(timer);
    input.value = q;
    shown = PAGE;
    void run(q);
  };
  const examples = h("ul", { class: "search-examples", "aria-labelledby": "search-help-title" });
  const showExamples = (found: SearchExamples | null) =>
    examples.replaceChildren(
      ...searchExamples(found).map(([q, meaning]) =>
        h("li", {}, h("button", { type: "button", onclick: () => tryExample(q) }, h("code", {}, q), h("span", { class: "muted" }, meaning))),
      ),
    );
  const help = h(
    "details",
    { class: "search-help", open: readCookie(EXAMPLES_COOKIE) !== "folded" },
    h("summary", { class: "fold-row" }, h("h2", { class: "search-help-title", id: "search-help-title" }, t("widgetDialog.try")), foldChevron()),
    examples,
    h(
      "button",
      { type: "button", class: "search-help-link", onclick: () => showHelpDialog("search") },
      h("span", {}, t("search.allTerms")),
      icon(CHEVRON_ICON),
    ),
  );
  help.addEventListener("toggle", () => writeCookie(EXAMPLES_COOKIE, help.open ? null : "folded"));
  const list = h("ul", { class: "item-list search-results" });
  /** Offline: the notes this device can show instead of results (showKept). */
  const keptList = h("div", { class: "search-kept", hidden: true });
  const taskList = h("ul", { class: "item-list search-tasks", "aria-label": t("widget.showTasks") });
  const fileList = h("ul", { class: "item-list search-files" });
  const filesTitle = h("h2", { class: "search-group", id: "search-files", hidden: true }, t("widget.showFiles"));
  fileList.setAttribute("aria-labelledby", "search-files");
  const content = h(
    "section",
    { class: "search" },
    // The magnifier inside the box, on the left: always there, even with text in it. Taps go
    // through it to the box (styles.css).
    h("form", { role: "search", class: "search-form", onsubmit: (e: Event) => (e.preventDefault(), submit()) }, icon(SEARCH_ICON), input),
    status,
    keptList,
    help,
    list,
    taskList,
    filesTitle,
    fileList,
    showMore,
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Answers can arrive out of order: only the latest request's is shown. */
  let latest = 0;
  let results: SearchResult[] = [];
  let tasks: TaskResult[] = [];

  /** The server could not be reached at the last search: the notes on the device are filtered at once. */
  let offline = false;

  /**
   * Offline (Requirements: 34): searching needs the server's index, so the notes this device can
   * show are listed instead, those whose name contains what was typed (all of them for nothing
   * typed), by name: those created offline and not sent yet first, then those kept. Each opens as
   * offline (note-view.ts).
   */
  async function showKept(id: number, q: string): Promise<void> {
    const [kept, index] = await Promise.all([keptNotes(), keptIndex()]);
    if (id !== latest) return;
    offline = true;
    const keptPaths = kept.map((n) => n.path);
    const known = new Set([...index.notes, ...keptPaths]);
    const created = namesContaining(
      drafts.paths().filter((p) => drafts.get(p)?.base === null && !known.has(p)),
      q,
    );
    const found = namesContaining(keptPaths, q);
    results = [];
    tasks = [];
    list.replaceChildren();
    taskList.replaceChildren();
    fileList.replaceChildren();
    filesTitle.hidden = true;
    help.hidden = true;
    showMore.hidden = found.length <= shown || shown >= MAX_SHOWN;
    status.classList.remove("error");
    const text = q.trim();
    status.textContent =
      keptPaths.length === 0 && created.length === 0 && !text
        ? t("search.offlineNone")
        : found.length === 0 && created.length === 0
          ? t("search.offlineNoMatch", { text })
          : text
            ? t("search.offlineMatching", { text })
            : t("search.offlineKept");
    keptList.replaceChildren(
      ...(created.length
        ? [h("ul", { class: "item-list" }, ...created.map((p) => noteItem({ path: p, name: noteName(p), folder: noteFolder(p) }, [document.createTextNode(t("search.createdOffline"))])))]
        : []),
      ...(found.length ? [keptNotesList(found.slice(0, shown))] : []),
    );
    keptList.hidden = false;
  }

  /** Online again: the notes on the device make way for the results. */
  function online(): void {
    offline = false;
    keptList.hidden = true;
  }

  async function run(q: string): Promise<void> {
    const id = ++latest;
    // Offline at the last search: the device's notes at once, while the server is asked again.
    if (offline) void showKept(id, q);
    const more = shown > PAGE ? `&n=${shown}` : "";
    history.replaceState(null, "", q.trim() ? `/search?q=${encodeURIComponent(q)}${sortParam}${more}` : "/search");
    if (!q.trim()) {
      results = [];
      tasks = [];
      list.replaceChildren();
      taskList.replaceChildren();
      fileList.replaceChildren();
      filesTitle.hidden = true;
      showMore.hidden = true;
      if (!offline) {
        status.textContent = "";
        help.hidden = false;
      }
      // The examples of the last visit at once (none the first time), then today's.
      if (lastExamples) showExamples(lastExamples);
      try {
        const body = await api<SearchResponse>("GET", "/api/search?q=");
        if (id !== latest) return;
        lastExamples = body.examples ?? null;
      } catch (err) {
        if (err instanceof NetworkError) return showKept(id, q);
      }
      if (id !== latest) return;
      if (offline) {
        online();
        status.textContent = "";
        help.hidden = false;
      }
      showExamples(lastExamples);
      return;
    }
    help.hidden = true;
    try {
      // `near:here`: this device's position in its place (asked once in a while, near-here.ts).
      if (hasThisNote(q)) {
        throw new MessageError(t("search.thisOutside", { example: withThisNote(q, "Garden plan") }));
      }
      const sent = await withHere(q);
      if (id !== latest) return;
      const body = await api<SearchResponse>("GET", `/api/search?q=${encodeURIComponent(sent)}&limit=${shown}${sortParam}`);
      if (id !== latest) return;
      online();
      results = body.results;
      tasks = body.tasks;
      list.replaceChildren(...results.map((r) => noteItem(r, markedText(r.snippet), r.line ?? undefined)));
      taskList.replaceChildren(...tasks.map(taskItem));
      fileList.replaceChildren(...body.files.map(fileItem));
      filesTitle.hidden = body.files.length === 0;
      // More of any kind than shown, and the server's limit not reached yet.
      showMore.hidden = !(body.more || body.moreFiles || body.moreTasks) || shown >= MAX_SHOWN;
      status.textContent = [
        results.length || body.files.length || tasks.length ? "" : t("widgets.nothing"),
        body.indexing ? t("widgets.indexingNotes") : "",
      ]
        .filter(Boolean)
        .join(" ");
      status.classList.remove("error");
    } catch (err) {
      if (id !== latest) return;
      if (err instanceof NetworkError) return showKept(id, q);
      online();
      showMore.hidden = true;
      status.textContent = errorMessage(err);
      status.classList.add("error");
    }
  }

  input.addEventListener("input", () => {
    if (timer) clearTimeout(timer);
    // A new search starts again with the first results.
    shown = PAGE;
    timer = setTimeout(() => void run(input.value), TYPING_PAUSE_MS);
  });

  /**
   * Enter: on a phone, closes the keyboard so the results can be seen; with a mouse and
   * keyboard, opens the first note (or the first task's note; offline, the first note listed).
   */
  function submit(): void {
    if (timer) clearTimeout(timer);
    if (matchMedia("(pointer: coarse)").matches) {
      input.blur();
      void run(input.value);
    } else if (results[0]) ctx.navigate(noteUrl(results[0].path) + lineAnchor(results[0].line ?? undefined));
    else if (tasks[0]) ctx.navigate(noteUrl(tasks[0].path) + lineAnchor(tasks[0].line));
    else if (offline && !keptList.hidden && keptList.querySelector("a")) ctx.navigate(keptList.querySelector("a")!.getAttribute("href")!);
    else void run(input.value);
  }

  // Arrow down from the box moves to the results; arrow keys move between them.
  content.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = [...content.querySelectorAll<HTMLAnchorElement>(".item-list a")];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = event.key === "ArrowDown" ? at + 1 : at - 1;
    if (next >= 0 && next < links.length) links[next]!.focus();
    else if (next < 0) input.focus();
    else return;
    event.preventDefault();
  });

  void run(initial);
  // Opened to type a search: focus the box once the view is on the page (on phones this opens
  // the keyboard). Opened with a query (a tag's link, or Back from a result): show the results
  // without covering them with the keyboard.
  if (!initial) requestAnimationFrame(() => input.focus());

  return {
    title: t("nav.search"),
    content,
    dispose: () => {
      if (timer) clearTimeout(timer);
      latest++;
    },
  };
}

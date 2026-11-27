import { api, errorMessage } from "./api";
import { h } from "./dom";
import { fileUrl, noteUrl, attachmentUrl } from "../shared/links";
import { parseSort } from "../shared/query";
import { localDate } from "../shared/values";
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

/** A task found by `is:task`, `is:open` or `is:done` (search-index.ts). */
export interface TaskResult {
  path: string;
  name: string;
  folder: string;
  line: number;
  /** Matching words between MARK_START and MARK_END. */
  text: string;
  checked: boolean;
  due: string | null;
}

export interface SearchResponse {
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
      h("span", { class: "item-text" }, used ? `Used in ${used}` : "Not used in any note"),
    ),
  );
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
      { href: noteUrl(task.path) + lineAnchor(task.line), "data-nav": true, class: task.checked ? "task-result done" : "task-result" },
      h(
        "span",
        { class: "item-head" },
        h("span", { class: task.checked ? "task-box checked" : "task-box", role: "img", "aria-label": task.checked ? "Done" : "Open" }),
        h("span", { class: "task-text" }, ...markedText(task.text)),
      ),
      taskDetails(task),
    ),
  );
}

/** Under a task: its note, its folder and its due date, in the danger colour once past (this device's date). */
export function taskDetails(task: TaskResult): HTMLElement {
  const overdue = !task.checked && task.due !== null && task.due.slice(0, 10) < localDate(new Date());
  return h(
    "span",
    { class: "item-text" },
    task.name,
    task.folder && ` · ${task.folder}`,
    task.due && " · ",
    task.due && h("span", { class: overdue ? "task-due overdue" : "task-due" }, `due ${task.due}${overdue ? " (overdue)" : ""}`),
  );
}

/** The query syntax (Requirements: 23), shown while the box is empty: every kind of term, by example. */
const HELP: [string, [string, string][]][] = [
  [
    "Notes and files",
    [
      ["garden", "notes with words starting with it, files by name"],
      ['"raised beds"', "these words in this order"],
      ["#garden", "tag, also #garden/veg"],
      ["-compost", "leave out (also -#tag, -is:done…); alone, all the rest"],
    ],
  ],
  [
    "Attributes",
    [
      ["status:active", "[status: active] in the note"],
      ['with:"Anna B"', "a value with spaces"],
      ["servings>2", "compare: < <= > >="],
      ["due<today", "dates: today, tomorrow, yesterday, today+7"],
      ["has:due", "any value"],
    ],
  ],
  [
    "Notes",
    [
      ["is:note", "every note, by name"],
      ["-is:note", "every file, by name"],
      ["is:broken", "links or images whose target is gone"],
      ["is:unresolved", "[[links]] to notes not written yet"],
    ],
  ],
  [
    "Tasks",
    [
      ["is:open", "open tasks, by due date (also -is:done)"],
      ["is:done", "completed tasks"],
      ["is:task", "all tasks"],
      ["is:open due<today+7", "due within a week"],
      ["is:open #garden status:active", "everything combines"],
    ],
  ],
];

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
    "Show more",
  );
  const input = h("input", {
    type: "search",
    class: "search-input",
    value: initial,
    placeholder: "Search notes",
    "aria-label": "Search notes",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const status = h("p", { class: "muted search-status", role: "status" });
  // Shown while the box is empty. Tapping an example searches for it.
  const help = h(
    "div",
    { class: "search-help" },
    ...HELP.map(([title, rows]) =>
      h(
        "section",
        {},
        h("h2", { class: "search-group" }, title),
        h(
          "dl",
          {},
          ...rows.flatMap(([example, meaning]) => [
            h(
              "dt",
              {},
              h(
                "button",
                {
                  type: "button",
                  class: "search-example",
                  title: `Search ${example}`,
                  onclick: () => {
                    input.value = example;
                    void run(example);
                  },
                },
                example,
              ),
            ),
            h("dd", {}, meaning),
          ]),
        ),
      ),
    ),
  );
  help.append(
    h(
      "p",
      { class: "muted search-widget-hint" },
      "In a note, a ```query block shows the results of a search, updated each time the note is shown. Settings on its first line: title=\"…\" limit=10 show=notes|tasks|files sort=relevance|name|modified. A ```tags block lists the tags (sort=count|name).",
    ),
  );
  const list = h("ul", { class: "item-list search-results" });
  const taskList = h("ul", { class: "item-list search-tasks", "aria-label": "Tasks" });
  const fileList = h("ul", { class: "item-list search-files" });
  const filesTitle = h("h2", { class: "search-group", id: "search-files", hidden: true }, "Files");
  fileList.setAttribute("aria-labelledby", "search-files");
  const content = h(
    "section",
    { class: "search" },
    h("form", { role: "search", class: "search-form", onsubmit: (e: Event) => (e.preventDefault(), submit()) }, input),
    status,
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

  async function run(q: string): Promise<void> {
    const id = ++latest;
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
      status.textContent = "";
      help.hidden = false;
      return;
    }
    help.hidden = true;
    try {
      const body = await api<SearchResponse>("GET", `/api/search?q=${encodeURIComponent(q)}&limit=${shown}${sortParam}`);
      if (id !== latest) return;
      results = body.results;
      tasks = body.tasks;
      list.replaceChildren(...results.map((r) => noteItem(r, markedText(r.snippet), r.line ?? undefined)));
      taskList.replaceChildren(...tasks.map(taskItem));
      fileList.replaceChildren(...body.files.map(fileItem));
      filesTitle.hidden = body.files.length === 0;
      // More of any kind than shown, and the server's limit not reached yet.
      showMore.hidden = !(body.more || body.moreFiles || body.moreTasks) || shown >= MAX_SHOWN;
      status.textContent = [
        results.length || body.files.length || tasks.length ? "" : "Nothing matches.",
        body.indexing ? "The index is still being built: some notes may be missing." : "",
      ]
        .filter(Boolean)
        .join(" ");
      status.classList.remove("error");
    } catch (err) {
      if (id !== latest) return;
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
   * keyboard, opens the first note (or the first task's note).
   */
  function submit(): void {
    if (timer) clearTimeout(timer);
    if (matchMedia("(pointer: coarse)").matches) {
      input.blur();
      void run(input.value);
    } else if (results[0]) ctx.navigate(noteUrl(results[0].path) + lineAnchor(results[0].line ?? undefined));
    else if (tasks[0]) ctx.navigate(noteUrl(tasks[0].path) + lineAnchor(tasks[0].line));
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
    title: "Search",
    content,
    dispose: () => {
      if (timer) clearTimeout(timer);
      latest++;
    },
  };
}

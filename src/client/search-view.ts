import { api, errorMessage } from "./api";
import { h } from "./dom";
import { noteUrl } from "../shared/links";
import type { View, ViewContext } from "./views";

/** Marks around matching words in a snippet from the server (search-index.ts). */
const MARK_START = "";
const MARK_END = "";

/** Wait after typing before searching, so a fast typist sends one request, not one per letter. */
const TYPING_PAUSE_MS = 150;

interface SearchResult {
  path: string;
  name: string;
  folder: string;
  snippet: string;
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

/**
 * One note in a list of search results or backlinks: its name, its folder and a line of text,
 * all inside one link, a full-width touch target.
 */
export function noteItem(note: { path: string; name: string; folder: string }, text: Node[]): HTMLLIElement {
  return h(
    "li",
    {},
    h(
      "a",
      { href: noteUrl(note.path), "data-nav": true },
      h("span", { class: "item-head" }, h("span", { class: "item-name" }, note.name), note.folder && h("span", { class: "item-folder" }, note.folder)),
      text.length > 0 && h("span", { class: "item-text" }, ...text),
    ),
  );
}

const HINT = 'Search note names and text. "exact phrase" for words in order, #tag for a tag, -word to leave notes out.';

/**
 * Search (Requirements: 22–23): a box at the top, results as you type. The query is kept in the
 * address (`/search?q=…`), so going back from a note shows the same results.
 */
export function searchView(ctx: ViewContext): View {
  const initial = new URLSearchParams(location.search).get("q") ?? "";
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
  const list = h("ul", { class: "item-list search-results" });
  const content = h(
    "section",
    { class: "search" },
    h("form", { role: "search", class: "search-form", onsubmit: (e: Event) => (e.preventDefault(), submit()) }, input),
    status,
    list,
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Answers can arrive out of order: only the latest request's is shown. */
  let latest = 0;
  let results: SearchResult[] = [];

  async function run(q: string): Promise<void> {
    const id = ++latest;
    history.replaceState(null, "", q.trim() ? `/search?q=${encodeURIComponent(q)}` : "/search");
    if (!q.trim()) {
      results = [];
      list.replaceChildren();
      status.textContent = HINT;
      return;
    }
    try {
      const body = await api<{ results: SearchResult[]; more: boolean; indexing: boolean }>(
        "GET",
        `/api/search?q=${encodeURIComponent(q)}`,
      );
      if (id !== latest) return;
      results = body.results;
      list.replaceChildren(...results.map((r) => noteItem(r, markedText(r.snippet))));
      status.textContent = [
        results.length ? "" : "No notes match.",
        body.more ? `The first ${results.length} notes are shown; add words to narrow the search.` : "",
        body.indexing ? "The index is still being built: some notes may be missing." : "",
      ]
        .filter(Boolean)
        .join(" ");
      status.classList.remove("error");
    } catch (err) {
      if (id !== latest) return;
      status.textContent = errorMessage(err);
      status.classList.add("error");
    }
  }

  input.addEventListener("input", () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void run(input.value), TYPING_PAUSE_MS);
  });

  /**
   * Enter: on a phone, closes the keyboard so the results can be seen; with a mouse and
   * keyboard, opens the first result.
   */
  function submit(): void {
    if (timer) clearTimeout(timer);
    if (matchMedia("(pointer: coarse)").matches) {
      input.blur();
      void run(input.value);
    } else if (results[0]) ctx.navigate(noteUrl(results[0].path));
    else void run(input.value);
  }

  // Arrow down from the box moves to the results; arrow keys move between them.
  content.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = [...list.querySelectorAll("a")];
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

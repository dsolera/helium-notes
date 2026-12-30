/**
 * Suggestions while typing a search (Requirements: 23), in the search box and in the Widget
 * dialog's Search field: drawn as the folder suggestions are (folder-suggest.ts), from what the
 * query syntax knows (query.ts) and what the notes hold (tags, folders, attribute names and
 * their common values).
 *
 * - A word being typed: the terms it starts (`i` → `is:`, `fo` → `folder:`, `st` → `status:`
 *   from the notes' attributes), and `OR` after a term (typed in capitals);
 * - after `is:`: what it selects; `has:`: the attribute names; `folder:`: the folders (quoted
 *   with spaces); `near:`: `here`; `in:`, `links-to:`, `linked-from:`: the notes, by name (by path when
 *   two share it), and `this` in the Widget dialog; `due:`, `done:`, `changed:` and comparisons on them: `today`,
 *   `tomorrow`, `today+7`…; another attribute's name: its common values (quoted with spaces);
 * - `#` and a tag's start: the tags, nested ones too, also after a comma (`#garden,wo`);
 * - nothing inside a quoted phrase, and nothing for a word no term starts.
 *
 * Arrow keys move through them while they are shown, Enter or Tab takes one (only once one is
 * chosen with the keys, after a plain word: Enter still searches), a tap takes one, Escape
 * closes the list; Ctrl+Space shows them anywhere, every term on an empty spot. A term ending
 * in `:` keeps the list open for its values.
 */
import { t } from "../shared/i18n";
import { api } from "./api";
import { h } from "./dom";
import { countNotes, folderOptions, matchFolders } from "./folder-suggest";
import { noteFolder, noteName } from "../shared/links";
import { IN_NOTE, IS_VALUES, LINKED_FROM, LINKS_TO, type IsWhat } from "../shared/query";

/** What the notes hold, for the suggestions. */
export interface SuggestData {
  /** Tags (lowercased, as indexed) with their number of notes. */
  tags: { tag: string; notes: number }[];
  /** Folders of notes, with what to show beside them. */
  folders: { folder: string; detail?: string }[];
  /** Attribute names, most used first, with their common text values. */
  attributes: { name: string; notes: number; values: { value: string; notes: number }[] }[];
  /** Every note's path, for `in:`, `links-to:` and `linked-from:`. */
  notes?: string[];
  /** In a query widget (the Widget dialog): `this` names its note in `in:` and the link terms. */
  widget?: boolean;
}

/** One suggestion: shown as `label`, with `detail` at its right; taking it writes `insert`. */
export interface Suggestion {
  label: string;
  detail?: string;
  insert: string;
  /** The part of the label typed so far, in bold. */
  from: number;
  to: number;
}

/** Suggestions for the term at the cursor: they replace the text from `from` to `to`. */
export interface Suggestions {
  from: number;
  to: number;
  items: Suggestion[];
  /** After a plain word, nothing is chosen until the arrow keys choose: Enter still searches. */
  chosen: boolean;
}

const IS_DETAIL: Record<IsWhat, () => string> = {
  task: () => t("suggest.isTask"),
  open: () => t("suggest.isOpen"),
  done: () => t("suggest.isDone"),
  doing: () => t("suggest.isDoing"),
  cancelled: () => t("suggest.isCancelled"),
  note: () => t("suggest.isNote"),
  tagged: () => t("suggest.isTagged"),
  broken: () => t("suggest.isBroken"),
  unresolved: () => t("suggest.isUnresolved"),
};

/** The terms of the syntax itself, offered for a word being typed. */
const KEYWORDS: [string, () => string][] = [
  ["is:", () => t("suggest.is")],
  ["has:", () => t("suggest.has")],
  ["changed:", () => t("suggest.changed")],
  ["folder:", () => t("suggest.folder")],
  [`${IN_NOTE}:`, () => t("suggest.in")],
  ["near:", () => t("suggest.near")],
  [`${LINKS_TO}:`, () => t("suggest.linksTo")],
  [`${LINKED_FROM}:`, () => t("suggest.linkedFrom")],
];

/** Dates for `due`, `done`, `changed` and comparisons with them. */
const DATES: [string, () => string][] = [
  ["today", () => ""],
  ["tomorrow", () => ""],
  ["yesterday", () => ""],
  ["today+7", () => t("suggest.inAWeek")],
  ["today-7", () => t("suggest.aWeekAgo")],
];

/** Attributes whose values are dates by their meaning (Requirements: 21). */
const DATE_NAMES = new Set(["due", "done", "changed"]);

const MAX_ITEMS = 30;

/** In quotes when it has spaces (or nothing), as the syntax reads a value. */
const quoted = (value: string) => (/[\s"()]/.test(value) || !value ? `"${value.replaceAll('"', "")}"` : value);

/** A suggestion whose label is what it writes, the typed part (`typed`, at its start or inside) in bold. */
function item(insert: string, typed: string, detail?: string, label = insert): Suggestion {
  const at = typed ? label.toLowerCase().indexOf(typed.toLowerCase()) : -1;
  return { label, detail: detail || undefined, insert, from: Math.max(at, 0), to: at < 0 ? 0 : at + typed.length };
}

/**
 * The notes whose name (first) or path holds `typed`, as a link term's value: the name, or the
 * path when another note has the same name; the folder beside it.
 */
function noteSuggestions(notes: readonly string[], typed: string, head: string): Suggestion[] {
  const t = typed.trim().toLowerCase();
  const names = new Map<string, number>();
  for (const p of notes) names.set(noteName(p).toLowerCase(), (names.get(noteName(p).toLowerCase()) ?? 0) + 1);
  const ranked: { s: Suggestion; rank: number }[] = [];
  for (const p of notes) {
    const name = noteName(p);
    const unique = names.get(name.toLowerCase()) === 1;
    const label = unique ? name : p;
    const lower = label.toLowerCase();
    const at = !t ? 0 : lower.startsWith(t) ? 0 : lower.indexOf(t);
    if (at < 0) continue;
    const rank = !t || at === 0 ? 0 : name.toLowerCase().includes(t) ? 1 : 2;
    ranked.push({
      s: { label: head + label, detail: unique ? noteFolder(p) || undefined : undefined, insert: head + quoted(label), from: head.length + at, to: head.length + at + t.length },
      rank,
    });
  }
  return ranked.sort((a, b) => a.rank - b.rank || a.s.label.localeCompare(b.s.label)).map((r) => r.s);
}

/** Whether `text` is in a quoted phrase or value at its end (an odd number of quotes). */
function inQuotes(text: string): boolean {
  return (text.match(/"/g)?.length ?? 0) % 2 === 1;
}

/**
 * The suggestions for the term at `cursor` in `text`, or null when there are none. `explicit`:
 * asked for (Ctrl+Space), so an empty spot offers every term.
 */
export function querySuggestions(text: string, cursor: number, data: SuggestData, explicit = false): Suggestions | null {
  const before = text.slice(0, cursor);
  // The term's start: after a space or a `(`; a quoted value with spaces (`with:"Anna B`) counts as one.
  let start = before.search(/[^\s(]*$/);
  if (inQuotes(before)) {
    const quote = before.lastIndexOf('"');
    const head = before.slice(0, quote).search(/[^\s(]*$/);
    if (!/^-?\p{L}[\p{L}\p{N}_-]*(:|<=|>=|<|>)$/u.test(before.slice(head, quote))) return null; // A phrase.
    start = head;
  }
  const end = cursor + (/^[^\s()]*/.exec(text.slice(cursor))?.[0].length ?? 0);
  if (text[start] === "-") start++;
  const token = text.slice(start, cursor);
  // What is written already is not offered again; when it is one of them, Enter keeps it.
  const result = (items: Suggestion[], chosen: boolean): Suggestions | null => {
    const written = text.slice(start, end);
    const left = items.filter((i) => i.insert !== written).slice(0, MAX_ITEMS);
    return left.length ? { from: start, to: end, items: left, chosen: chosen && left.length === items.length } : null;
  };

  // A tag, or the last of several (`#garden,wo`).
  if (token.startsWith("#")) {
    const comma = token.lastIndexOf(",");
    const head = comma < 0 ? "#" : token.slice(0, comma + 1) + (token[comma + 1] === "#" ? "#" : "");
    const typed = token.slice(head.length);
    const options = data.tags.map((t) => ({ folder: t.tag, detail: countNotes(t.notes) }));
    return result(
      matchFolders(options, typed).map((m) => ({
        label: "#" + m.folder,
        detail: m.detail,
        insert: head + m.folder,
        from: m.from + 1,
        to: m.to + 1,
      })),
      true,
    );
  }

  // A term's value: `is:o`, `folder:Wo`, `status:act`, `due<to`.
  const term = /^(\p{L}[\p{L}\p{N}_-]*)(:|<=|>=|<|>)(.*)$/u.exec(token);
  if (term) {
    const [, rawName, op, rawValue] = term as unknown as [string, string, string, string];
    const name = rawName.toLowerCase();
    const head = rawName + op;
    const typed = rawValue.replace(/^"/, "");
    const starts = (value: string) => value.toLowerCase().startsWith(typed.toLowerCase());
    const values = (list: [string, string][]) => list.filter(([v]) => starts(v)).map(([v, d]) => item(head + v, typed, d, head + v));
    if (op === ":" && name === "is") return result(values(IS_VALUES.map((v) => [v, IS_DETAIL[v]()])), true);
    if (op === ":" && name === "has") return result(values(data.attributes.map((a) => [a.name, countNotes(a.notes)])), true);
    if (op === ":" && name === "near") return result(values([["here", t("suggest.nearHere")], ["here,2km", t("suggest.within", { distance: "2 km" })]]), true);
    if (op === ":" && (name === IN_NOTE || name === LINKS_TO || name === LINKED_FROM)) {
      const own: Suggestion[] = data.widget && starts("this") ? [item(head + "this", typed, t("suggest.thisNote"))] : [];
      return result([...own, ...noteSuggestions(data.notes ?? [], typed, head)], true);
    }
    if (op === ":" && name === "folder") {
      return result(
        matchFolders(data.folders, typed).map((m) => ({
          label: head + m.folder,
          detail: m.detail,
          insert: head + quoted(m.folder),
          from: head.length + m.from,
          to: head.length + m.to,
        })),
        true,
      );
    }
    if (DATE_NAMES.has(name)) return result(values(DATES.map(([d, detail]) => [d, detail()])), true);
    const known = data.attributes.find((a) => a.name === name);
    if (!known || op !== ":") return null;
    return result(
      known.values.filter((v) => starts(v.value)).map((v) => item(head + quoted(v.value), typed, countNotes(v.notes), head + v.value)),
      true,
    );
  }

  // A word being typed: the terms it starts, and OR after a term.
  if (!token && !explicit) return null;
  if (/[^\p{L}\p{N}_-]/u.test(token)) return null;
  const lower = token.toLowerCase();
  const items: Suggestion[] = [];
  const afterTerm = /\S/.test(text.slice(0, start).replace(/-$/, ""));
  if (afterTerm && text[start - 1] !== "-" && (token === "O" || (explicit && !token))) items.push(item("OR", token, t("suggest.or")));
  for (const [k, d] of KEYWORDS) if (k.startsWith(lower)) items.push(item(k, token, d()));
  for (const a of data.attributes) {
    if (a.name.startsWith(lower) && !KEYWORDS.some(([k]) => k === a.name + ":")) items.push(item(a.name + ":", token, t("suggest.attribute", { notes: countNotes(a.notes) })));
  }
  return result(items, explicit);
}

/** The data, fetched once in a while: a page with a search box asks again after a minute. */
let cached: { data: SuggestData; at: number } | null = null;
let loading: Promise<SuggestData> | null = null;
const KEEP_MS = 60_000;

/** Tags, folders and attributes from the server; what it had last time (or nothing) when offline. */
export function loadSuggestData(): Promise<SuggestData> {
  if (cached && Date.now() - cached.at < KEEP_MS) return Promise.resolve(cached.data);
  loading ??= Promise.all([
    api<{ tags: SuggestData["tags"] }>("GET", "/api/tags"),
    api<{ notes: { path: string }[] }>("GET", "/api/notes"),
    api<{ attributes: SuggestData["attributes"] }>("GET", "/api/attributes"),
  ])
    .then(([t, n, a]) => {
      const paths = n.notes.map((x) => x.path);
      const data = { tags: t.tags, folders: folderOptions(paths), attributes: a.attributes, notes: paths };
      cached = { data, at: Date.now() };
      return data;
    })
    .catch(() => cached?.data ?? { tags: [], folders: [], attributes: [] })
    .finally(() => (loading = null));
  return loading;
}

let lists = 0;

/**
 * Suggests search terms under `field` (the search box, or the Widget dialog's Search field)
 * while it is typed in. Taking one writes it in place and sends an `input` event, as typing does.
 */
export function suggestQuery(field: HTMLInputElement | HTMLTextAreaElement, { widget = false } = {}): void {
  let data: SuggestData = { tags: [], folders: [], attributes: [], widget };
  const id = `query-suggestions-${++lists}`;
  const list = h("ul", { id, class: "suggest-list query-suggest", role: "listbox", "aria-label": t("suggest.searchTerms"), hidden: true });
  field.setAttribute("role", "combobox");
  field.setAttribute("aria-autocomplete", "list");
  field.setAttribute("aria-controls", id);
  field.setAttribute("aria-expanded", "false");

  let shown: Suggestions | null = null;
  let active = -1;
  let escaped = false;
  const isOpen = () => !list.hidden;

  function refresh(explicit = false): void {
    const cursor = field.selectionStart ?? field.value.length;
    shown = field.selectionStart === field.selectionEnd ? querySuggestions(field.value, cursor, data, explicit) : null;
    if (!shown) return close();
    // Beside the field, once it is on the page (in a dialog: the dialog's top layer).
    if (!list.isConnected) (field.closest("label") ?? field).after(list);
    active = shown.chosen ? 0 : -1;
    list.replaceChildren(
      ...shown.items.map((s, i) =>
        h(
          "li",
          { id: `${id}-${i}`, role: "option", "aria-selected": "false", onpointerdown: (e: Event) => e.preventDefault(), onclick: () => pick(i) },
          h("span", { class: "suggest-label" }, s.label.slice(0, s.from), h("b", {}, s.label.slice(s.from, s.to)), s.label.slice(s.to)),
          ...(s.detail ? [h("span", { class: "suggest-detail" }, s.detail)] : []),
        ),
      ),
    );
    list.hidden = false;
    field.setAttribute("aria-expanded", "true");
    place();
    highlight();
  }

  function close(): void {
    list.hidden = true;
    shown = null;
    active = -1;
    field.setAttribute("aria-expanded", "false");
    field.removeAttribute("aria-activedescendant");
  }

  function highlight(): void {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    if (active < 0) return void field.removeAttribute("aria-activedescendant");
    field.setAttribute("aria-activedescendant", `${id}-${active}`);
    list.children[active]?.scrollIntoView({ block: "nearest" });
  }

  /** Writes the suggestion in place; a space after it unless it waits for a value (`is:`, `#a,`). */
  function pick(i: number): void {
    const s = shown?.items[i];
    if (!s || !shown) return;
    const after = field.value.slice(shown.to);
    const more = /[:,]$/.test(s.insert);
    const space = more || /^[\s)]/.test(after) ? "" : " ";
    field.value = field.value.slice(0, shown.from) + s.insert + space + after;
    const at = shown.from + s.insert.length + (space || /^\s/.test(after) ? 1 : 0);
    field.setSelectionRange(at, at);
    field.focus();
    field.dispatchEvent(new Event("input", { bubbles: true }));
    if (more) refresh();
    else close();
  }

  /** Under the field, as wide as it, fixed to the screen; above it when there is more room there. */
  function place(): void {
    const r = field.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    const below = height - r.bottom - 8;
    const above = r.top - 8;
    list.style.left = `${r.left}px`;
    list.style.width = `${r.width}px`;
    const up = below < 180 && above > below;
    list.style.maxHeight = `${Math.min(264, Math.max(up ? above : below, 88))}px`;
    list.style.top = up ? "" : `${r.bottom + 4}px`;
    list.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : "";
  }

  field.addEventListener("focus", () => void loadSuggestData().then((d) => (data = { ...d, widget })));
  field.addEventListener("blur", close);
  field.addEventListener("input", (e) => {
    // Our own event, after a pick, has already refreshed.
    if (e.isTrusted) refresh();
  });
  // Before the page's own keys (Enter searches, ArrowDown moves to the results).
  (field as HTMLElement).addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      const stop = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (e.key === " " && e.ctrlKey) {
        stop();
        void loadSuggestData().then((d) => ((data = { ...d, widget }), refresh(true)));
      } else if (!isOpen() || !shown) return;
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        stop();
        const n = shown.items.length;
        const step = e.key === "ArrowDown" ? 1 : -1;
        active = active < 0 ? (step > 0 ? 0 : n - 1) : (active + step + n) % n;
        highlight();
      } else if ((e.key === "Enter" || e.key === "Tab") && active >= 0 && !e.shiftKey) {
        stop();
        pick(active);
      } else if (e.key === "Escape") {
        stop();
        escaped = true;
        setTimeout(() => (escaped = false));
        close();
      } else if (e.key === "Tab") close();
    },
    { capture: true },
  );
  // The cursor moved without typing (a tap, Home): the list would be about another term.
  field.addEventListener("pointerup", () => isOpen() && refresh());
  field.closest("dialog")?.addEventListener("cancel", (e) => {
    if (escaped) e.preventDefault();
  });
  // Until the field leaves the page (another view, the dialog closed).
  const reposition = () => {
    if (!field.isConnected) {
      window.visualViewport?.removeEventListener("resize", reposition);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, { capture: true });
      return;
    }
    if (isOpen()) place();
  };
  window.visualViewport?.addEventListener("resize", reposition);
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, { passive: true, capture: true });
}

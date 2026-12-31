/**
 * Checklists (Requirements: 49): an ordinary bulleted list used in view mode without opening the
 * editor, as a shopping list is: items ticked, unticked, added, edited, moved and removed in place.
 * `[list: checklist]` makes it one, at the end of the heading above it or on a line of its own:
 *
 *     ## Groceries [list: checklist]
 *
 *     * [ ] Milk
 *     * [x] Bread
 *
 * It covers the bulleted lists that come right after the marker, up to the next thing that is not
 * one: a blank line or another marker character between two items does not end it. With none, it
 * is an empty checklist. Only at the top of the note: in a quote or a list item the marker is an
 * attribute like any other. After `checklist`, options separated by commas (CHECKLIST_OPTIONS).
 *
 * Its items are ordinary Markdown, with whatever is nested in them, but not tasks, left out of
 * `is:open`, the Todo widget and the Due counts, unless they have a due date (`[due: …]`): then
 * they are, and ticking them writes `[done: …]` and adds the next occurrence of one that repeats,
 * as for any task (tasks.ts). So for the items nested in them.
 *
 * The parser (createParser) runs `checklistRule`, which puts a `checklist_open` token, its `meta`
 * a Checklist, and a `checklist_close` around the lists, so the renderer, the index and the
 * changes below read the same items. Checklists are numbered in the note's order, from 0.
 *
 * Every change is made on the file as it is when it arrives (applyListOp), item by item, so a
 * tick from a list drawn a while ago, from another device, or queued offline, never needs the
 * note's version: an item is found by its place among the checklist's items and its text. Each
 * change says what the list should become, not what to toggle, so making it twice changes nothing
 * more (a change sent again after a lost answer, or replayed over a note that has it already): one
 * on an item gone meanwhile changes nothing and says so (`gone`).
 */
import type { StateCore, Token } from "markdown-it";
import { joinList, t } from "./i18n";
import { ICON_PATTERN } from "./icons";
import type { Parser } from "./markdown-parse";
import { taskState } from "./task-state";
import { isPastOccurrence, setTask, withoutDone } from "./tasks";

/** An item: the text of its first line, as written after its box, and whether it is ticked. */
export interface ListItem {
  text: string;
  checked: boolean;
}

/** A box nested in an item (a sub-item's): its source line, and its text. */
export interface SubItem extends ListItem {
  line: number;
}

/** An item in the note: its source lines, `line` up to `end` (left out), blank ones after it not counted. */
export interface ChecklistItem extends ListItem {
  line: number;
  end: number;
  subs: SubItem[];
}

/** A checklist in a note, as `checklistRule` found it. */
export type Checklist = {
  /** The marker's value as written: `checklist, by name`. */
  options: string;
  /** The source line of its heading, or of the marker alone, trimmed: names the checklist in a change. */
  head: string;
  /** The marker's source line, and the line after its heading or paragraph. */
  line: number;
  after: number;
  items: ChecklistItem[];
};

/** How a checklist is shown, from its marker's options. */
export interface ChecklistSettings {
  /**
   * Ticked items, always after the open ones: `fold` under their count from `foldFrom` of
   * them, `show` all of them, `hide` only their count.
   */
  done: "fold" | "show" | "hide";
  /** With `fold`, how many ticked items it takes. */
  foldFrom: number;
  /** Whether it has a field to add items. */
  add: boolean;
  /** `name`: each group by its text; null as written, so a list can follow a shop's aisles. */
  sort: "name" | null;
}

/** The attribute that makes a list a checklist: its name, and the first word of its value. */
export const CHECKLIST_ATTRIBUTE = "list";
export const CHECKLIST = "checklist";
export const CHECKLIST_MARKER = `[${CHECKLIST_ATTRIBUTE}: ${CHECKLIST}]`;

/** From this many ticked items, a checklist folds them under their count, unless `fold done N` says another number. */
export const DONE_FOLD_MIN = 2;
/** The number `fold done` is shown and suggested with. */
const FOLD_EXAMPLE = 5;

/** The options after `checklist`, as written (never translated), and what each does, for Help and the editor's suggestions. */
export const CHECKLIST_OPTIONS: readonly { value: string; help: () => string }[] = [
  { value: "show done", help: () => t("list.optionShowDone", { count: DONE_FOLD_MIN }) },
  { value: "hide done", help: () => t("list.optionHideDone") },
  { value: `fold done ${FOLD_EXAMPLE}`, help: () => t("list.optionFoldDone", { count: FOLD_EXAMPLE, standard: DONE_FOLD_MIN }) },
  { value: "by name", help: () => t("list.optionByName") },
  { value: "no adding", help: () => t("list.optionNoAdding") },
];

/** The longest item text added from view mode, in characters. */
export const MAX_ITEM_LENGTH = 500;

/** Whether an attribute is a checklist's marker. */
export function isChecklistMarker(name: string, value: string): boolean {
  return name.toLowerCase() === CHECKLIST_ATTRIBUTE && /^checklist\s*(?:,|$)/i.test(value.trim());
}

/** The marker in a line of Markdown, with the spaces before it, for text that is not parsed (the editor's headings). */
export const MARKER_PATTERN = /[ \t]*\[list:[ \t]*checklist[ \t]*(?:,[^\]\n]*)?\]/i;

/** A checklist's settings from its marker's value (`checklist, by name`), and what is wrong with it, if anything. */
export function parseChecklistOptions(value: string): { settings: ChecklistSettings; error: string | null } {
  const settings: ChecklistSettings = { done: "fold", foldFrom: DONE_FOLD_MIN, add: true, sort: null };
  let error: string | null = null;
  for (const part of value.split(",").slice(1)) {
    const option = part.trim().toLowerCase().replace(/\s+/g, " ");
    const foldFrom = Number(/^fold done (\d+)$/.exec(option)?.[1] ?? 0);
    if (foldFrom > 0) {
      settings.done = "fold";
      settings.foldFrom = foldFrom;
    } else if (option === "show done") settings.done = "show";
    else if (option === "hide done") settings.done = "hide";
    else if (option === "by name") settings.sort = "name";
    else if (option === "no adding") settings.add = false;
    else if (option) error ??= t("list.optionUnknown", { option: part.trim(), options: joinList(CHECKLIST_OPTIONS.map((o) => o.value), "disjunction") });
  }
  return { settings, error };
}

/** An item's first line: its indentation, marker, the space after it, its box's mark if any, its text. */
const ITEM = /^([ \t]*)([-*+])([ \t]+)(?:\[([ xX/-])\](?=[ \t]|$))?[ \t]*(.*?)[ \t]*$/;
/** A line with a box, of any list: what is before the box's mark, the mark, its text. */
const BOXED = /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX/-])\](?=[ \t]|$)[ \t]*(.*?)[ \t]*$/;

/** Whether a box's mark is a ticked one: done, or cancelled (task-state.ts). */
const isTicked = (mark: string | undefined) => mark !== undefined && /[xX-]/.test(mark);

/** An item's first line read: its text and whether it is ticked. */
export function parseItemLine(line: string): ListItem {
  const m = ITEM.exec(line);
  return m ? { text: m[5]!, checked: isTicked(m[4]) } : { text: "", checked: false };
}

/** Spaces at either end, with the invisible ones (zero-width space, word joiner) keyboards and pasted text leave. */
const ENDS = /^[\s\u200b\u2060]+|[\s\u200b\u2060]+$/g;

/** An item's text as added: one line, spaces collapsed, trimmed (ENDS), cut to `max` characters. */
export function cleanItemText(text: string, max = MAX_ITEM_LENGTH): string {
  return text.replace(/\s+/g, " ").replace(ENDS, "").slice(0, max).replace(ENDS, "");
}

/**
 * An item's text without its formatting marks (`**Milk**` → `Milk`), for sorting by name and for
 * finding an item already there: what the reader sees, roughly. Marks are `**`, `__`, `~~`, `==`,
 * backticks, and a `*` or `_` at a word's edge (`snake_case` keeps its `_`); `\*` is a `*`. A link
 * is its text, and an icon nothing.
 */
export function plainItemText(text: string): string {
  return text
    .replace(/(?<!!)\[\[([^[\]\n]+)\]\]/g, (_, inner: string) => inner.slice(inner.indexOf("|") + 1).trim() || inner.split("|")[0]!.trim())
    .replace(/(?<!!)\[([^[\]\n]+)\]\((?:<[^>\n]*>|[^()\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g, "$1")
    .replace(/<(https?:[^\s<>]+)>/g, "$1")
    .replace(ICON_PATTERN, "")
    .replace(/\*\*|__|~~|==|`/g, "")
    .replace(/(^|[\s(])[*_]+(?=\S)|(?<=[^\s\\])[*_]+(?=$|[\s).,;:!?])/g, "$1")
    .replace(/\\([\\`*_~=])/g, "$1")
    .trim();
}

/** The items in the order a list shows them: open first, then ticked, each as written or by name. */
export function shownOrder(items: readonly ListItem[], sort: ChecklistSettings["sort"]): { open: number[]; done: number[] } {
  const order = items.map((_, i) => i);
  if (sort === "name") order.sort((a, b) => plainItemText(items[a]!.text).localeCompare(plainItemText(items[b]!.text), undefined, { sensitivity: "base", numeric: true }) || a - b);
  return { open: order.filter((i) => !items[i]!.checked), done: order.filter((i) => items[i]!.checked) };
}

/** The checklists of a note, among its parsed tokens, in order. */
export function checklists(tokens: readonly Token[]): Checklist[] {
  return tokens.filter((token) => token.type === "checklist_open").map((token) => token.meta as Checklist);
}

/** The index of the token closing the one opened at `i`. */
function closing(tokens: readonly Token[], i: number): number {
  const type = tokens[i]!.type.replace(/_open$/, "_close");
  let j = i + 1;
  while (j < tokens.length && !(tokens[j]!.type === type && tokens[j]!.level === tokens[i]!.level)) j++;
  return j;
}

/** The marker among a heading's or a paragraph's inline tokens: at a heading's end or in it, alone in a paragraph. */
function markerIn(open: Token, inline: Token | undefined): Token | null {
  if (open.level !== 0 || !inline?.children || (open.type !== "heading_open" && open.type !== "paragraph_open")) return null;
  const marker = inline.children.find((c) => {
    const meta = c.type === "attribute" ? (c.meta as { name: string; value: string }) : null;
    return meta && isChecklistMarker(meta.name, meta.value);
  });
  if (!marker || open.type === "heading_open") return marker ?? null;
  // A note's properties (YAML) are drawn as a paragraph: never a marker.
  if (String(open.attrGet("class") ?? "").includes("frontmatter")) return null;
  return inline.children.every((c) => c === marker || (c.type === "text" && !c.content.trim())) ? marker : null;
}

/**
 * Finds the checklists of a note (createParser, after the task boxes are made). The marker becomes
 * a `checklist_marker` token, which shows nothing. The lists after it go between `checklist_open`
 * (its `meta` the Checklist) and `checklist_close`; each item carries its place, text and state
 * (`data-item`, `data-text`, `data-checked`, `data-state`) instead of a task's box, and each box nested in it its
 * place among the item's (`data-sub`). An item with nothing in it is left out, as in any list.
 * With `fencesAsWritten` in the environment (an earlier version of a note) nothing is changed.
 */
export function checklistRule(state: StateCore): void {
  if ((state.env as { fencesAsWritten?: boolean } | undefined)?.fencesAsWritten) return;
  const tokens = state.tokens;
  const lines = state.src.split("\n");
  for (let i = 0; i + 2 < tokens.length; i++) {
    const open = tokens[i]!;
    const inline = tokens[i + 1]!;
    const marker = markerIn(open, inline);
    if (!marker || !open.map) continue;
    const list: Checklist = {
      options: (marker.meta as { value: string }).value,
      head: lines[open.map[0]]!.trim(),
      line: open.map[0],
      after: open.map[1],
      items: [],
    };
    marker.type = "checklist_marker";
    if (open.type === "paragraph_open") open.hidden = tokens[i + 2]!.hidden = true;
    // The space that was before the marker, at the heading's end.
    const last = inline.children!.filter((c) => c !== marker).at(-1);
    if (last?.type === "text" && inline.children!.at(-1) === marker) last.content = last.content.trimEnd();

    const start = i + 3;
    let end = start;
    while (tokens[end]?.type === "bullet_list_open" && tokens[end]!.level === 0) {
      const close = closing(tokens, end);
      for (let k = end + 1; k < close; k++) {
        const itemClose = closing(tokens, k);
        const item = readItem(tokens, k, itemClose, lines, state.md.utils.escapeHtml);
        if (item) {
          tokens[k]!.attrs = [
            ["data-item", String(list.items.length)],
            ["data-text", item.text],
            ...(item.checked ? ([["data-checked", ""]] as [string, string][]) : []),
            ...stateAttribute(lines[item.line]!),
          ];
          list.items.push(item);
        }
        k = itemClose;
      }
      end = close + 1;
    }
    const around = (type: string) => {
      const token = new state.Token(type, "div", 0);
      token.block = true;
      token.meta = list;
      return token;
    };
    tokens.splice(end, 0, around("checklist_close"));
    tokens.splice(start, 0, around("checklist_open"));
    i = end + 1;
  }
}

/** `data-state` for an item in progress (`[/]`) or cancelled (`[-]`), drawn as such; written in the editor only. */
function stateAttribute(line: string): [string, string][] {
  const mark = BOXED.exec(line)?.[2];
  return mark === "/" || mark === "-" ? [["data-state", taskState(mark)]] : [];
}

/** The item between `open` and `close`, its box taken out and those nested in it numbered; null when it has nothing in it. */
function readItem(tokens: Token[], open: number, close: number, lines: readonly string[], escape: (text: string) => string): ChecklistItem | null {
  const [line, to] = tokens[open]!.map!;
  let end = to;
  while (end > line + 1 && !lines[end - 1]!.trim()) end--;
  const item: ChecklistItem = { ...parseItemLine(lines[line]!), line, end, subs: [] };
  tokens[open]!.attrs = null;
  for (let k = open + 1; k < close; k++) {
    const token = tokens[k]!;
    // The only `html_inline` tokens are those of the task boxes (markdown-parse.ts, taskListRule).
    const box = token.type === "inline" ? token.children?.find((c) => c.type === "html_inline" && c.content.includes("task-checkbox")) : undefined;
    if (!box) continue;
    if (token.level === tokens[open]!.level + 2 && k === open + 2) {
      token.children = token.children!.filter((c) => c.type !== "html_inline");
      // For the index: with a due date, the item is a task (extractNote).
      tokens[open]!.meta = { box: box.content };
      continue;
    }
    // One written on a line of its own can be ticked; any other (in a quote) is only shown.
    const at = Number(/data-line="(\d+)"/.exec(box.content)?.[1] ?? -1);
    const m = BOXED.exec(lines[at] ?? "");
    box.content = box.content.replace('class="task-checkbox"', `class="task-checkbox list-sub"${m ? ` data-sub="${item.subs.length}" data-text="${escape(m[3]!)}"` : ""}`);
    if (m) item.subs.push({ line: at, text: m[3]!, checked: isTicked(m[2]) });
  }
  return item.text || end > line + 1 ? item : null;
}

/**
 * Checklist `n`, or, when `head` (its marker's line, as the client saw it) is given and checklist
 * `n` has another, the only one with that line: a checklist added above it meanwhile does not
 * send a change to the wrong list. Several or none with that line: checklist `n`, as numbered.
 */
function findChecklist(md: Parser, source: string, n: number, head?: string): Checklist | null {
  const all = checklists(md.parse(source, {}));
  if (head !== undefined && all[n]?.head !== head.trim()) {
    const same = all.filter((c) => c.head === head.trim());
    if (same.length === 1) return same[0]!;
  }
  return all[n] ?? null;
}

/** An item removed, to put it back (Undo): its place among the items, and its lines as they were, joined by line breaks. */
export interface RemovedItem {
  at: number;
  line: string;
  /** It came right after the item before it, with no blank line between them. */
  joined?: boolean;
}

/**
 * A change to a checklist, from view mode, an agent or a script.
 * - `add`: a new open item at the end; when an item with that text is there already (any case),
 *   it is unticked instead (ticked) or left alone (open), so it keeps its place.
 * - `check`, `uncheck`: with `sub`, the box at that place among those nested in the item, with
 *   `subText`; and `check`, `uncheck`, `remove`: the item at `item` (its place among the checklist's items, from 0)
 *   with that `text`; if the item there has other text, the first with that text. With `date`, the
 *   device's date and time (`YYYY-MM-DD HH:MM`; a date alone from a change kept by an earlier
 *   version), ticking one with a due date writes `[done: …]` (setTask), and adds the next
 *   occurrence of one that repeats. Nothing changes when the box is so already.
 * - `move`: the item at `item` (with `text`) put just before the item at `to` (with `toText`), or
 *   just after it with `after`, its lines, sub-items included, moved in the file (those between, blank ones too, stay).
 * - `edit`: the item at `item` (with `text`) given the text `newText` (cleaned as an added one),
 *   its marker, box and further lines kept.
 * - `clear`: ticked items removed; `reset`: ticked items unticked, and the boxes nested in
 *   them, but for the past occurrences of those that repeat. With `seen`, only those items
 *   (the ticked ones the reader saw), so an item ticked elsewhere meanwhile stays as it is.
 * - `restore`: lines removed by `remove` or `clear` put back at their places (Undo), each unless
 *   that item is at its place already.
 *
 * Each can be made twice to the same effect: `check` sets the box rather than toggling it, an
 * item already gone is not removed again, an edit already made is not made again.
 */
export type ListOp =
  | { op: "add"; text: string }
  | { op: "check" | "uncheck"; item: number; text: string; date?: string; sub?: number; subText?: string }
  | { op: "remove"; item: number; text: string }
  | { op: "move"; item: number; text: string; to: number; toText: string; after: boolean }
  | { op: "edit"; item: number; text: string; newText: string }
  | { op: "clear" | "reset"; seen?: SeenItem[] }
  | { op: "restore"; items: RemovedItem[] };

/** An item as the reader saw it: its place among the checklist's items and its text. */
export interface SeenItem {
  item: number;
  text: string;
}

/** The most items one change may name (`seen`, `restore`). */
const MAX_ITEMS = 1000;

/** A change sent by a client, checked; null when it is not one. */
export function readListOp(body: unknown): ListOp | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  switch (b.op) {
    case "add":
      return typeof b.text === "string" && cleanItemText(b.text) ? { op: "add", text: b.text } : null;
    case "check":
    case "uncheck": {
      if (!Number.isSafeInteger(b.item) || (b.item as number) < 0 || typeof b.text !== "string") return null;
      if (b.date !== undefined && (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/.test(b.date))) return null;
      const change = { op: b.op, item: b.item as number, text: b.text, ...(b.date !== undefined ? { date: b.date } : {}) };
      if (b.sub === undefined) return change;
      return Number.isSafeInteger(b.sub) && (b.sub as number) >= 0 && typeof b.subText === "string" ? { ...change, sub: b.sub as number, subText: b.subText } : null;
    }
    case "remove":
      return Number.isSafeInteger(b.item) && (b.item as number) >= 0 && typeof b.text === "string" ? { op: b.op, item: b.item as number, text: b.text } : null;
    case "edit":
      return Number.isSafeInteger(b.item) && (b.item as number) >= 0 && typeof b.text === "string" && typeof b.newText === "string" && cleanItemText(b.newText)
        ? { op: "edit", item: b.item as number, text: b.text, newText: b.newText }
        : null;
    case "move": {
      const index = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
      if (!index(b.item) || typeof b.text !== "string" || !index(b.to) || typeof b.toText !== "string" || typeof b.after !== "boolean") return null;
      return { op: "move", item: b.item as number, text: b.text, to: b.to as number, toText: b.toText, after: b.after };
    }
    case "clear":
    case "reset": {
      if (b.seen === undefined) return { op: b.op };
      const seen = b.seen;
      if (!Array.isArray(seen) || seen.length > MAX_ITEMS) return null;
      const ok = seen.every((s) => s && typeof s === "object" && Number.isSafeInteger(s.item) && s.item >= 0 && typeof s.text === "string");
      return ok ? { op: b.op, seen: seen.map((s: SeenItem) => ({ item: s.item, text: s.text })) } : null;
    }
    case "restore": {
      const items = b.items;
      if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) return null;
      const ok = items.every((r) => r && typeof r === "object" && Number.isSafeInteger(r.at) && r.at >= 0 && typeof r.line === "string" && !r.line.includes("\r") && ITEM.test(r.line.split("\n")[0]!));
      return ok ? { op: "restore", items: items.map((r: RemovedItem) => ({ at: r.at, line: r.line, ...(r.joined === true ? { joined: true } : {}) })) } : null;
    }
    default:
      return null;
  }
}

export type ListOpResult =
  | {
      ok: true;
      /** The note with the change; the same text when there was nothing to change. */
      content: string;
      /** What `remove` and `clear` took out, for Undo. */
      removed?: RemovedItem[];
      /** `add` found the item there already: unticked, or left as it was. */
      existing?: boolean;
      /** The item named is not in the block any more: nothing changed. */
      gone?: boolean;
    }
  | { ok: false; error: "not_found" };

/** Lines of a note, each with its own line break (none on a last line without one). */
interface Line {
  text: string;
  eol: string;
}

function splitLines(source: string): Line[] {
  const lines = source.split("\n").map((text): Line => (text.endsWith("\r") ? { text: text.slice(0, -1), eol: "\r\n" } : { text, eol: "\n" }));
  const last = lines.at(-1)!;
  if (last.text === "") lines.pop();
  else last.eol = "";
  return lines;
}

/** An item's lines moved to another indentation, so it stays an item of the list it goes into, never nested in the one above. */
function reindent(texts: readonly string[], indent: string): string[] {
  const by = indent.length - /^[ \t]*/.exec(texts[0]!)![0].length;
  if (by >= 0) return texts.map((l) => (l.trim() ? " ".repeat(by) + l : l));
  return texts.map((l) => l.slice(Math.min(-by, /^[ \t]*/.exec(l)![0].length)));
}

/** An item's line with its box set: only the mark changes when it has a box, else one is written. */
function withBox(text: string, checked: boolean): string {
  const mark = checked ? "x" : " ";
  const boxed = BOXED.exec(text);
  if (boxed) return text.slice(0, boxed[1]!.length) + mark + text.slice(boxed[1]!.length + 1);
  return text.replace(/^([ \t]*[-*+])([ \t]*)(.*)$/, (_, marker: string, space: string, rest: string) => `${marker}${space || " "}[${mark}]${rest ? ` ${rest}` : ""}`);
}

/**
 * A note's source with a change made to its checklist number `n` (`head`, its marker's line, finds
 * it if others were added above: findChecklist): only the lines of the items concerned change,
 * written as they were but for the box, and new lines take the marker and indentation of the last
 * item (`*` in an empty checklist), and the note's line endings. `not_found` when there is no such
 * checklist; an item not in it any more changes nothing, with `gone`.
 */
export function applyListOp(md: Parser, source: string, n: number, op: ListOp, head?: string): ListOpResult {
  const found = findChecklist(md, source, n, head);
  if (!found) return { ok: false, error: "not_found" };
  const { items } = found;
  const lines = splitLines(source);
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const endsOpen = lines.at(-1)?.eol === "";
  /** The note's text: every line but the last ends with its break; the last as the note did. */
  const written = () => {
    const last = lines.length - 1;
    return lines.map((l, i) => l.text + (i < last || !endsOpen ? l.eol || eol : "")).join("");
  };
  const done = (more: Partial<Extract<ListOpResult, { ok: true }>> = {}): ListOpResult => ({ ok: true, content: written(), ...more });
  const same: ListOpResult = { ok: true, content: source };
  const gone: ListOpResult = { ok: true, content: source, gone: true };

  const textsOf = (item: ChecklistItem) => lines.slice(item.line, item.end).map((l) => l.text);
  const indentOf = (item: ChecklistItem) => /^[ \t]*/.exec(lines[item.line]!.text)![0];
  const put = (at: number, texts: readonly string[]) => lines.splice(at, 0, ...texts.map((text) => ({ text, eol })));
  /** Unticks a line, its `[done: …]` taken out. */
  const untick = (line: number) => {
    const text = withBox(lines[line]!.text, false);
    lines[line]!.text = setTask(text, 0, false, "") ?? text;
  };
  /** The note with a line ticked or not, as any task is; as it is when the box is so already. */
  const ticked = (line: number, checked: boolean, date?: string): ListOpResult => {
    const text = lines[line]!.text;
    if (isTicked(BOXED.exec(text)?.[2]) === checked) return same;
    if (!checked) {
      untick(line);
      return done();
    }
    if (!BOXED.test(text)) lines[line]!.text = withBox(text, false);
    const content = setTask(written(), line, true, date);
    return content === null ? gone : { ok: true, content };
  };
  /** Takes items out, last first, so the lines before them keep their numbers. */
  const remove = (picked: number[]): RemovedItem[] => {
    const removed = picked.map((at) => ({ at, line: textsOf(items[at]!).join("\n"), ...(items[at - 1]?.end === items[at]!.line ? { joined: true } : {}) }));
    for (const at of [...picked].sort((a, b) => b - a)) lines.splice(items[at]!.line, items[at]!.end - items[at]!.line);
    return removed;
  };
  /**
   * Puts an item in at place `at` among the items, or after the last one: right after the item
   * before it when `joined`, else past the blank line between them, if there is one.
   */
  const insert = (at: number, texts: readonly string[], joined: boolean) => {
    const next = items[at];
    if (next && !(joined && at > 0)) return put(next.line, reindent(texts, indentOf(next)));
    const last = next ? items[at - 1]! : items.at(-1);
    if (last) {
      const blank = (n: number) => !lines[n]?.text.trim();
      const past = !joined && lines[last.end] && blank(last.end) && blank(last.end + 1);
      return put(last.end + (past ? 1 : 0), reindent(texts, indentOf(last)));
    }
    // The first item: a blank line after the marker, and one before what follows.
    let line = found.after;
    if (lines[line]?.text.trim() === "") line++;
    else put(line++, [""]);
    put(line, texts);
    if (lines[line + texts.length]?.text.trim()) put(line + texts.length, [""]);
  };

  /**
   * An item by its place, when its text is still there, else the first with that text; -1 when
   * gone. Failing that, the same without the `[done: …]` ticking adds: ticked or not meanwhile, or
   * by this very change, made again.
   */
  const find = (among: readonly ListItem[], at: number, text: string) => {
    const by = (is: (it: ListItem) => boolean) => (among[at] && is(among[at]) ? at : among.findIndex(is));
    const exact = by((it) => it.text === text);
    return exact >= 0 ? exact : by((it) => withoutDone(it.text) === withoutDone(text));
  };
  /** The items seen (`seen`), found as they are now and ticked, or every ticked one without it. */
  const tickedItems = (seen: SeenItem[] | undefined) =>
    seen
      ? [...new Set(seen.map((s) => find(items, s.item, s.text)))].filter((at) => at >= 0 && items[at]!.checked)
      : items.flatMap((it, i) => (it.checked ? [i] : []));

  switch (op.op) {
    case "add": {
      const text = cleanItemText(op.text);
      const there = items.find((it) => plainItemText(it.text).toLowerCase() === plainItemText(text).toLowerCase());
      if (there) {
        if (there.checked) untick(there.line);
        return done({ existing: true });
      }
      const last = items.at(-1);
      const marker = last ? (/^[ \t]*([-*+])/.exec(lines[last.line]!.text)?.[1] ?? "*") : "*";
      insert(items.length, [`${marker} [ ] ${text}`], true);
      return done();
    }
    case "move": {
      const from = find(items, op.item, op.text);
      const to = find(items, op.to, op.toText);
      if (from < 0 || to < 0) return gone;
      if (from === to) return same;
      const [item, target] = [items[from]!, items[to]!];
      const texts = reindent(textsOf(item), indentOf(target));
      const count = item.end - item.line;
      lines.splice(item.line, count);
      const at = op.after ? target.end : target.line;
      put(item.line < at ? at - count : at, texts);
      return done();
    }
    case "edit": {
      const at = find(items, op.item, op.text);
      // An item longer than what can be added (written in the editor) may stay as long as it is.
      const text = cleanItemText(op.newText, Math.max(MAX_ITEM_LENGTH, op.text.length));
      // Made already (sent again, or replayed): the new text is where the item was.
      if (at < 0) return items[op.item]?.text === text ? same : gone;
      const item = items[at]!;
      if (!text || text === item.text) return same;
      // Everything before the text (indentation, marker, box) stays as written; without a box, one
      // is written, so a text that starts as a list or a heading does stays the item's text.
      const line = lines[item.line]!;
      const was = line.text.trimEnd();
      const start = (item.text ? was.slice(0, was.length - item.text.length) : was).trimEnd();
      const space = item.text ? was.slice(start.length, was.length - item.text.length) : " ";
      line.text = BOXED.test(start) ? start + space + text : `${withBox(start, false)} ${text}`;
      return done();
    }
    case "check":
    case "uncheck": {
      const at = find(items, op.item, op.text);
      if (at < 0) return gone;
      const { subs, line } = items[at]!;
      const target = op.sub === undefined ? line : subs[find(subs, op.sub, op.subText ?? "")]?.line;
      return target === undefined ? gone : ticked(target, op.op === "check", op.date);
    }
    case "remove": {
      const at = find(items, op.item, op.text);
      if (at < 0) return gone;
      const removed = remove([at]);
      return done({ removed });
    }
    case "clear": {
      const removed = remove(tickedItems(op.seen).sort((a, b) => a - b));
      return done({ removed });
    }
    case "reset": {
      // Not the past occurrences of what repeats: their next one is in the list already.
      const again = (line: number) => !isPastOccurrence(lines[line]!.text) && untick(line);
      for (const at of tickedItems(op.seen)) {
        if (isPastOccurrence(lines[items[at]!.line]!.text)) continue;
        again(items[at]!.line);
        for (const sub of items[at]!.subs) if (sub.checked) again(sub.line);
      }
      return done();
    }
    case "restore": {
      const [first, ...rest] = [...op.items].sort((a, b) => a.at - b.at);
      if (!first) return same;
      const texts = first.line.split("\n");
      const back = parseItemLine(texts[0]!);
      const there = items[first.at];
      // Put back already (Undo sent again): the same item at its place.
      if (!(there && there.text === back.text && there.checked === back.checked)) insert(first.at, texts, first.joined === true);
      // Each at its place among the items as they are by then, so those put back before it count.
      return rest.length ? applyListOp(md, written(), n, { op: "restore", items: rest }, head) : done();
    }
  }
}

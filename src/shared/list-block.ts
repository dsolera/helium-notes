/**
 * List blocks (Requirements: 49): a fenced block in the `list` language holds a list of items,
 * one per line, each ticked, unticked, added and removed in view mode without opening the
 * editor, as a shopping list is used. In other Markdown editors it stays a readable code block.
 *
 *     ```list title="Groceries"
 *     * [ ] Milk
 *     * [x] Bread
 *     Apples
 *     ```
 *
 * A line is an item: `* [ ] text` open, `* [x] text` ticked (`-` or `+` work too), `* text` or
 * bare text open. Blank lines are not items. Its text is one line with a little inline Markdown
 * (bold, italic, struck, code, highlight and links: markdown-parse.ts, createItemParser) and
 * nothing else: no tags or attributes (`[due: …]` is words; ticking never writes `[done: …]`), not a
 * task for searches.
 *
 * Only blocks at the top of the note (not in a quote or a list item) can be changed from view
 * mode; the others are drawn read only. Blocks are numbered in the note's order, from 0, among
 * those at the top, so the renderer and the server name the same one (listBlocks).
 *
 * Every change is made on the file as it is when it arrives (applyListOp), item by item, so a
 * tick from a list drawn a while ago, from another device, or queued offline, never needs the
 * note's version: an item is found by its place among the block's items and its text. Each change
 * says what the list should become, not what to toggle, so making it twice changes nothing more
 * (a change sent again after a lost answer, or replayed over a note that has it already): one on
 * an item gone meanwhile changes nothing and says so (`gone`).
 */
import type { Token } from "markdown-it";
import type { Parser } from "./markdown-parse";
import { LIST_SETTINGS, readSettingsFrom, widgetKind } from "./widgets";

/** An item as written: its text, trimmed, and whether it is ticked. */
export interface ListItem {
  text: string;
  checked: boolean;
}

/** What a list block shows besides its items, from its opening line's settings. */
export interface ListSettings {
  /** A heading over the list, one level below the one above it; null for none. */
  title: string | null;
  /**
   * Ticked items, always after the open ones: `fold` under their count from DONE_FOLD_MIN,
   * `show` all of them, `hide` only their count.
   */
  done: "fold" | "show" | "hide";
  /** Whether the list has a field to add items. */
  add: boolean;
  /** `name`: each group by its text; null as written, so a list can follow a shop's aisles. */
  sort: "name" | null;
}

/** The longest item text added from view mode, in characters. */
export const MAX_ITEM_LENGTH = 500;

/** A list block's settings, from its opening line (`list title=… done=…`), or the error to show. */
export function parseListSettings(info: string): { settings: ListSettings } | { error: string } {
  const read = readSettingsFrom(LIST_SETTINGS, info);
  if ("error" in read) return read;
  const s = read.settings;
  return {
    settings: {
      title: s.title?.trim() || null,
      done: s.done === "show" || s.done === "hide" ? s.done : "fold",
      add: s.add !== "no",
      sort: s.sort === "name" ? "name" : null,
    },
  };
}

/** A line with a list marker: its indentation, the marker, the box's mark if any, the text. */
const ITEM = /^(\s*)([-*+])[ \t]+(?:\[([ xX])\](?=[ \t]|$))?[ \t]*(.*?)\s*$/;

/** A line of a list block as an item, or null for a blank line (or a marker without text). */
export function parseListLine(line: string): ListItem | null {
  const m = ITEM.exec(line);
  const text = m ? m[4]! : line.trim();
  if (!text) return null;
  return { text, checked: m?.[3] !== undefined && m[3] !== " " };
}

/** The items of a block's body (its lines inside the fences). */
export function parseListItems(body: string): ListItem[] {
  return body.split("\n").flatMap((line) => parseListLine(line) ?? []);
}

/** An item's text as added: one line, spaces collapsed, trimmed, cut to MAX_ITEM_LENGTH. */
export function cleanItemText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_ITEM_LENGTH).trim();
}

/**
 * An item's text without its formatting marks (`**Milk**` → `Milk`), for sorting by name and for
 * finding an item already there: what the reader sees, roughly. Marks are `**`, `__`, `~~`, `==`,
 * backticks, and a `*` or `_` at a word's edge (`snake_case` keeps its `_`); `\*` is a `*`. A link
 * is its text.
 */
export function plainItemText(text: string): string {
  return text
    .replace(/(?<!!)\[\[([^[\]\n]+)\]\]/g, (_, inner: string) => inner.slice(inner.indexOf("|") + 1).trim() || inner.split("|")[0]!.trim())
    .replace(/(?<!!)\[([^[\]\n]+)\]\((?:<[^>\n]*>|[^()\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g, "$1")
    .replace(/<(https?:[^\s<>]+)>/g, "$1")
    .replace(/\*\*|__|~~|==|`/g, "")
    .replace(/(^|[\s(])[*_]+(?=\S)|(?<=[^\s\\])[*_]+(?=$|[\s).,;:!?])/g, "$1")
    .replace(/\\([\\`*_~=])/g, "$1")
    .trim();
}

/** The items in the order a list shows them: open first, then ticked, each as written or by name. */
export function shownOrder(items: readonly ListItem[], sort: ListSettings["sort"]): { open: number[]; done: number[] } {
  const order = items.map((_, i) => i);
  if (sort === "name") order.sort((a, b) => plainItemText(items[a]!.text).localeCompare(plainItemText(items[b]!.text), undefined, { sensitivity: "base", numeric: true }) || a - b);
  return { open: order.filter((i) => !items[i]!.checked), done: order.filter((i) => items[i]!.checked) };
}

/** Whether a fence token is a list block (its info's first word is `list`). */
export function isListFence(info: string): boolean {
  return widgetKind(info) === "list";
}

/**
 * The list blocks that can be changed from view mode, among a note's parsed tokens: fences at
 * the top of the note (level 0, not in a quote or a list item), in order. Their position in this
 * list is the number the renderer and the server call them by.
 */
export function listBlocks(tokens: readonly Token[]): Token[] {
  return tokens.filter((t) => t.type === "fence" && t.level === 0 && isListFence(t.info) && t.map);
}

/** A list block in a note's source: where it is, and its items with their source lines. */
interface Block {
  /** The opening fence's line, from 0. */
  line: number;
  /** The line new items go on: the closing fence's, or the end of the note for a block left open. */
  end: number;
  items: (ListItem & { line: number })[];
}

/**
 * Block `n`, or, when `fence` (its opening line's info, as the client saw it) is given and block
 * `n` has another, the only block with that info: a list block added above it meanwhile does not
 * send a change to the wrong list. Several or none with that info: block `n`, as numbered.
 */
function findBlock(md: Parser, source: string, n: number, fence?: string): Block | null {
  const blocks = listBlocks(md.parse(source, {}));
  let token = blocks[n];
  if (fence !== undefined && token?.info.trim() !== fence.trim()) {
    const same = blocks.filter((b) => b.info.trim() === fence.trim());
    if (same.length === 1) token = same[0];
  }
  if (!token) return null;
  const start = token.map![0];
  // The body's lines: those of its content (which ends with a line break when not empty).
  const count = token.content === "" ? 0 : token.content.replace(/\n$/, "").split("\n").length;
  const lines = source.split("\n");
  const items: Block["items"] = [];
  for (let i = start + 1; i <= start + count; i++) {
    const item = parseListLine((lines[i] ?? "").replace(/\r$/, ""));
    if (item) items.push({ ...item, line: i });
  }
  return { line: start, end: start + 1 + count, items };
}

/** An item removed, to put it back (Undo): its place among the items, and its line as it was. */
export interface RemovedItem {
  at: number;
  line: string;
}

/**
 * A change to a list block, from view mode, an agent or a script.
 * - `add`: a new open item at the end; when an item with that text is there already (any case),
 *   it is unticked instead (ticked) or left alone (open), so it keeps its place.
 * - `check`, `uncheck`, `remove`: the item at `item` (its place among the block's items, from 0)
 *   with that `text`; if the item there has other text, the first with that text.
 * - `move`: the item at `item` (with `text`) put just before the item at `to` (with `toText`), or
 *   just after it with `after`, its line moved in the file (the lines between, blank ones too, stay).
 * - `edit`: the item at `item` (with `text`) given the text `newText` (cleaned as an added one),
 *   its marker and box kept.
 * - `clear`: ticked items removed; `reset`: ticked items unticked. With `seen`, only those items
 *   (the ticked ones the reader saw), so an item ticked elsewhere meanwhile stays as it is.
 * - `restore`: lines removed by `remove` or `clear` put back at their places (Undo), each unless
 *   that item is at its place already.
 *
 * Each can be made twice to the same effect: `check` sets the box rather than toggling it, an
 * item already gone is not removed again, an edit already made is not made again.
 */
export type ListOp =
  | { op: "add"; text: string }
  | { op: "check" | "uncheck" | "remove"; item: number; text: string }
  | { op: "move"; item: number; text: string; to: number; toText: string; after: boolean }
  | { op: "edit"; item: number; text: string; newText: string }
  | { op: "clear" | "reset"; seen?: SeenItem[] }
  | { op: "restore"; items: RemovedItem[] };

/** An item as the reader saw it: its place among the block's items and its text. */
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
    case "uncheck":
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
      const ok = items.every((r) => r && typeof r === "object" && Number.isSafeInteger(r.at) && r.at >= 0 && typeof r.line === "string" && !/[\r\n]/.test(r.line) && parseListLine(r.line));
      return ok ? { op: "restore", items: items.map((r: RemovedItem) => ({ at: r.at, line: r.line })) } : null;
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

/**
 * A note's source with a change made to its list block number `block` (listBlocks; `fence`, its
 * opening line's info, finds it if blocks were added above: findBlock): only the lines of the
 * items concerned change, written as they were but for the box, and new lines take the marker
 * and indentation of the block's last item (`*` in an empty block), and the note's line endings. `not_found` when there
 * is no such block; an item not in it any more changes nothing, with `gone`.
 */
export function applyListOp(md: Parser, source: string, block: number, op: ListOp, fence?: string): ListOpResult {
  const found = findBlock(md, source, block, fence);
  if (!found) return { ok: false, error: "not_found" };
  const lines = source.split("\n");
  const crlf = /\r\n/.test(source);
  const eol = (text: string) => (crlf ? text + "\r" : text);
  const bare = (i: number) => lines[i]!.replace(/\r$/, "");
  const last = found.items.at(-1);
  const lastMatch = last ? ITEM.exec(bare(last.line)) : null;
  const indent = lastMatch?.[1] ?? "";
  const marker = lastMatch?.[2] ?? "*";
  /** An item's line with its box set: only the mark changes when it has a box. */
  const ticked = (i: number, checked: boolean) => {
    const text = bare(i);
    const m = ITEM.exec(text);
    if (m?.[3] !== undefined) {
      const at = text.indexOf("[", m[1]!.length + 1) + 1;
      return text.slice(0, at) + (checked ? "x" : " ") + text.slice(at + 1);
    }
    return `${m ? m[1]! : indent}${m ? m[2]! : marker} [${checked ? "x" : " "}] ${m ? m[4]! : text.trim()}`;
  };
  const set = (i: number, text: string) => (lines[i] = eol(text));
  /** Takes item lines out, last first, so the lines before them keep their numbers. */
  const remove = (picked: number[]): RemovedItem[] => {
    const removed = picked.map((at) => ({ at, line: bare(found.items[at]!.line) }));
    for (const at of [...picked].sort((a, b) => b - a)) lines.splice(found.items[at]!.line, 1);
    return removed;
  };
  /**
   * Puts lines in at `line`. Past the last line (a block left open in a note without a final line
   * break), they follow it, and the note still ends without one.
   */
  const insert = (line: number, texts: string[]) => {
    if (line >= lines.length) {
      const lastLine = lines.length - 1;
      if (crlf && !lines[lastLine]!.endsWith("\r")) lines[lastLine] += "\r";
      lines.push(...texts.map((t, i) => (i === texts.length - 1 ? t : eol(t))));
    } else lines.splice(line, 0, ...texts.map(eol));
  };

  /** An item by its place, when its text is still there, else the first with that text; -1 when gone. */
  const find = (item: number, text: string) => (found.items[item]?.text === text ? item : found.items.findIndex((it) => it.text === text));
  const gone: ListOpResult = { ok: true, content: source, gone: true };
  /** The items seen (`seen`), found as they are now and ticked, or every ticked one without it. */
  const tickedItems = (seen: SeenItem[] | undefined) =>
    seen
      ? [...new Set(seen.map((s) => find(s.item, s.text)))].filter((at) => at >= 0 && found.items[at]!.checked)
      : found.items.flatMap((it, i) => (it.checked ? [i] : []));

  switch (op.op) {
    case "add": {
      const text = cleanItemText(op.text);
      const same = found.items.find((it) => plainItemText(it.text).toLowerCase() === plainItemText(text).toLowerCase());
      if (same) {
        if (same.checked) set(same.line, ticked(same.line, false));
        return { ok: true, content: lines.join("\n"), existing: true };
      }
      insert(found.end, [`${indent}${marker} [ ] ${text}`]);
      return { ok: true, content: lines.join("\n") };
    }
    case "move": {
      const from = find(op.item, op.text);
      const to = find(op.to, op.toText);
      if (from < 0 || to < 0) return gone;
      if (from === to) return { ok: true, content: source };
      const fromLine = found.items[from]!.line;
      const [moved] = lines.splice(fromLine, 1);
      // The target's line, one less when the moved line was above it.
      let toLine = found.items[to]!.line - (fromLine < found.items[to]!.line ? 1 : 0);
      if (op.after) toLine++;
      lines.splice(toLine, 0, moved!);
      return { ok: true, content: lines.join("\n") };
    }
    case "edit": {
      const text = cleanItemText(op.newText);
      const at = find(op.item, op.text);
      // Made already (sent again, or replayed): the new text is where the item was.
      if (at < 0) return found.items[op.item]?.text === text ? { ok: true, content: source } : gone;
      if (!text || text === found.items[at]!.text) return { ok: true, content: source };
      const line = found.items[at]!.line;
      // Everything before the text (indentation, marker, box) stays as written.
      const was = bare(line).trimEnd();
      set(line, was.slice(0, was.length - found.items[at]!.text.length) + text);
      return { ok: true, content: lines.join("\n") };
    }
    case "check":
    case "uncheck":
    case "remove": {
      const at = find(op.item, op.text);
      if (at < 0) return gone;
      if (op.op === "remove") {
        const removed = remove([at]);
        return { ok: true, content: lines.join("\n"), removed };
      }
      const line = found.items[at]!.line;
      set(line, ticked(line, op.op === "check"));
      return { ok: true, content: lines.join("\n") };
    }
    case "clear": {
      const removed = remove(tickedItems(op.seen).sort((a, b) => a - b));
      return { ok: true, content: lines.join("\n"), removed };
    }
    case "reset": {
      for (const at of tickedItems(op.seen)) set(found.items[at]!.line, ticked(found.items[at]!.line, false));
      return { ok: true, content: lines.join("\n") };
    }
    case "restore": {
      // Each at its place among the items as they are by then, the first places first, so
      // the items put back before it count.
      for (const r of [...op.items].sort((a, b) => a.at - b.at)) {
        const now = findBlock(md, lines.join("\n"), block, fence);
        if (!now) break;
        // Put back already (Undo sent again): the same item at its place.
        const back = parseListLine(r.line)!;
        const there = now.items[r.at];
        if (there && there.text === back.text && there.checked === back.checked) continue;
        insert(there?.line ?? now.end, [r.line]);
      }
      return { ok: true, content: lines.join("\n") };
    }
  }
}

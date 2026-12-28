/**
 * Edits behind the formatting toolbars (Requirements: 33) and the editor's keyboard
 * shortcuts (bold, italic, code, highlight, link, heading, quote, lists, code blocks). Pure functions from an editor
 * state to a transaction, so they are tested without a browser (editor-commands.test.ts).
 */
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { ChangeSet, EditorSelection, StateField, type SelectionRange, type EditorState, type Text, Transaction, type TransactionSpec } from "@codemirror/state";

/** A task item: optional indent and blockquote, a list marker, `[ ]`, `[x]`, `[/]` or `[-]`. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[[ xX/-]\] ?/;
/** A list item that is not a task. */
const LIST_ITEM = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)/;
/** Leading indent and blockquote markers. */
const PREFIX = /^(\s*(?:>\s*)*)/;

/**
 * The marker the toolbar writes for a new bulleted item or task (the user's choice: `*`, not `-`).
 * Items already written keep theirs.
 */
export const BULLET = "*";

/**
 * Makes each selected line a task, or a task back into a plain list item: `text` becomes
 * `* [ ] text`, `- text` becomes `- [ ] text` (keeping its marker), and `- [ ] text` becomes `- text`.
 */
export function toggleTask(state: EditorState): TransactionSpec {
  const changes: { from: number; to?: number; insert?: string }[] = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; pos <= range.to; ) {
      const line = state.doc.lineAt(pos);
      if (!seen.has(line.number)) {
        seen.add(line.number);
        const task = TASK.exec(line.text);
        const item = LIST_ITEM.exec(line.text);
        if (task) changes.push({ from: line.from + task[1]!.length, to: line.from + task[0].length });
        else if (item) changes.push({ from: line.from + item[1]!.length, insert: "[ ] " });
        else changes.push({ from: line.from + PREFIX.exec(line.text)![1]!.length, insert: `${BULLET} [ ] ` });
      }
      pos = line.to + 1;
    }
  }
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input" };
}

/** Wraps the selection in `[[…]]`, or inserts `[[]]` with the cursor inside. */
export function insertWikilink(state: EditorState): TransactionSpec {
  return {
    ...state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to);
      const insert = `[[${text}]]`;
      const cursor = text ? range.from + insert.length : range.from + 2;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(cursor) };
    }),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** A space before an insertion when it would otherwise stick to the previous word. */
function spaceBefore(state: EditorState, pos: number): string {
  const before = state.sliceDoc(Math.max(0, pos - 1), pos);
  return before && !/\s/.test(before) ? " " : "";
}

/** Inserts `#` to start a tag, replacing the selection. */
export function insertTag(state: EditorState): TransactionSpec {
  return {
    ...state.changeByRange((range) => {
      const insert = spaceBefore(state, range.from) + "#";
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) };
    }),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** Today's date as YYYY-MM-DD, in local time. */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Inserts `[due: <date>]` with the date selected, so typing replaces it. */
export function insertDue(state: EditorState, date = today()): TransactionSpec {
  return insertAttribute(state, "due", date);
}

/** Inserts `[repeat: weekly]` (what the Repeat dialog starts from too) with the rule selected, so typing replaces it. */
export function insertRepeat(state: EditorState): TransactionSpec {
  return insertAttribute(state, "repeat", "weekly");
}

/** Inserts `[name: value]` with the value selected. */
function insertAttribute(state: EditorState, name: string, value: string): TransactionSpec {
  return {
    ...state.changeByRange((range) => {
      const prefix = `${spaceBefore(state, range.from)}[${name}: `;
      const insert = `${prefix}${value}]`;
      const start = range.from + prefix.length;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(start, start + value.length) };
    }),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** How many `char`s run back from `pos`, and forward from `end`. */
function runs(state: EditorState, char: string, pos: number, end: number): [before: number, after: number] {
  let before = 0;
  while (pos - before > 0 && state.sliceDoc(pos - before - 1, pos - before) === char) before++;
  let after = 0;
  while (end + after < state.doc.length && state.sliceDoc(end + after, end + after + 1) === char) after++;
  return [before, after];
}

/**
 * Bold (`**`), italic (`*`), inline code (`` ` ``), strikethrough (`~~`) or highlight (`==`), for
 * Mod+B, Mod+I, Mod+E, Mod+Shift+X and the phone toolbar: wraps the
 * selection in the marker, or, when it is already wrapped (the markers right around it), unwraps
 * it. With no selection, inserts a pair of markers with the cursor between them, or steps out of
 * an empty pair. `*` and `**` are told apart by counting the stars around the selection, so
 * italic inside bold (`***`) works both ways.
 */
export function toggleWrap(state: EditorState, marker: "**" | "*" | "`" | "~~" | "=="): TransactionSpec {
  const char = marker[0]!;
  const n = marker.length;
  const wrapped = (before: number, after: number) => {
    const run = Math.min(before, after);
    if (char !== "*") return run >= n;
    return n === 1 ? run === 1 || run >= 3 : run >= 2;
  };
  return {
    ...state.changeByRange((range) => {
      const [before, after] = runs(state, char, range.from, range.to);
      if (wrapped(before, after)) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        };
      }
      const text = state.sliceDoc(range.from, range.to);
      return {
        changes: { from: range.from, to: range.to, insert: marker + text + marker },
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    }),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/**
 * A Markdown link, for Mod+K: the selected text becomes `[text]()` with the cursor in the
 * parentheses, for the address; a selected address becomes `[](address)` with the cursor in the
 * brackets, for the text; nothing selected inserts `[]()` with the cursor in the brackets.
 */
export function insertLink(state: EditorState): TransactionSpec {
  return {
    ...state.changeByRange((range) => {
      const text = state.sliceDoc(range.from, range.to);
      const isUrl = /^[a-z][a-z0-9+.-]*:\S+$/i.test(text);
      const insert = isUrl ? `[](${text})` : `[${text}]()`;
      const cursor = text && !isUrl ? range.from + text.length + 3 : range.from + 1;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(cursor) };
    }),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/** The selected lines, each once, in order. */
function selectedLines(state: EditorState) {
  const lines = new Map<number, ReturnType<EditorState["doc"]["lineAt"]>>();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; pos <= range.to; ) {
      const line = state.doc.lineAt(pos);
      lines.set(line.number, line);
      pos = line.to + 1;
    }
  }
  return [...lines.values()].sort((a, b) => a.number - b.number);
}

/** A heading's marker, after optional blockquote markers: `# ` to `###### `. */
const HEADING = /^((?:\s*>)*\s*)(#{1,6})(?:[ \t]+|$)/;

/**
 * Steps the line with the cursor through the heading levels, as the toolbar's heading button:
 * text becomes `# text`, then `## text`, `### text`, and back to text (from any deeper level too).
 * Each line of a selection steps from the first line's level, so they stay alike.
 */
export function cycleHeading(state: EditorState): TransactionSpec {
  const lines = selectedLines(state);
  const first = HEADING.exec(lines[0]!.text);
  const level = first ? first[2]!.length : 0;
  const next = level >= 3 ? 0 : level + 1;
  const changes = lines.map((line) => {
    const heading = HEADING.exec(line.text);
    const start = line.from + (heading ? heading[1]!.length : /^((?:\s*>)*\s*)/.exec(line.text)![1]!.length);
    const end = heading ? line.from + heading[0].length : start;
    return { from: start, to: end, insert: next ? "#".repeat(next) + " " : "" };
  });
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input" };
}

/**
 * Quotes the selected lines (`> ` in front), or, when all of them are quoted already, takes one
 * level of quoting away.
 */
export function toggleQuote(state: EditorState): TransactionSpec {
  const lines = selectedLines(state);
  const quoted = /^(\s*)> ?/;
  const unquote = lines.every((line) => quoted.test(line.text));
  const changes = lines.map((line) => {
    const match = quoted.exec(line.text);
    if (unquote && match) return { from: line.from + match[1]!.length, to: line.from + match[0].length };
    return { from: line.from, insert: "> " };
  });
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input" };
}

/** A list item's parts: indent and quoting, the marker (`-`, `*`, `+`, `1.`, `1)`), the spaces after it. */
const ITEM = /^(\s*(?:>\s*)*)([-*+]|\d+[.)])(\s+)/;

/** A line's quoting, the spaces after it, then a list marker and the spaces after that, if any. */
const NEST = /^((?:[ \t]*>[ \t]?)*)( *)(?:([-*+]|\d{1,9}[.)])( +|$))?/;

/** A line's parts, for nesting list items: its quoting, indentation and list marker. */
export function nestLine(text: string) {
  const m = NEST.exec(text)!;
  const marker = m[3];
  return {
    quote: m[1]!,
    indent: m[2]!.length,
    marker,
    /** Numbered items are one list while they share `.` or `)`; bullets, while they share theirs. */
    kind: marker && (/^\d/.test(marker) ? marker.slice(-1) : marker),
    /** The column of the item's text: where an item nests under it. */
    content: m[2]!.length + (marker?.length ?? 0) + Math.max(1, m[4]?.length ?? 0),
    blank: !/\S/.test(text.slice(m[1]!.length)),
    tab: text[m[0].length] === "\t",
  };
}

/**
 * The lines of the items in the same list as the item on line `n`: at its indent, with its
 * quoting and kind of marker. A list ends at a blank line (two lists, as in view mode:
 * markdown-parse.ts), an item less indented or of another kind; deeper lines are its items'.
 */
export function listOf(lines: string[], n: number): number[] {
  const at = nestLine(lines[n]!);
  const items = [n];
  for (const step of [-1, 1]) {
    for (let i = n + step; i >= 0 && i < lines.length; i += step) {
      const line = nestLine(lines[i]!);
      if (line.blank || line.quote !== at.quote) break;
      if (!line.marker || line.indent > at.indent) continue;
      if (line.indent < at.indent || line.kind !== at.kind) break;
      if (step < 0) items.unshift(i);
      else items.push(i);
    }
  }
  return items;
}

/**
 * Numbers the items of a numbered list from `start`. When a number gets wider or narrower
 * (9 to 10), the lines nested under its item move with its text, so they stay nested.
 */
export function renumber(lines: string[], items: number[], start: number): void {
  items.forEach((n, k) => {
    const line = nestLine(lines[n]!);
    const from = line.quote.length + line.indent;
    const old = line.marker!.slice(0, -1);
    const number = String(start + k);
    if (number === old) return;
    lines[n] = lines[n]!.slice(0, from) + number + lines[n]!.slice(from + old.length);
    const shift = number.length - old.length;
    if (!shift) return;
    for (let i = n + 1; i < lines.length; i++) {
      const below = nestLine(lines[i]!);
      if (below.blank) continue;
      if (below.quote !== line.quote || below.indent <= line.indent) break;
      const at = below.quote.length;
      lines[i] = lines[i]!.slice(0, at) + " ".repeat(Math.max(0, below.indent + shift)) + lines[i]!.slice(at + below.indent);
    }
  });
}

/** Each line of `lines` that differs from `old` (the lines of `doc`), as the smallest change: the cursor stays with the text around it. */
export function lineChanges(doc: Text, old: string[], lines: string[]): { from: number; to: number; insert: string }[] {
  const changes: { from: number; to: number; insert: string }[] = [];
  lines.forEach((text, n) => {
    const was = old[n]!;
    if (text === was) return;
    let head = 0;
    while (head < text.length && head < was.length && text[head] === was[head]) head++;
    let tail = 0;
    while (tail < text.length - head && tail < was.length - head && text[text.length - 1 - tail] === was[was.length - 1 - tail]) tail++;
    const from = doc.line(n + 1).from;
    changes.push({ from: from + head, to: from + was.length - tail, insert: text.slice(head, text.length - tail) });
  });
  return changes;
}

/**
 * Tab and Shift+Tab, and the toolbar's indent and outdent, on list items: an item nests under
 * the item above it at its text's column, as Markdown needs (3 spaces under `1. `, 2 under
 * `* `), not by a fixed 2 spaces, which leave a bulleted item under a numbered one outside it,
 * breaking the numbered list in two. Outdenting puts an item back at its parent's column. Other
 * lines selected with the items move by as much as the item above them. Numbered lists that
 * items leave or join are numbered again: a new nested list from 1, the others from their own
 * first number. Returns null when a line is not one it can place (not a list item, tabs, the
 * first item of a list), for CodeMirror's own indentMore and indentLess.
 */
export function nestList(state: EditorState, deeper: boolean): TransactionSpec | null {
  const doc = state.doc;
  const old: string[] = [];
  for (let n = 1; n <= doc.lines; n++) old.push(doc.line(n).text);
  /** The column an item at line `n` (0-based) moves to, or null. */
  const target = (n: number): number | null => {
    const line = nestLine(old[n]!);
    for (let up = n - 1; up >= 0; up--) {
      const above = nestLine(old[up]!);
      if (above.blank) continue;
      if (above.quote !== line.quote) return null;
      if (!above.marker) continue;
      if (deeper ? above.indent === line.indent : above.indent < line.indent) return deeper ? above.content : above.indent;
      if (above.indent < line.indent) return null;
    }
    return null;
  };
  const lines = [...old];
  const moved = new Set<number>();
  for (const range of state.selection.ranges) {
    let delta: number | null = null;
    for (let n = doc.lineAt(range.from).number - 1; n < doc.lineAt(range.to).number; n++) {
      if (lines[n] !== old[n] || moved.has(n)) continue;
      const line = nestLine(old[n]!);
      if (line.tab) return null;
      if (line.blank) continue;
      let to: number;
      if (line.marker) {
        const column = target(n);
        if (column === null) return null;
        delta = column - line.indent;
        to = column;
        moved.add(n);
      } else if (delta === null) return null;
      else to = Math.max(0, line.indent + delta);
      lines[n] = line.quote + " ".repeat(to) + old[n]!.slice(line.quote.length + line.indent);
    }
  }
  // The numbered lists the moved items join, and those they leave (by their items that stay).
  const lists = new Map<number, number[]>();
  const add = (n: number) => {
    const items = listOf(lines, n);
    if (/^\d/.test(nestLine(lines[n]!).marker ?? "")) lists.set(items[0]!, items);
  };
  for (const n of moved) {
    add(n);
    for (const stays of listOf(old, n)) if (!moved.has(stays)) add(stays);
  }
  for (const [first, items] of lists) {
    const start = moved.has(first) ? 1 : Number(nestLine(old[listOf(old, first)[0]!]!).marker!.slice(0, -1));
    renumber(lines, items, start);
  }
  const changes = lineChanges(doc, old, lines);
  if (!changes.length) return null;
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input.indent" };
}

/**
 * The first item of a numbered list emptied by deleting its text and number (selected and deleted,
 * or Backspace, at once or a character at a time), which leaves a line that is no longer an item
 * between the heading or text above and the rest of the list: where that line is, and the number
 * the list started with. The rest is a list of its own then, starting at 2; when that line,
 * emptied, is deleted too, renumberAfterDelete numbers it from this number instead. Forgotten at
 * any edit that is not a delete (typing, pasting, Undo), once the line is gone, or when it is an
 * item again.
 */
export const emptiedFirstItem = StateField.define<{ pos: number; start: number } | null>({
  create: () => null,
  update(value, tr) {
    if (!tr.docChanged) return value;
    if (!tr.isUserEvent("delete")) return null;
    const before = tr.startState.doc;
    const after = tr.newDoc;
    let found: { pos: number; start: number } | null = null;
    tr.changes.iterChangedRanges((_fromA, _toA, fromB) => {
      const line = after.lineAt(fromB);
      if (numberedItem(line.text)) return;
      const old = before.lineAt(tr.changes.invertedDesc.mapPos(line.from, -1));
      const oldLines = docLines(before);
      const n = old.number - 1;
      if (!numberedItem(old.text)) return;
      const items = listOf(oldLines, n);
      const number = (i: number) => Number(nestLine(oldLines[i]!).marker!.slice(0, -1));
      // Its list's first item, with others after it, numbered in sequence.
      if (items[0] !== n || items.length < 2 || !items.every((i, k) => number(i) === number(n) + k)) return;
      found = { pos: line.from, start: number(n) };
    });
    if (found) return found;
    if (!value || emptiedLineRemoved(tr, value) !== null) return null;
    const pos = tr.changes.mapPos(value.pos, -1);
    const line = after.lineAt(pos);
    // An item again: forgotten.
    return line.from === pos && !numberedItem(line.text) ? { pos, start: value.start } : null;
  },
});

/** Whether a line is an item of a numbered list (`1.` or `1)`). */
function numberedItem(text: string): boolean {
  return /^\d/.test(nestLine(text).marker ?? "");
}

/**
 * The line number (in the document before `tr`) of the emptied first item `emptied`, when `tr`
 * removes that line: the line now above the list that followed it was above it too. Else null.
 */
function emptiedLineRemoved(tr: Transaction, emptied: { pos: number }): number | null {
  const before = tr.startState.doc;
  const after = tr.newDoc;
  if (emptied.pos > before.length) return null;
  const line = before.lineAt(emptied.pos);
  if (line.from !== emptied.pos || line.text.trim() !== "" || line.number === before.lines) return null;
  const n = after.lineAt(tr.changes.mapPos(before.line(line.number + 1).from, 1)).number;
  const above = n === 1 ? 0 : before.lineAt(tr.changes.invertedDesc.mapPos(after.line(n - 1).from, -1)).number;
  return above < line.number ? line.number : null;
}

/**
 * After an edit that deletes lines (a selection deleted or cut, a line deleted): the numbered list
 * it left is numbered again when it was numbered in sequence before, from the number it started
 * with, so removing an item that is not the last leaves no gap (1, 2, 4 becomes 1, 2, 3). A list
 * that was not in sequence (every item `1.`, or numbers chosen by hand) keeps its numbers.
 * Returns the extra change, to apply after the transaction's own, or null when there is none.
 */
export function renumberAfterDelete(tr: Transaction): TransactionSpec | null {
  if (!tr.docChanged || !tr.isUserEvent("delete")) return null;
  const before = tr.startState.doc;
  const after = tr.newDoc;
  if (after.lines >= before.lines) return null;
  const oldLines = docLines(before);
  const lines = docLines(after);
  const numbered = (text: string) => /^\d/.test(nestLine(text).marker ?? "");
  const number = (text: string) => Number(nestLine(text).marker!.slice(0, -1));
  const start = new Set<number>();
  // A list's first item emptied before (emptiedFirstItem), its line deleted now: the list that
  // followed it (from the old line after it) starts again from that item's number.
  // (Line numbers from 1, so the emptied line's number is the 0-based index of the line after it.)
  const emptied = tr.startState.field(emptiedFirstItem, false);
  const removed = emptied ? emptiedLineRemoved(tr, emptied) : null;
  const restart = emptied && removed !== null ? { line: removed, start: emptied.start } : null;
  /**
   * Numbers again the list of the item on line `n` of the new text, if each item was in a list in
   * sequence before the edit, from the number that list started with. Lists can join: an empty
   * line between two removed, the items below it are the first list's now, not a list of their own.
   */
  const fix = (n: number) => {
    const items = listOf(lines, n);
    let first: number | undefined;
    for (const item of items) {
      // The same item before the edit, and the list it was in.
      const was = before.lineAt(tr.changes.invertedDesc.mapPos(after.line(item + 1).from, 1)).number - 1;
      if (!numbered(oldLines[was]!)) return;
      const old = listOf(oldLines, was);
      const from = number(oldLines[old[0]!]!);
      if (!old.every((o, i) => number(oldLines[o]!) === from + i)) return;
      first ??= restart && old[0] === restart.line ? restart.start : from;
    }
    if (first === undefined || start.has(items[0]!)) return;
    if (items.every((o, i) => numbered(lines[o]!) && number(lines[o]!) === first! + i)) return;
    start.add(items[0]!);
    renumber(lines, items, first);
  };
  // The lines around each change: the one it ends on, and the neighbours. All of them, not the
  // first that is numbered: an item deleted just below a sub-item leaves that sub-item on the
  // changed line, and its own list is not the one with the gap (the next line's is).
  tr.changes.iterChangedRanges((_fromA, _toA, fromB) => {
    const at = after.lineAt(fromB).number - 1;
    for (const n of [at, at + 1, at - 1]) if (n >= 0 && n < lines.length && numbered(lines[n]!)) fix(n);
  });
  const changes = lineChanges(after, docLines(after), lines);
  return changes.length ? { changes, sequential: true } : null;
}

/**
 * After an edit that splits a numbered list in two (Enter twice in it, which leaves an empty line,
 * or Enter at the start of an item): a blank line right above an item, where view mode splits a
 * list (markdown-parse.ts). The lower list is a list of its own then, so it is numbered again from 1 (3, 4 becomes
 * 1, 2). Only when the list was numbered in sequence before, as renumberAfterDelete; a list
 * joined again is numbered on from the first by renumberAfterDelete. Not for Undo and Redo,
 * which bring back the numbers as they were. Returns the extra change, or null.
 */
export function renumberAfterSplit(tr: Transaction): TransactionSpec | null {
  if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo") || !tr.annotation(Transaction.userEvent)) return null;
  const before = tr.startState.doc;
  const after = tr.newDoc;
  const oldLines = docLines(before);
  const lines = docLines(after);
  const number = (text: string) => Number(nestLine(text).marker!.slice(0, -1));
  /** An item's text after its number: the same item before and after the edit when equal. */
  const body = (text: string) => {
    const line = nestLine(text);
    return text.slice(line.quote.length + line.indent + line.marker!.length);
  };
  /** The line (0-based) of the old document that line `n` of the new one was. */
  const oldLine = (n: number) => before.lineAt(tr.changes.invertedDesc.mapPos(after.line(n + 1).from, 1)).number - 1;
  /** The line (0-based) of the new document that line `o` of the old one is now. */
  const newLine = (o: number) => after.lineAt(tr.changes.mapPos(before.line(o + 1).from, 1)).number - 1;
  const done = new Set<number>();
  const split = (n: number) => {
    const items = listOf(lines, n);
    const first = items[0]!;
    if (done.has(first)) return;
    done.add(first);
    // Split as view mode splits lists: at a blank line right above an item (markdown-parse.ts).
    if (first === 0 || !nestLine(lines[first - 1]!).blank) return;
    // The list's first item, the same item as before the edit, was not its list's first then.
    const o = oldLine(first);
    if (!numberedItem(oldLines[o]!) || body(oldLines[o]!) !== body(lines[first]!)) return;
    const old = listOf(oldLines, o);
    const k = old.indexOf(o);
    if (k < 1) return;
    // An item above it then is still there, above it, in another list now: the nearest one left
    // (Enter twice removes the empty item that was just above it).
    const kept = old
      .slice(0, k)
      .reverse()
      .map((i) => ({ i, p: newLine(i) }))
      .find(({ i, p }) => p < first && numberedItem(lines[p]!) && body(lines[p]!) === body(oldLines[i]!));
    if (!kept || listOf(lines, kept.p).includes(first)) return;
    // Numbered in sequence before, and its part still in sequence: numbers chosen by hand stay.
    const from = number(oldLines[old[0]!]!);
    if (!old.every((i, j) => number(oldLines[i]!) === from + j)) return;
    const at = number(lines[first]!);
    if (at === 1 || !items.every((i, j) => number(lines[i]!) === at + j)) return;
    renumber(lines, items, 1);
  };
  tr.changes.iterChangedRanges((_fromA, _toA, _fromB, toB) => {
    // The first item after the change, past the empty lines it left: the lower list's first.
    const n = after.lineAt(toB).number - 1;
    for (let i = n; i < Math.min(lines.length, n + 3); i++) {
      if (nestLine(lines[i]!).blank) continue;
      if (numberedItem(lines[i]!)) split(i);
      break;
    }
    if (n < lines.length && numberedItem(lines[n]!)) split(n);
  });
  const changes = lineChanges(after, docLines(after), lines);
  return changes.length ? { changes, sequential: true } : null;
}

/** The lines of a document, as plain strings. */
export function docLines(doc: Text): string[] {
  const lines: string[] = [];
  for (let n = 1; n <= doc.lines; n++) lines.push(doc.line(n).text);
  return lines;
}

/**
 * The last line (0-based) of the item starting on line `n`: up to the line before its next
 * sibling (`siblings`, listOf), or for the last one, the lines that still belong to it: deeper
 * ones (sub-items, continued paragraphs, a blank line between them) and lines run on from its
 * text, not a heading or a fence; never the blank lines after it.
 */
function itemEnd(lines: string[], n: number, siblings: number[]): number {
  const next = siblings.find((s) => s > n);
  if (next !== undefined) return next - 1;
  const at = nestLine(lines[n]!);
  let end = n;
  for (let i = n + 1; i < lines.length; i++) {
    const line = nestLine(lines[i]!);
    if (line.quote.trimEnd() !== at.quote.trimEnd()) break;
    if (line.blank) continue;
    const deeper = line.indent > at.indent;
    // A blank line ends the item unless a deeper line follows; without one, an unindented line runs on its text.
    if (!deeper && (i > end + 1 || line.marker || /^\s*(?:>\s*)*(?:#{1,6}(?:\s|$)|```|~~~)/.test(lines[i]!))) break;
    end = i;
  }
  return end;
}

/**
 * Alt+↑/↓ (Move up and Move down, no longer in the toolbar): the list item the cursor is in, with its
 * sub-items and the lines under it, changes places with the item above or below it at the same
 * level, in the same list (listOf: never across a blank line that splits two lists, nor out to
 * another level, which Indent and Outdent do). Selected items move together. A numbered list is
 * numbered again from its first number. The cursor stays on the same text. Does nothing at the
 * first or last item (but takes the key); null outside a list item, for CodeMirror's line move.
 */
export function moveItem(state: EditorState, up: boolean): TransactionSpec | null {
  const doc = state.doc;
  const lines: string[] = [];
  for (let n = 1; n <= doc.lines; n++) lines.push(doc.line(n).text);
  const { from, to } = state.selection.main;
  const first = doc.lineAt(from).number - 1;
  // A selection ending at the start of a line does not take that line.
  const last = Math.max(first, doc.lineAt(to).number - 1 - (to > from && doc.lineAt(to).from === to ? 1 : 0));
  /** The item holding line `n`: the nearest item above (or on) it whose lines reach it. */
  const owner = (n: number): number | null => {
    for (let i = n; i >= 0; i--) {
      if (nestLine(lines[i]!).marker && !nestLine(lines[i]!).blank && itemEnd(lines, i, listOf(lines, i)) >= n) return i;
    }
    return null;
  };
  const item = owner(first);
  if (item === null) return null;
  const siblings = listOf(lines, item);
  // The selected items: from the cursor's to the last one the selection reaches.
  const chosen = siblings.filter((s) => s >= item && s <= last);
  const top = chosen[0]!;
  const bottom = itemEnd(lines, chosen.at(-1)!, siblings);
  const k = siblings.indexOf(top);
  const other = up ? siblings[k - 1] : siblings[k + chosen.length];
  if (other === undefined) return {};
  const [start, end] = up ? [other, bottom] : [top, itemEnd(lines, other, siblings)];
  const moved = lines.slice(top, bottom + 1);
  const neighbour = up ? lines.slice(other, top) : lines.slice(bottom + 1, end + 1);
  const next = [...lines.slice(0, start), ...(up ? [...moved, ...neighbour] : [...neighbour, ...moved]), ...lines.slice(end + 1)];
  // Numbered again from the list's first number, the items now in their new order; a list not
  // numbered in sequence (every item `1.`) keeps its numbers as written.
  const number = (n: number) => Number(nestLine(lines[n]!).marker!.slice(0, -1));
  if (/^\d/.test(nestLine(lines[top]!).marker!) && siblings.every((s, i) => number(s) === number(siblings[0]!) + i)) {
    renumber(next, listOf(next, start), number(siblings[0]!));
  }
  // Where a position goes: its line moved by the other block's height, the same distance from
  // its end (renumbering changes only the start of a line).
  const shift = (up ? -1 : 1) * neighbour.length;
  const map = (pos: number) => {
    const line = doc.lineAt(pos);
    const n = line.number - 1;
    const to = n >= top && n <= bottom ? n + shift : n;
    return lineStart(next, to) + Math.max(0, next[to]!.length - (line.to - pos));
  };
  const range = { from: doc.line(start + 1).from, to: doc.line(end + 1).to };
  const insert = next.slice(start, start + (end - start + 1)).join(state.lineBreak);
  return {
    changes: { ...range, insert },
    selection: EditorSelection.range(map(state.selection.main.anchor), map(state.selection.main.head)),
    scrollIntoView: true,
    userEvent: "move.line",
  };
}

/** Where line `n` (0-based) of `lines` starts, joined by line breaks of one character. */
function lineStart(lines: string[], n: number): number {
  let at = 0;
  for (let i = 0; i < n; i++) at += lines[i]!.length + 1;
  return at;
}

/** A line's text up to the start of an item's text: quoting, the marker, a task box, and the spaces. */
const ITEM_START =/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+(?:\[[ xX/-]\]\s+)?$/;

/**
 * Enter: CodeMirror's list continuation (insertNewlineContinueMarkup). At the start of an item's
 * text, it inserts the new item above, but leaves that one's marker without the space after it
 * (`*`, `2.`, `* [ ]`): this puts the space back, so typing there writes the item's text.
 * Before an item's marker, in its indentation, an empty line goes above the item, which stays as
 * it is: CodeMirror's continuation there numbered the list around it on (2 became 3). The list
 * split there is numbered again by renumberAfterSplit.
 */
export function continueList(state: EditorState): TransactionSpec | null {
  const ranges = state.selection.ranges;
  const beforeMarker = (range: SelectionRange) => {
    const line = state.doc.lineAt(range.head);
    const item = nestLine(line.text);
    return range.empty && item.marker !== undefined && !item.blank && range.head - line.from <= item.quote.length + item.indent && range.head - line.from >= item.quote.trimEnd().length;
  };
  if (ranges.some((r) => r.head - state.doc.lineAt(r.head).from > 0) && ranges.every(beforeMarker)) {
    const changes = state.changes(
      ranges.map((r) => {
        const line = state.doc.lineAt(r.head);
        return { from: line.from, insert: `${nestLine(line.text).quote.trimEnd()}\n` };
      }),
    );
    return { changes, selection: state.selection.map(changes, 1), scrollIntoView: true, userEvent: "input" };
  }
  const done: Transaction[] = [];
  if (!insertNewlineContinueMarkup({ state, dispatch: (tr) => done.push(tr) }) || !done[0]) return null;
  const tr = done[0];
  const spaces: { from: number; insert: string }[] = [];
  for (const range of state.selection.ranges) {
    const line = state.doc.lineAt(range.head);
    const at = range.head - line.from;
    if (!range.empty || !ITEM_START.test(line.text.slice(0, at)) || !line.text.slice(at).trim()) continue;
    const left = tr.newDoc.lineAt(tr.changes.mapPos(line.from, -1));
    if (!/\s$/.test(left.text)) spaces.push({ from: left.to, insert: " " });
  }
  if (!spaces.length) return tr;
  const extra = ChangeSet.of(spaces, tr.newDoc.length);
  return { changes: tr.changes.compose(extra), selection: tr.newSelection.map(extra), scrollIntoView: true, userEvent: "input" };
}

/**
 * Makes the selected lines a bulleted (`*`, BULLET) or numbered (`1.`) list. When all of them are that
 * kind of list already, they become plain text again (a task's box goes too). Otherwise text
 * gets the marker, and items of the other kind change marker, tasks keeping their box. Numbers
 * run on from a numbered item just above at the same indent, else from 1.
 */
export function toggleList(state: EditorState, kind: "bullet" | "number"): TransactionSpec {
  const lines = selectedLines(state);
  const isKind = (marker: string) => (kind === "bullet" ? /^[-*+]$/.test(marker) : /^\d/.test(marker));
  const all = lines.every((line) => {
    const item = ITEM.exec(line.text);
    return item && isKind(item[2]!);
  });
  const above = lines[0]!.number > 1 ? ITEM.exec(state.doc.line(lines[0]!.number - 1).text) : null;
  let n = 1;
  const changes = lines.map((line) => {
    const item = ITEM.exec(line.text);
    if (all) {
      const task = TASK.exec(line.text);
      return { from: line.from + item![1]!.length, to: line.from + (task ? task[0].length : item![0].length) };
    }
    const indent = item ? item[1]! : PREFIX.exec(line.text)![1]!;
    if (n === 1 && kind === "number" && above && /^\d/.test(above[2]!) && above[1] === indent) n = parseInt(above[2]!) + 1;
    const marker = kind === "bullet" ? BULLET : `${n++}.`;
    const from = line.from + indent.length;
    return item ? { from, to: from + item[2]!.length + item[3]!.length, insert: marker + " " } : { from, insert: marker + " " };
  });
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input" };
}

/**
 * A fenced code block: the selected lines go between ``` fences; with nothing selected, an empty
 * block with the cursor inside, in place of an empty line or after the cursor's line.
 */
export function insertCodeBlock(state: EditorState): TransactionSpec {
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from);
  const last = state.doc.lineAt(range.to);
  if (!range.empty) {
    const text = state.sliceDoc(first.from, last.to);
    return {
      changes: { from: first.from, to: last.to, insert: "```\n" + text + "\n```" },
      selection: EditorSelection.range(first.from + 4, first.from + 4 + text.length),
      scrollIntoView: true,
      userEvent: "input",
    };
  }
  const blank = !first.text.trim();
  const from = blank ? first.from : first.to;
  const insert = (blank ? "" : "\n") + "```\n\n```";
  return {
    changes: { from, to: first.to, insert },
    selection: EditorSelection.cursor(from + insert.length - 4),
    scrollIntoView: true,
    userEvent: "input",
  };
}

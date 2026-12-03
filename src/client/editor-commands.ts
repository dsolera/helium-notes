/**
 * Edits behind the phone formatting toolbar (Requirements: 33) and the editor's keyboard
 * shortcuts (bold, italic, code, link). Pure functions from an editor
 * state to a transaction, so they are tested without a browser (editor-commands.test.ts).
 */
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

/** A task item: optional indent and blockquote, a list marker, `[ ]`, `[x]`, `[/]` or `[-]`. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[[ xX/-]\] ?/;
/** A list item that is not a task. */
const LIST_ITEM = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)/;
/** Leading indent and blockquote markers. */
const PREFIX = /^(\s*(?:>\s*)*)/;

/**
 * Makes each selected line a task, or a task back into a plain list item: `text` becomes
 * `- [ ] text`, `- text` becomes `- [ ] text`, and `- [ ] text` becomes `- text`.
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
        else changes.push({ from: line.from + PREFIX.exec(line.text)![1]!.length, insert: "- [ ] " });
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
  return {
    ...state.changeByRange((range) => {
      const prefix = spaceBefore(state, range.from) + "[due: ";
      const insert = `${prefix}${date}]`;
      const start = range.from + prefix.length;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(start, start + date.length) };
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
 * Bold (`**`), italic (`*`), inline code (`` ` ``) or strikethrough (`~~`), for Mod+B, Mod+I,
 * Mod+E and Mod+Shift+X: wraps the
 * selection in the marker, or, when it is already wrapped (the markers right around it), unwraps
 * it. With no selection, inserts a pair of markers with the cursor between them, or steps out of
 * an empty pair. `*` and `**` are told apart by counting the stars around the selection, so
 * italic inside bold (`***`) works both ways.
 */
export function toggleWrap(state: EditorState, marker: "**" | "*" | "`" | "~~"): TransactionSpec {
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

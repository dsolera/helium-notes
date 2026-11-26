/**
 * Edits behind the phone formatting toolbar (Requirements: 33). Pure functions from an editor
 * state to a transaction, so they are tested without a browser (editor-commands.test.ts).
 */
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

/** A task item: optional indent and blockquote, a list marker, `[ ]` or `[x]`. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[[ xX]\] ?/;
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

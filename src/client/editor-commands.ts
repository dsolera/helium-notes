/**
 * Edits behind the formatting toolbars (Requirements: 33) and the editor's keyboard
 * shortcuts (bold, italic, code, highlight, link, heading, quote, lists, code blocks). Pure functions from an editor
 * state to a transaction, so they are tested without a browser (editor-commands.test.ts).
 */
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { ChangeSet, EditorSelection, type EditorState, type Transaction, type TransactionSpec } from "@codemirror/state";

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

/**
 * Tab and Shift+Tab, and the toolbar's indent and outdent, on list items: an item nests under
 * the item above it at its text's column, as Markdown needs (3 spaces under `1. `, 2 under
 * `* `), not by a fixed 2 spaces, which leave a bulleted item under a numbered one outside it,
 * breaking the numbered list in two. Outdenting puts an item back at its parent's column. Other
 * lines selected with the items move by as much as the item above them. Returns null when a
 * line is not one it can place (not a list item, tabs, the first item of a list), for
 * CodeMirror's own indentMore and indentLess.
 */
export function nestList(state: EditorState, deeper: boolean): TransactionSpec | null {
  const doc = state.doc;
  const parse = (n: number) => {
    const text = doc.line(n).text;
    const m = NEST.exec(text)!;
    const blank = !/\S/.test(text.slice(m[1]!.length));
    return { quote: m[1]!, indent: m[2]!.length, item: Boolean(m[3]), content: m[2]!.length + (m[3]?.length ?? 0) + Math.max(1, m[4]?.length ?? 0), blank, tab: text[m[0].length] === "\t" };
  };
  /** The column an item at line `n` moves to, or null. */
  const target = (n: number): number | null => {
    const line = parse(n);
    for (let up = n - 1; up >= 1; up--) {
      const above = parse(up);
      if (above.blank) continue;
      if (above.quote !== line.quote) return null;
      if (!above.item) continue;
      if (deeper ? above.indent === line.indent : above.indent < line.indent) return deeper ? above.content : above.indent;
      if (above.indent < line.indent) return null;
    }
    return null;
  };
  const changes: { from: number; to: number; insert: string }[] = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    let delta: number | null = null;
    for (let n = doc.lineAt(range.from).number; n <= doc.lineAt(range.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = parse(n);
      if (line.tab) return null;
      if (line.blank) continue;
      let to: number;
      if (line.item) {
        const column = target(n);
        if (column === null) return null;
        delta = column - line.indent;
        to = column;
      } else if (delta === null) return null;
      else to = Math.max(0, line.indent + delta);
      const from = doc.line(n).from + line.quote.length;
      if (to !== line.indent) changes.push({ from, to: from + line.indent, insert: " ".repeat(to) });
    }
  }
  if (!changes.length) return null;
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1), scrollIntoView: true, userEvent: "input.indent" };
}

/** A line's text up to the start of an item's text: quoting, the marker, a task box, and the spaces. */
const ITEM_START = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+(?:\[[ xX/-]\]\s+)?$/;

/**
 * Enter: CodeMirror's list continuation (insertNewlineContinueMarkup). At the start of an item's
 * text, it inserts the new item above, but leaves that one's marker without the space after it
 * (`*`, `2.`, `* [ ]`): this puts the space back, so typing there writes the item's text.
 */
export function continueList(state: EditorState): TransactionSpec | null {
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

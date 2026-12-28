/**
 * Which of the formatting toolbar's buttons fit where the cursor is (Requirements: 33). A button
 * that only works in one place shares its own with one that does not work there (SWAPS), so the row
 * keeps its length and nothing else moves; one that does not work here, with nothing to take its
 * place, is dimmed. The toolbar (toolbar.ts) draws what this module says.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { parseDate } from "../shared/values";
import { attributeValueAt, type DueValue } from "./due-completion";
import type { EditorAction } from "./editor";
import { tableContext, type TableContext } from "./editor-table";
import { widgetBlockAt } from "./widget-completion";

/** Where the cursor is, as far as the toolbar cares. */
export interface EditContext {
  /** In a list item (its further lines too), in code (a fenced block, the note's properties), in a table, or in other text. */
  place: "text" | "list" | "code" | "table";
  /** The table's column alignment, in one. */
  table: TableContext | null;
  /** On a task's own line, and whether that line has a due date. */
  task: boolean;
  due: boolean;
  /** On an empty line, where a table or a widget can go. */
  empty: boolean;
  /** In a widget's block, which the Widget button changes. */
  widget: boolean;
}

export const PLAIN: EditContext = { place: "text", table: null, task: false, due: false, empty: false, widget: false };

const ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX/-]\](?:\s|$)/;
const CODE = new Set(["FencedCode", "CodeBlock", "Frontmatter"]);

export function editContext(state: EditorState): EditContext {
  const table = tableContext(state);
  if (table) return { ...PLAIN, place: "table", table };
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  let list = ITEM.test(line.text);
  // From the line's end: at its start, the tree is still before the block.
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(line.to, -1); node; node = node.parent) {
    if (CODE.has(node.name)) return { ...PLAIN, place: "code", widget: widgetBlockAt(state, head) !== null };
    // An empty line under a list is not in it.
    if (node.name === "ListItem" && line.text.trim()) list = true;
  }
  if (!list) return { ...PLAIN, empty: !line.text.trim() };
  const task = TASK.test(line.text);
  const due = task ? attributeOnLine(state, "due") : null;
  return { ...PLAIN, place: "list", task, due: due !== null && parseDate(state.sliceDoc(due.from, due.to)) !== null };
}

export function sameContext(a: EditContext, b: EditContext): boolean {
  return a.place === b.place && a.table?.align === b.table?.align && a.task === b.task && a.due === b.due && a.empty === b.empty && a.widget === b.widget;
}

/** The value of the first `[name: …]` on the cursor's line, outside code: Due and Repeat change it rather than write a second. */
export function attributeOnLine(state: EditorState, name: string): DueValue | null {
  const line = state.doc.lineAt(state.selection.main.head);
  for (const m of line.text.matchAll(new RegExp(`\\[${name}:[^\\]]*\\]`, "gi"))) {
    const value = attributeValueAt(state, line.from + m.index + m[0].length - 1, name);
    if (value) return value;
  }
  return null;
}

/**
 * The state as it is with the cursor where Due and Repeat write on the cursor's line: the end of
 * the task's text, a repeat right after its due date. Wherever the cursor was, a word is not split
 * nor a value selected (the date just written) replaced.
 */
export function atAttributePlace(state: EditorState, name: "due" | "repeat"): EditorState {
  const line = state.doc.lineAt(state.selection.main.head);
  const due = name === "repeat" ? attributeOnLine(state, "due") : null;
  // After an empty box, its space stays: `* [ ] [due: …]`.
  const text = line.text.trimEnd();
  const end = /\]$/.test(text) && TASK.test(line.text) && !line.text.slice(TASK.exec(line.text)![0].length).trim() ? line.to : line.from + text.length;
  return state.update({ selection: { anchor: due ? due.to + 1 : end } }).state;
}

/** The buttons sharing a place: the one shown in text, then the one for a list, a task or code. */
export type Swap = readonly [text: EditorAction, other: EditorAction];
export const DESKTOP_SWAPS: readonly Swap[] = [["quote", "indent"], ["codeblock", "outdent"], ["table", "due"], ["widget", "repeat"]];
export const PHONE_SWAPS: readonly Swap[] = [["quote", "indent"], ["codeblock", "outdent"], ["heading", "due"], ["bullets", "repeat"]];

/** Whether the second button of a swap is the one shown. */
export function swapped([, other]: Swap, c: EditContext, phone: boolean): boolean {
  // In a table, Indent and Outdent go from cell to cell; on a computer Tab does, and the table's own buttons are there.
  if (other === "indent" || other === "outdent") return c.place === "list" || c.place === "code" || (phone && c.place === "table");
  // On a phone, Heading and Bulleted list are worth their place on an item that is no task.
  return c.place === "list" && (c.task || !phone);
}

/** What works in code: the rest would only write marks in it. */
const IN_CODE = new Set<EditorAction>(["undo", "redo", "find", "help", "indent", "outdent"]);
const NOT_IN_TABLE = new Set<EditorAction>(["heading", "task", "bullets", "numbers", "quote", "codeblock", "table", "widget", "checklist", "due", "repeat"]);

/** Whether a button does not work where the cursor is. Undo and Redo follow the history instead (toolbar.ts). */
export function dimmed(action: EditorAction, c: EditContext): boolean {
  if (c.place === "code") return !IN_CODE.has(action) && !(action === "widget" && c.widget);
  if (c.place === "table") return NOT_IN_TABLE.has(action);
  // Blocks of their own: on a line with text they would go under it, not where the cursor is.
  if (c.place !== "list") return (action === "table" || action === "widget") && !c.empty;
  // A repeat goes on from its due date; a block in an item is typed, when it is wanted at all.
  if (action === "due") return !c.task;
  if (action === "repeat") return !c.task || !c.due;
  return action === "heading" || action === "widget";
}

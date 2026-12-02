import { parseDate } from "../shared/values";

/** A task list item's marker: optional blockquote prefixes, a list marker, then `[ ]` or `[x]`. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** A `[due: …]` attribute, its value captured. */
const DUE = /\[due:\s*([^\]]*?)\s*\]/i;
/** A `[done: …]` attribute, with the space before it, so removing it leaves the line as it was. */
const DONE = /[ \t]*\[done:[^\]]*\]/gi;

/** Inline code (`…`), where brackets are text, not attributes. */
const CODE = /(`+)[^`]*?\1/g;

/**
 * Checks or unchecks the task on a line of a note (Requirements: 11), changing only that line so
 * the rest of the file stays exactly as it was. Returns null when the line is not a task, for
 * example because the note changed meanwhile.
 *
 * With `doneDate` (`YYYY-MM-DD`, the device's date): checking a task whose line has a due date
 * adds `[done: doneDate]` at the end of that line, unless it has one already; unchecking any task
 * removes the `[done: …]` from its line. Only the task's own line counts (its first), not the
 * lines or sub-items under it.
 */
export function setTask(source: string, line: number, checked: boolean, doneDate?: string): string | null {
  let start = 0;
  for (let i = 0; i < line; i++) {
    const next = source.indexOf("\n", start);
    if (next < 0) return null;
    start = next + 1;
  }
  const newline = source.indexOf("\n", start);
  // The line without its end: a CRLF note keeps its `\r` after what is added.
  let end = newline < 0 ? source.length : newline;
  if (source[end - 1] === "\r") end--;
  const text = source.slice(start, end);
  const match = TASK.exec(text);
  if (!match) return null;
  const at = match[1]!.length;
  let next = text.slice(0, at) + (checked ? "x" : " ") + text.slice(at + 1);
  if (doneDate !== undefined) {
    const outside = next.slice(match[0].length).replace(CODE, (code) => " ".repeat(code.length));
    const due = DUE.exec(outside);
    if (!checked) next = removeOutsideCode(next, match[0].length);
    else if (due && parseDate(due[1]!) && !/\[done:/i.test(outside)) next = `${next.trimEnd()} [done: ${doneDate}]`;
  }
  return source.slice(0, start) + next + source.slice(end);
}

/** The line without its `[done: …]` attributes, those in inline code left alone. */
function removeOutsideCode(text: string, from: number): string {
  const codes: [number, number][] = [];
  for (const m of text.matchAll(CODE)) codes.push([m.index, m.index + m[0].length]);
  const inCode = (i: number) => codes.some(([a, b]) => i >= a && i < b);
  return text.slice(0, from) + text.slice(from).replace(DONE, (found, offset: number) => (inCode(from + offset + found.indexOf("[")) ? found : ""));
}

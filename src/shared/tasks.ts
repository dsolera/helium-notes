import { nextDue, parseRepeat, writeDate } from "./repeat";
import { parseDate } from "./values";

/**
 * A task list item's marker: optional blockquote prefixes, a list marker, then `[ ]`, `[x]`, or
 * `[/]` (in progress) or `[-]` (cancelled) (shared/task-state.ts).
 */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX/-])(\])/;

/** A `[due: …]` attribute, its value captured. */
const DUE = /\[due:\s*([^\]]*?)\s*\]/i;
/** A `[repeat: …]` attribute, its value captured. */
const REPEAT = /\[repeat:\s*([^\]]*?)\s*\]/i;
/** A `[done: …]` attribute, with the space before it, so removing it leaves the line as it was. */
const DONE = /[ \t]*\[done:[^\]]*\]/gi;

/** Inline code (`…`), where brackets are text, not attributes. */
const CODE = /(`+)[^`]*?\1/g;

/**
 * Checks or unchecks the task on a line of a note (Requirements: 11), changing only that line so
 * the rest of the file stays exactly as it was: checking makes it done (`[x]`, also from in
 * progress), unchecking makes it open (`[ ]`, also from done or cancelled). Returns null when
 * the line is not a task, for example because the note changed meanwhile.
 *
 * With `now` (`YYYY-MM-DD HH:MM`, the device's; or a date alone): checking a task whose line has a
 * due date adds `[done: …]` at the end of that line, unless it has one already: the date, and the
 * time too when the due date has one (and `now` does); unchecking any task
 * removes the `[done: …]` from its line. Only the task's own line counts (its first), not the
 * lines or sub-items under it.
 *
 * A task that also repeats (`[repeat: monthly]`, repeat.ts) gets its next occurrence when checked
 * this way: a copy of its line, open, without `[done: …]`, due on the next date (nextDue, from
 * the day of `now`), right after the item and its sub-items. Not when that copy is already there (ticked,
 * unticked and ticked again). Unchecking leaves the copy: it may have been changed since.
 */
export function setTask(source: string, line: number, checked: boolean, now?: string): string | null {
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
  let copy: string | null = null;
  if (now !== undefined) {
    const outside = next.slice(match[0].length).replace(CODE, (code) => " ".repeat(code.length));
    const due = DUE.exec(outside);
    const dueDate = due && parseDate(due[1]!);
    if (!checked) next = removeOutsideCode(next, match[0].length);
    else if (dueDate && !/\[done:/i.test(outside)) next = `${next.trimEnd()} [done: ${dueDate.length > 10 ? now : now.slice(0, 10)}]`;
    const repeat = checked && due ? REPEAT.exec(outside) : null;
    const rule = repeat ? parseRepeat(repeat[1]!) : null;
    const date = rule && due ? nextDue(due[1]!, rule, now.slice(0, 10)) : null;
    if (due && date) {
      // The due value's place in the line: in `[due: value]`, after the task's marker.
      const valueAt = match[0].length + due.index + due[0].indexOf(due[1]!, 4);
      let open = text.slice(0, valueAt) + writeDate(date, due[1]!) + text.slice(valueAt + due[1]!.length);
      open = open.slice(0, at) + " " + open.slice(at + 1);
      copy = removeOutsideCode(open, match[0].length).trimEnd();
    }
  }
  const updated = source.slice(0, start) + next + source.slice(end);
  return copy === null ? updated : insertAfterItem(updated, line, text, copy);
}

/**
 * `source` with `copy` on a line of its own after the list item starting on `line` (whose text is
 * `text`): after its continuation lines and sub-items, those indented more than its marker. A
 * task in a blockquote gets it on the very next line. Nothing changes when that line is the copy
 * already. The line ending is the note's own (LF or CRLF).
 */
function insertAfterItem(source: string, line: number, text: string, copy: string): string {
  const lines = source.split("\n");
  const crlf = lines[line]!.endsWith("\r");
  const bare = (l: string | undefined) => (l ?? "").replace(/\r$/, "");
  const indent = /^\s*/.exec(text)![0].length;
  const nested = (l: string) => l.trim() !== "" && /^\s*/.exec(l)![0].length > indent;
  let last = line;
  if (!/^\s*>/.test(text)) {
    for (let j = line + 1; j < lines.length; j++) {
      const l = bare(lines[j]);
      if (nested(l)) last = j;
      else if (l.trim() !== "") break;
      // A blank line: part of the item only if what follows it is still nested.
    }
  }
  if (bare(lines[last + 1]).trimEnd() === copy) return source;
  lines.splice(last + 1, 0, copy + (crlf ? "\r" : ""));
  // The last line of a file without a final newline: the copy becomes the last line, after one.
  return lines.join("\n");
}

/** Whether a ticked line is one occurrence, done, of a task that repeats: its next one was added when it was ticked. */
export function isPastOccurrence(line: string): boolean {
  const text = line.replace(CODE, "");
  const due = DUE.exec(text);
  const repeat = REPEAT.exec(text);
  return Boolean(due && parseDate(due[1]!) && repeat && parseRepeat(repeat[1]!) && /\[done:/i.test(text));
}

/** An item's text without the `[done: …]` that ticking adds. */
export function withoutDone(text: string): string {
  return removeOutsideCode(text, 0).trim();
}

/** The line without its `[done: …]` attributes, those in inline code left alone. */
function removeOutsideCode(text: string, from: number): string {
  const codes: [number, number][] = [];
  for (const m of text.matchAll(CODE)) codes.push([m.index, m.index + m[0].length]);
  const inCode = (i: number) => codes.some(([a, b]) => i >= a && i < b);
  return text.slice(0, from) + text.slice(from).replace(DONE, (found, offset: number) => (inCode(from + offset + found.indexOf("[")) ? found : ""));
}

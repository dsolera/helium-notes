/** A task list item's marker: optional blockquote prefixes, a list marker, then `[ ]` or `[x]`. */
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/**
 * Checks or unchecks the task on a line of a note (Requirements: 11), changing only that one
 * character so the rest of the file stays exactly as it was. Returns null when the line is not
 * a task, for example because the note changed meanwhile.
 */
export function setTask(source: string, line: number, checked: boolean): string | null {
  let start = 0;
  for (let i = 0; i < line; i++) {
    const next = source.indexOf("\n", start);
    if (next < 0) return null;
    start = next + 1;
  }
  const end = source.indexOf("\n", start);
  const text = source.slice(start, end < 0 ? source.length : end);
  const match = TASK.exec(text);
  if (!match) return null;
  const at = start + match[1]!.length;
  return source.slice(0, at) + (checked ? "x" : " ") + source.slice(at + 1);
}

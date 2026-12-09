/**
 * The smallest single change that turns one text into another: the common start and end are
 * kept, and only what lies between is replaced. Replacing a note in the editor this way keeps the
 * cursor and the scroll where they are when the change is elsewhere (Requirements: 6).
 */
export interface TextChange {
  /** Where the change starts, in both texts. */
  from: number;
  /** Where it ends in the old text. */
  to: number;
  /** What replaces `from`..`to`. */
  insert: string;
}

/** The change from `before` to `after`, or null when they are the same. */
export function changedRange(before: string, after: string): TextChange | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let from = 0;
  while (from < max && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  // The common end may not overlap the common start (as in "aa" to "aaa").
  let end = 0;
  while (end < max - from && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

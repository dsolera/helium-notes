/**
 * A task's state, from the character in its box (Requirements: 11): `[ ]` open, `[/]` in
 * progress (partly done), `[x]` done, `[-]` cancelled. In progress counts as open (searches,
 * the Due counts, due-date colours); cancelled is closed without being done. The same markers
 * as Obsidian and its Tasks plugin, so notes read the same there.
 */
export type TaskState = "open" | "doing" | "done" | "cancelled";

/** The characters that can be in a task's box. */
export const TASK_MARKS = " xX/-";

export function taskState(mark: string): TaskState {
  if (mark === "/") return "doing";
  if (mark === "-") return "cancelled";
  return mark === "x" || mark === "X" ? "done" : "open";
}

/** Open or in progress: still to do. */
export function isOpen(state: TaskState): boolean {
  return state === "open" || state === "doing";
}

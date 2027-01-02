/**
 * The colours of the due dates on the page (Requirements: 21), by how soon each is (values.ts,
 * `dueState`). Each keeps its date (`data-due-date`), so all are coloured again as time passes
 * (due.ts, `watchDue`), in notes, widgets and search results alike, without drawing them again.
 */
import { dueState, type DueState } from "../shared/values";
import { h } from "./dom";

/** What follows a due date under a task, by how soon it is. */
const LABEL: Record<DueState, string> = { overdue: " (overdue)", today: " (today)", tomorrow: " (tomorrow)", soon: "" };

const text = (date: string, state: DueState | null) => `due ${date}${state ? LABEL[state] : ""}`;

/** A task's due date under it; coloured while the task is open. */
export function dueLabel(date: string, open: boolean): HTMLSpanElement {
  const state = open ? dueState(date, new Date()) : null;
  return h("span", { class: state ? `task-due due-${state}` : "task-due", "data-due-date": open && date }, text(date, state));
}

/** Every due date on the page, as it is now. */
export function colourDueDates(now = new Date()): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-due-date]")) {
    const date = el.dataset.dueDate!;
    const state = dueState(date, now);
    if (state ? el.classList.contains(`due-${state}`) : !/\bdue-(?:overdue|today|tomorrow|soon)\b/.test(el.className)) continue;
    el.classList.remove("due-overdue", "due-today", "due-tomorrow", "due-soon");
    if (state) el.classList.add(`due-${state}`);
    if (el.classList.contains("task-due")) el.textContent = text(date, state);
  }
}

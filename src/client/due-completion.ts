/**
 * Due-date suggestions while editing (Requirements: 21): in the value of `[due: …]`, a short
 * list of dates (today, tomorrow, the next two working days, in a week, in a month), each with
 * the date it stands for, and "Pick a date…", which opens the device's own calendar. A choice
 * replaces the date, keeping a time written after it. Shown when `[due: ` is typed (typing a
 * word narrows it), after the toolbar's due date, and when an existing due date is tapped.
 */
import { t } from "../shared/i18n";
import { formatDate, weekdayName } from "../shared/format";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { localDate, parseDate } from "../shared/values";

/** Where an attribute's value is: from after `[name: ` to its `]` (or to the cursor, when not closed yet). */
export interface DueValue {
  from: number;
  to: number;
  closed: boolean;
}

/** Nodes whose text is code, not Markdown: no attributes there. */
const CODE = new Set(["InlineCode", "CodeText", "FencedCode", "CodeBlock"]);

/** The value of the `[due: …]` the cursor at `pos` is in, or null. */
export function dueValueAt(state: EditorState, pos: number): DueValue | null {
  return attributeValueAt(state, pos, "due");
}

/**
 * The value of the `[name: …]` attribute the cursor at `pos` is in, or null; outside code. The
 * name is any case, as in the index. Also for `repeat` (repeat-completion.ts) and `list` (checklist-completion.ts).
 */
export function attributeValueAt(state: EditorState, pos: number, name: string): DueValue | null {
  const line = state.doc.lineAt(pos);
  const at = pos - line.from;
  const open = new RegExp(`\\[${name}:[ \\t]*`, "gi");
  let start = -1;
  for (let m = open.exec(line.text); m && m.index + m[0].length <= at; m = open.exec(line.text)) start = m.index + m[0].length;
  if (start < 0) return null;
  const close = line.text.indexOf("]", start);
  if (close >= 0 && at > close) return null;
  const end = close >= 0 ? close : at;
  if (line.text.slice(start, end).includes("[")) return null;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (CODE.has(node.name)) return null;
  }
  return { from: line.from + start, to: line.from + end, closed: close >= 0 };
}

/** A whole attribute, brackets included, and its value. */
export interface AttributeAround {
  from: number;
  to: number;
  value: DueValue;
}

/** The closed `[name: …]` with `pos` anywhere on it, its name and brackets too (editor-tap.ts), or null; outside code. */
export function attributeAround(state: EditorState, pos: number, name: string): AttributeAround | null {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(new RegExp(`\\[${name}:[ \\t]*[^\\[\\]]*\\]`, "gi"))) {
    const from = line.from + m.index;
    const to = from + m[0].length;
    if (pos < from || pos > to) continue;
    const value = attributeValueAt(state, to - 1, name);
    if (value) return { from, to, value };
  }
  return null;
}

/** The suggested dates on the device's date `now`: label and `YYYY-MM-DD`. */
export function dueChoices(now: Date): { label: string; date: string }[] {
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  // The weekday's name in the language, with a capital as the other choices have.
  const weekday = { format: (d: Date) => weekdayName(d, "long").replace(/^\p{Ll}/u, (c) => c.toUpperCase()) };
  const choices = [
    { label: t("due.today"), date: localDate(now) },
    { label: t("due.tomorrow"), date: localDate(now, 1) },
  ];
  // The next two working days after tomorrow, by name.
  for (let n = 2, found = 0; found < 2; n++) {
    const d = day(n);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    choices.push({ label: weekday.format(d), date: localDate(now, n) });
    found++;
  }
  choices.push({ label: t("due.inAWeek"), date: localDate(now, 7) });
  // The same day next month, or its last day when it has fewer (Jan 31: Feb 28).
  const month = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  choices.push({ label: t("due.inAMonth"), date: localDate(new Date(month.getFullYear(), month.getMonth(), Math.min(now.getDate(), last))) });
  return choices;
}

/** Writes `date` as the value, keeping a time after the old date, closing the `]`; the cursor goes after it. */
export function setDue(state: EditorState, value: DueValue, date: string): TransactionSpec {
  const time = parseDate(state.sliceDoc(value.from, value.to))?.slice(10) ?? "";
  return setValue(state, value, date + time);
}

/**
 * Writes `text` as an attribute's value, with a space after the colon (`[due:` typed without
 * one gets it) and the `]` when missing; the cursor goes after it.
 */
export function setValue(state: EditorState, value: DueValue, text: string): TransactionSpec {
  const space = state.sliceDoc(value.from - 1, value.from) === ":" ? " " : "";
  const insert = space + text + (value.closed ? "" : "]");
  return {
    changes: { from: value.from, to: value.to, insert },
    selection: { anchor: value.from + insert.length + (value.closed ? 1 : 0) },
    scrollIntoView: true,
    userEvent: "input.complete",
  };
}


export function dueCompletion(context: CompletionContext, now = new Date()): CompletionResult | null {
  const value = dueValueAt(context.state, context.pos);
  if (!value) return null;
  const typed = context.state.sliceDoc(value.from, context.pos);
  // A word narrows the list; a date being typed is left alone, unless the list was asked for.
  const word = /^\p{L}[\p{L} ]*$/u.test(typed);
  if (typed && !word && !context.explicit) return null;
  const matches = (label: string) => !word || label.toLowerCase().startsWith(typed.toLowerCase());
  const options: Completion[] = dueChoices(now)
    .filter((choice) => matches(choice.label))
    .map((choice, i) => ({
      label: choice.label,
      // The date beside it, with its weekday (shared/format.ts): `Wed 2026-12-09`.
      detail: formatDate(new Date(`${choice.date}T00:00`), { weekday: true }),
      type: "date",
      boost: -i,
      apply: (view: EditorView) => {
        const at = valueNow(view, value.from);
        if (at) view.dispatch(setDue(view.state, at, choice.date));
      },
    }));
  if (matches(t("due.pick"))) {
    options.push({ label: t("due.pick"), type: "date", boost: -99, apply: (view: EditorView) => pickDate(view, value.from) });
  }
  return options.length ? { from: value.from, to: value.to, options, filter: false } : null;
}

/**
 * The value as it is now: around the cursor, which is after the word typed when there is no `]`
 * yet, else at `from`, where the value started.
 */
export function valueNow(view: EditorView, from: number, name = "due"): DueValue | null {
  const at = attributeValueAt(view.state, view.state.selection.main.head, name);
  return at?.from === from ? at : attributeValueAt(view.state, from, name);
}

/**
 * Opens the device's calendar (a date field's picker: no calendar of Helium Notes' own) on the
 * value's date, or today's, and writes the date chosen. The field is invisible, at the value.
 */
function pickDate(view: EditorView, from: number): void {
  document.querySelector(".due-picker")?.remove();
  const input = document.createElement("input");
  input.type = "date";
  input.className = "due-picker";
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  const value = valueNow(view, from);
  input.value = (value && parseDate(view.state.sliceDoc(value.from, value.to))?.slice(0, 10)) || localDate(new Date());
  const place = view.coordsAtPos(from);
  if (place) {
    input.style.left = `${place.left}px`;
    input.style.top = `${place.bottom}px`;
  }
  document.body.append(input);
  const done = () => {
    input.remove();
    view.focus();
  };
  input.addEventListener("change", () => {
    const at = valueNow(view, from);
    if (input.value && at) view.dispatch(setDue(view.state, at, input.value));
    done();
  });
  input.addEventListener("cancel", done);
  try {
    input.showPicker();
  } catch {
    input.focus();
    input.click();
  }
}

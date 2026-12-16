/**
 * Repeat suggestions while editing (Requirements: 21): in the value of `[repeat: …]`, Daily,
 * Weekly, Monthly, Yearly and Weekdays, then "Custom…", a dialog that builds any rule
 * shared/repeat.ts reads: every N days, weeks, months or years, or on some days of the week.
 * Shown when `[repeat: ` is typed (a word narrows the list) and when an existing value is tapped,
 * as the due-date suggestions (due-completion.ts).
 */
import { dialogHead } from "./dialog-head";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { parseRepeat, repeatText, type Repeat } from "../shared/repeat";
import { h } from "./dom";
import { attributeValueAt, setValue, valueNow, type DueValue } from "./due-completion";

/** The value of the `[repeat: …]` the cursor at `pos` is in, or null. */
export function repeatValueAt(state: EditorState, pos: number): DueValue | null {
  return attributeValueAt(state, pos, "repeat");
}

/** The ready-made choices: label, what is written, and what it means. */
const CHOICES: { label: string; value: string; detail: string }[] = [
  { label: "Daily", value: "daily", detail: "every day" },
  { label: "Weekly", value: "weekly", detail: "every week" },
  { label: "Monthly", value: "monthly", detail: "every month" },
  { label: "Yearly", value: "yearly", detail: "every year" },
  { label: "Weekdays", value: "weekdays", detail: "Mon to Fri" },
];

/** Writes `text` as the value, with a space after the colon and the `]` when missing; the cursor goes after it. */
export function setRepeat(state: EditorState, value: DueValue, text: string): TransactionSpec {
  return setValue(state, value, text);
}

export function repeatCompletion(context: CompletionContext): CompletionResult | null {
  const value = repeatValueAt(context.state, context.pos);
  if (!value) return null;
  const typed = context.state.sliceDoc(value.from, context.pos);
  // A word being typed at the value's end narrows the list (not a rule already whole, `weekly`,
  // nor the start of one tapped in its middle); anything else typed (`every 2 weeks`) is left
  // alone, unless asked for.
  const word = /^\p{L}+$/u.test(typed) && context.pos === value.to && !parseRepeat(typed);
  if (typed && !word && !context.explicit) return null;
  const matches = (label: string) => !word || label.toLowerCase().startsWith(typed.toLowerCase());
  const options: Completion[] = CHOICES.filter((choice) => matches(choice.label)).map((choice, i) => ({
    label: choice.label,
    detail: choice.detail,
    type: "repeat",
    boost: -i,
    apply: (view: EditorView) => {
      const at = valueNow(view, value.from, "repeat");
      if (at) view.dispatch(setRepeat(view.state, at, choice.value));
    },
  }));
  if (matches("Custom…")) {
    options.push({
      label: "Custom…",
      detail: "every 2 weeks, mon, thu…",
      type: "repeat",
      boost: -99,
      apply: (view: EditorView) => {
        const at = valueNow(view, value.from, "repeat");
        const written = at ? view.state.sliceDoc(at.from, at.to) : "";
        showRepeatDialog(
          parseRepeat(written),
          (text) => {
            const now = valueNow(view, value.from, "repeat");
            if (now) view.dispatch(setRepeat(view.state, now, text));
          },
          () => view.focus(),
        );
      },
    });
  }
  return options.length ? { from: value.from, to: value.to, options, filter: false } : null;
}

/** Monday first, as `Date.getDay` numbers them (Sunday 0). */
const WEEK: [number, string, string][] = [
  [1, "Mon", "Monday"],
  [2, "Tue", "Tuesday"],
  [3, "Wed", "Wednesday"],
  [4, "Thu", "Thursday"],
  [5, "Fri", "Friday"],
  [6, "Sat", "Saturday"],
  [0, "Sun", "Sunday"],
];

const UNITS: ["day" | "week" | "month" | "year", string][] = [
  ["day", "day"],
  ["week", "week"],
  ["month", "month"],
  ["year", "year"],
];

/**
 * The Repeat dialog: every N days, weeks, months or years, or on the days of the week pressed.
 * It starts from `initial` (the value already written, when it is one), else every 1 week. Set
 * passes the rule as written (`repeatText`) to `onSet`; Cancel writes nothing. The line under
 * the choices shows what will be written. `onClose` follows either, to give the editor its focus back.
 */
export function showRepeatDialog(initial: Repeat | null, onSet: (text: string) => void, onClose?: () => void): void {
  if (document.querySelector(".repeat-dialog")) return;
  let byDays = Boolean(initial && "weekdays" in initial);
  const nInput = h("input", { type: "number", name: "n", min: "1", max: "999", inputmode: "numeric", value: String(initial && "unit" in initial ? initial.n : 1), "aria-label": "How many" });
  const unitSelect = h("select", { name: "unit", "aria-label": "Unit" }, ...UNITS.map(([unit]) => h("option", { value: unit }, unit)));
  unitSelect.value = initial && "unit" in initial ? initial.unit : "week";
  const days = new Set(initial && "weekdays" in initial ? initial.weekdays : []);
  const dayButtons = WEEK.map(([day, short, long]) =>
    h("button", { type: "button", "aria-pressed": String(days.has(day)), "aria-label": long, onclick: () => toggleDay(day) }, short),
  );
  // The first control, as before × came into the title row (showModal would focus ×).
  const everyButton = h("button", { type: "button", autofocus: true, onclick: () => mode(false) }, "Every");
  const daysButton = h("button", { type: "button", onclick: () => mode(true) }, "On days");
  const everyRow = h("div", { class: "repeat-every" }, h("span", {}, "Every"), nInput, unitSelect);
  const daysRow = h("div", { class: "repeat-days", role: "group", "aria-label": "Days of the week" }, ...dayButtons);
  const preview = h("code", {});
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, "Set");
  const dialog = h(
    "dialog",
    { class: "dialog repeat-dialog", "aria-labelledby": "repeat-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), set()) },
      dialogHead("repeat-title", "Repeat", () => dialog.close()),
      h("div", { class: "segmented", role: "group", "aria-label": "Repeat" }, everyButton, daysButton),
      everyRow,
      daysRow,
      h("p", { class: "repeat-preview" }, "Writes ", preview),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit),
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    onClose?.();
  });
  nInput.addEventListener("input", update);
  unitSelect.addEventListener("change", update);

  /** The rule as chosen, or null when it is not one yet (no day pressed, no number). */
  function rule(): Repeat | null {
    if (byDays) return days.size ? { weekdays: [...days] } : null;
    const n = Number(nInput.value);
    return Number.isInteger(n) && n >= 1 && n <= 999 ? { unit: unitSelect.value as "day" | "week" | "month" | "year", n } : null;
  }

  function mode(onDays: boolean): void {
    byDays = onDays;
    update();
  }

  function toggleDay(day: number): void {
    if (days.has(day)) days.delete(day);
    else days.add(day);
    update();
  }

  function update(): void {
    everyButton.setAttribute("aria-pressed", String(!byDays));
    daysButton.setAttribute("aria-pressed", String(byDays));
    everyRow.hidden = byDays;
    daysRow.hidden = !byDays;
    WEEK.forEach(([day], i) => dayButtons[i]!.setAttribute("aria-pressed", String(days.has(day))));
    // "1 week", "2 weeks".
    const plural = Number(nInput.value) !== 1;
    UNITS.forEach(([, name], i) => (unitSelect.options[i]!.text = plural ? `${name}s` : name));
    const r = rule();
    preview.textContent = r ? `[repeat: ${repeatText(r)}]` : "…";
    error.textContent = "";
  }

  function set(): void {
    const r = rule();
    if (!r) return void (error.textContent = byDays ? "Choose at least one day." : "The number must be from 1 to 999.");
    dialog.close();
    onSet(repeatText(r));
  }

  update();
  document.body.append(dialog);
  dialog.showModal();
}

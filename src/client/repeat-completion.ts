/**
 * Repeat suggestions while editing (Requirements: 21): in the value of `[repeat: …]`, Daily,
 * Weekly, Monthly, Yearly and Weekdays, then "Custom…", a dialog that builds any rule
 * shared/repeat.ts reads: every N days, weeks, months or years, or on some days of the week.
 * Shown when `[repeat: ` is typed (a word narrows the list) and when an existing value is tapped,
 * as the due-date suggestions (due-completion.ts).
 */
import { weekdayName } from "../shared/format";
import { t, tNodes } from "../shared/i18n";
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

/** The ready-made choices: label, what is written (syntax, never translated), and what it means. */
const CHOICES: { label: () => string; value: string; detail: () => string }[] = [
  { label: () => t("repeat.daily"), value: "daily", detail: () => t("repeat.dailyDetail") },
  { label: () => t("repeat.weekly"), value: "weekly", detail: () => t("repeat.weeklyDetail") },
  { label: () => t("repeat.monthly"), value: "monthly", detail: () => t("repeat.monthlyDetail") },
  { label: () => t("repeat.yearly"), value: "yearly", detail: () => t("repeat.yearlyDetail") },
  { label: () => t("repeat.weekdays"), value: "weekdays", detail: () => t("repeat.weekdaysDetail") },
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
  // The word typed narrows by the label, or by what is written (`wee` finds Weekly in any language).
  const matches = (...words: string[]) => !word || words.some((w) => w.toLowerCase().startsWith(typed.toLowerCase()));
  const options: Completion[] = CHOICES.filter((choice) => matches(choice.label(), choice.value)).map((choice, i) => ({
    label: choice.label(),
    detail: choice.detail(),
    type: "repeat",
    boost: -i,
    apply: (view: EditorView) => {
      const at = valueNow(view, value.from, "repeat");
      if (at) view.dispatch(setRepeat(view.state, at, choice.value));
    },
  }));
  if (matches(t("repeat.custom"))) {
    options.push({
      label: t("repeat.custom"),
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

/** Monday first, as `Date.getDay` numbers them (Sunday 0); named in the language (shared/format.ts), from a week that starts on a Monday. */
const WEEK: [number, Date][] = [1, 2, 3, 4, 5, 6, 0].map((day) => [day, new Date(2024, 0, day === 0 ? 7 : day)]);

/** The units, as written (syntax), with their names in the language for a count. */
const UNITS: ["day" | "week" | "month" | "year", (count: number) => string][] = [
  ["day", (count) => t("repeat.unitDay", { count })],
  ["week", (count) => t("repeat.unitWeek", { count })],
  ["month", (count) => t("repeat.unitMonth", { count })],
  ["year", (count) => t("repeat.unitYear", { count })],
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
  const nInput = h("input", { type: "number", name: "n", min: "1", max: "999", inputmode: "numeric", value: String(initial && "unit" in initial ? initial.n : 1), "aria-label": t("repeat.howMany") });
  const unitSelect = h("select", { name: "unit", "aria-label": t("repeat.unit") }, ...UNITS.map(([unit, name]) => h("option", { value: unit }, name(1))));
  unitSelect.value = initial && "unit" in initial ? initial.unit : "week";
  const days = new Set(initial && "weekdays" in initial ? initial.weekdays : []);
  const dayButtons = WEEK.map(([day, date]) =>
    h("button", { type: "button", "aria-pressed": String(days.has(day)), "aria-label": weekdayName(date, "long"), onclick: () => toggleDay(day) }, weekdayName(date)),
  );
  // The first control, as before × came into the title row (showModal would focus ×).
  const everyButton = h("button", { type: "button", autofocus: true, onclick: () => mode(false) }, t("repeat.every"));
  const daysButton = h("button", { type: "button", onclick: () => mode(true) }, t("repeat.onDays"));
  const everyRow = h("div", { class: "repeat-every" }, h("span", {}, t("repeat.every")), nInput, unitSelect);
  const daysRow = h("div", { class: "repeat-days", role: "group", "aria-label": t("repeat.daysOfWeek") }, ...dayButtons);
  const preview = h("code", {});
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, t("repeat.set"));
  const dialog = h(
    "dialog",
    { class: "dialog repeat-dialog", "aria-labelledby": "repeat-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), set()) },
      dialogHead("repeat-title", t("repeat.title"), () => dialog.close()),
      h("div", { class: "segmented", role: "group", "aria-label": t("repeat.title") }, everyButton, daysButton),
      everyRow,
      daysRow,
      h("p", { class: "repeat-preview" }, ...tNodes("repeat.writes", { code: preview })),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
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
    // "1 week", "2 weeks": each unit named for the number typed.
    const n = Number(nInput.value) || 1;
    UNITS.forEach(([, name], i) => (unitSelect.options[i]!.text = name(n)));
    const r = rule();
    preview.textContent = r ? `[repeat: ${repeatText(r)}]` : "…";
    error.textContent = "";
  }

  function set(): void {
    const r = rule();
    if (!r) return void (error.textContent = byDays ? t("repeat.chooseDay") : t("repeat.numberRange", { min: 1, max: 999 }));
    dialog.close();
    onSet(repeatText(r));
  }

  update();
  document.body.append(dialog);
  dialog.showModal();
}

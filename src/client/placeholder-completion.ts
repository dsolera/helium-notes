/**
 * Template placeholders while editing a template (template-view.ts; server/templates.ts fills
 * them): after `{{`, the list of placeholders, each with what it becomes, and the placeholders
 * written marked, so they stand out from the text they will replace. Only in templates: in a note,
 * `{{` is ordinary text.
 */
import { t } from "../shared/i18n";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { Decoration, MatchDecorator, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";

/** The placeholders offered, as written between the braces, with what each becomes. */
export const PLACEHOLDERS: readonly { name: string; detail: () => string }[] = [
  { name: "title", detail: () => t("placeholder.title") },
  { name: "date", detail: () => t("placeholder.date") },
  { name: "date+7", detail: () => t("placeholder.datePlus") },
  { name: "date-1", detail: () => t("placeholder.dateMinus") },
  { name: "weekday", detail: () => t("placeholder.weekday") },
  { name: "time", detail: () => t("placeholder.time") },
];

/**
 * The suggestions after `{{` (and what is typed after it, narrowing them). A choice writes the
 * placeholder and its closing braces, unless they are there already.
 */
export function placeholderCompletion(context: CompletionContext): CompletionResult | null {
  const before = context.matchBefore(/\{\{\s*[\w+-]*$/);
  if (!before) return null;
  const from = before.from + before.text.search(/[\w+-]*$/);
  const after = context.state.sliceDoc(context.pos, context.pos + 2);
  const closed = after === "}}";
  const options: Completion[] = PLACEHOLDERS.map(({ name, detail }) => ({
    label: name,
    detail: detail(),
    type: "variable",
    apply: (view: EditorView, _completion: Completion, start: number, end: number) => {
      const insert = closed ? name : `${name}}}`;
      view.dispatch({ changes: { from: start, to: end, insert }, selection: { anchor: start + insert.length + (closed ? 2 : 0) } });
    },
  }));
  return { from, options, validFor: /^[\w+-]*$/ };
}

const marker = new MatchDecorator({
  regexp: /\{\{\s*(?:title|date|weekday|time)\s*(?:[+-]\s*\d{1,4})?\s*\}\}/g,
  decoration: Decoration.mark({ class: "cm-template-placeholder" }),
});

/** Marks each placeholder written (the same ones server/templates.ts fills). */
export const placeholderMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = marker.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = marker.updateDeco(update, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

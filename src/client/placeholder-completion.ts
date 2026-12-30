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
  { name: "|", detail: () => t("placeholder.cursor") },
  { name: "folder: ", detail: () => t("placeholder.folder") },
];

/** The start of a folder line (shared/template-fill.ts), in which dates and times work too. */
const FOLDER_START = /^\s*\{\{\s*folder\s*:/;

/**
 * The suggestions after `{{` (and what is typed after it, narrowing them). A choice writes the
 * placeholder and its closing braces, unless they are there already. `folder:` is offered only
 * where it works, at the start of a line, and leaves the cursor before its closing braces;
 * never with `folder` false: Journal's, whose entries go in the folder set in Settings.
 */
export function placeholderCompletion(context: CompletionContext, folder = true): CompletionResult | null {
  const before = context.matchBefore(/\{\{\s*[\w+|-]*$/);
  if (!before) return null;
  const from = before.from + before.text.search(/[\w+|-]*$/);
  const line = context.state.doc.lineAt(context.pos);
  const lineBefore = context.state.sliceDoc(line.from, before.from);
  const inFolder = FOLDER_START.test(lineBefore);
  // Inside a folder line, the first two braces after the cursor are the folder's own.
  const braces = /^\}*/.exec(context.state.sliceDoc(context.pos, line.to))![0].length;
  const closed = braces >= (inFolder ? 4 : 2);
  const offered = PLACEHOLDERS.filter(({ name }) => (name === "folder: " ? folder && !lineBefore.trim() : !(inFolder && (name === "title" || name === "|"))));
  const options: Completion[] = offered.map(({ name, detail }) => ({
    label: name,
    detail: detail(),
    type: "variable",
    boost: name === "|" ? -1 : 0, // Last: sorted by name, it would be first, taken by Enter.
    apply: (view: EditorView, _completion: Completion, start: number, end: number) => {
      const insert = closed ? name : `${name}}}`;
      view.dispatch({ changes: { from: start, to: end, insert }, selection: { anchor: name === "folder: " ? start + name.length : start + insert.length + (closed ? 2 : 0) } });
    },
  }));
  return { from, options, validFor: /^[\w+|-]*$/ };
}

const marker = new MatchDecorator({
  regexp: /^[ \t]*\{\{[ \t]*folder[ \t]*:(?:[^{}]|\{\{[^{}]*\}\})*\}\}[ \t]*$|\{\{\s*(?:title|date|weekday|time)\s*(?:[+-]\s*\d{1,4})?\s*\}\}|\{\{\s*\|\s*\}\}|\[\^\]/g,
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

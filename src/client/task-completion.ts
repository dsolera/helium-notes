/**
 * Task states while editing (Requirements: 11): after a list marker, typing `[` offers the
 * task boxes, `[ ]` open, `[/]` in progress, `[x]` done and `[-]` cancelled (shared/task-state.ts),
 * so the two less common ones need not be remembered. On a task already, it changes its box.
 */
import { t } from "../shared/i18n";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";

/** A list item's start, then `[` and at most one box character, right before the cursor. */
const TYPED = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[[ xX/-]?$/;
/** The rest of a box after the cursor (`]`, with what is typed before it), replaced too. */
const REST = /^[ xX/-]?\] ?/;

/** Each box as written (syntax), with what it means in the language. */
const OPTIONS: [string, () => string][] = [
  ["[ ] ", () => t("taskState.open")],
  ["[/] ", () => t("taskState.doing")],
  ["[x] ", () => t("taskState.done")],
  ["[-] ", () => t("taskState.cancelled")],
];

export function taskCompletion(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  const before = context.state.sliceDoc(line.from, context.pos);
  const m = TYPED.exec(before);
  if (!m) return null;
  const from = line.from + m[1]!.length;
  const after = REST.exec(context.state.sliceDoc(context.pos, line.to))?.[0] ?? "";
  const to = context.pos + after.length;
  const options: Completion[] = OPTIONS.map(([label, detail]) => ({
    label: label.trimEnd(),
    detail: detail(),
    type: "task",
    apply: (view, _completion, applyFrom) => {
      view.dispatch({
        changes: { from: applyFrom, to, insert: label },
        selection: { anchor: applyFrom + label.length },
        userEvent: "input.complete",
      });
    },
  }));
  return { from, options, filter: false };
}

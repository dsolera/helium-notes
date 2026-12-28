/**
 * Suggestions while writing a link to a search (Requirements: 61), after `[[?`: those of the
 * search box (query-suggest.ts), as the query's own terms: `is:`, tags, folders, values. Not in
 * code, where `[[` is plain text; in a list block's items too, whose links work as in the note.
 */
import { startCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { codeAt } from "./link-completion";
import { querySuggestions, type SuggestData } from "./query-suggest";

/** `[[?` and the query typed so far, right before the cursor: up to `|`. */
const TYPED = /\[\[[ \t]*\?([^[\]|\n]*)$/;
/** The rest of the query after the cursor. */
const REST = /^[^[\]|\n]*/;

/** The query the cursor is in: where it starts, its text (to `|` or `]]` when closed) and the cursor's place in it. */
export interface QueryTyping {
  from: number;
  text: string;
  cursor: number;
}

export function searchLinkBeforeCursor(state: EditorState, pos: number): QueryTyping | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = TYPED.exec(before);
  if (!m) return null;
  // `\[[` is an escaped bracket, not a link.
  if (m.index > 0 && before[m.index - 1] === "\\") return null;
  if (codeAt(state, line.from + m.index + 2) === "code") return null;
  const after = state.sliceDoc(pos, line.to);
  const rest = REST.exec(after)![0];
  // Not closed yet: what follows on the line is the note's text, not the query.
  const closed = /^(\]\]|\|)/.test(after.slice(rest.length));
  return { from: pos - m[1]!.length, text: m[1]! + (closed ? rest : ""), cursor: m[1]!.length };
}

export function searchLinkCompletion(load: () => Promise<SuggestData>): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const typing = searchLinkBeforeCursor(context.state, context.pos);
    if (!typing) return null;
    const found = querySuggestions(typing.text, typing.cursor, { ...(await load()), widget: true }, context.explicit);
    if (!found) return null;
    const bold = new Map<Completion, readonly number[]>();
    const options = found.items.map((s, i): Completion => {
      const option: Completion = {
        label: s.label,
        detail: s.detail,
        // In the order given: a fraction only breaks ties.
        boost: -i / 1000,
        apply: (view, _completion, from, to) => {
          view.dispatch({ changes: { from, to, insert: s.insert }, selection: { anchor: from + s.insert.length }, userEvent: "input.complete" });
          // A term waiting for its value (`is:`): the values next.
          if (/[:,]$/.test(s.insert)) startCompletion(view);
        },
      };
      bold.set(option, s.to > s.from ? [s.from, s.to] : []);
      return option;
    });
    return { from: typing.from + found.from, to: typing.from + found.to, options, filter: false, getMatch: (c) => bold.get(c) ?? [] };
  };
}

/**
 * Tag suggestions while editing (Requirements: 16): after `#`, where a tag can start, the tags
 * already used in the notes are offered, most used first, narrowing as more is typed. Not in
 * code, links or addresses, where `#` does not start a tag (markdown-parse.ts).
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { searchLinkBeforeCursor } from "./search-link-completion";

/** A tag with its number of notes, as `/api/tags` sends them (lowercased). */
export interface TagCount {
  tag: string;
  notes: number;
}

/** `#` and the start of a tag, right before the cursor. */
const TYPED = /#[\p{L}\p{N}_/-]*$/u;
/** A character that glues to `#`: then it is not a tag (`c#`, `&#`, `a/#`, `##`). */
const BEFORE_TAG = /[\p{L}\p{N}_&/#]/u;
/** Where `#` is code, an address or a link's text, never a tag. */
const NOT_TEXT = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText", "URL", "Autolink", "Link", "Image", "HTMLBlock", "HTMLTag", "Comment", "CommentBlock"]);

/**
 * Where a tag being typed starts (its `#`), and what is typed after it, or null when the cursor
 * is not right after the start of a tag. A lone `#` at the start of a line is not one yet: it may
 * become a heading (`# Title`).
 */
export function tagBeforeCursor(state: EditorState, pos: number): { from: number; typed: string } | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = TYPED.exec(before);
  if (!m) return null;
  const at = before.length - m[0].length;
  if (at > 0 && BEFORE_TAG.test(before[at - 1]!)) return null;
  const typed = m[0].slice(1);
  if (!typed && !before.slice(0, at).trim()) return null;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(line.from + at, 1); node; node = node.parent) {
    if (NOT_TEXT.has(node.name)) return null;
  }
  return { from: line.from + at, typed };
}

/** The suggestions: each tag with its number of notes; the most used rank first among equal matches. */
export function tagOptions(tags: readonly TagCount[]): Completion[] {
  return tags.map((t) => ({
    label: "#" + t.tag,
    detail: `${t.notes} ${t.notes === 1 ? "note" : "notes"}`,
    type: "tag",
    boost: Math.min(99, Math.round(Math.log2(t.notes + 1) * 10)),
  }));
}

/**
 * The completion source: suggestions from `load` (the tags of every note, fetched once per
 * editor; none when offline), filtered by CodeMirror as more is typed.
 */
export function tagCompletion(load: () => Promise<readonly TagCount[]>): CompletionSource {
  let options: Promise<Completion[]> | null = null;
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const found = tagBeforeCursor(context.state, context.pos);
    // In a link to a search, its own suggestions have the tags.
    if (!found || searchLinkBeforeCursor(context.state, context.pos)) return null;
    options ??= load().then(tagOptions, () => ((options = null), []));
    const list = await options;
    if (!list.length) return null;
    return { from: found.from, options: list, validFor: /^#[\p{L}\p{N}_/-]*$/u };
  };
}

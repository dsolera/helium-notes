/**
 * Note and file suggestions while editing (Requirements: 12): right after `[[` or `![[`, or while
 * typing the target inside them, the notes and attachments are offered, narrowing as more is
 * typed. Each is written as its shortest link (shared/links.ts, as renaming writes them): its name,
 * with folders only when another note or file has the same name. An embed (`![[`) offers files
 * only, since notes cannot be embedded. Not in code, where `[[` is plain text.
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { entryDate } from "../shared/journal";
import { noteFolder, noteName, resolveEmbed, shortestWikilink } from "../shared/links";

/**
 * The notes (paths without `.md`), the other files (paths with their extension), and the journal
 * folder (null or absent when the journal is off).
 */
export interface LinkTargets {
  notes: readonly string[];
  files: readonly string[];
  journal?: string | null;
}

/** `[[` or `![[` and the target typed so far, right before the cursor: up to `|` or `#`. */
const TYPED = /(!?)\[\[([^[\]|#\n]*)$/;
/** The rest of a target after the cursor, while editing one in the middle. */
const REST = /^[^[\]|#\n]*/;
/** Where `[[` is code, not a link. */
const CODE = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText", "HTMLBlock", "Comment", "CommentBlock"]);

/** A link target being typed: from the end of `[[` to the end of the target, and what is typed. */
export interface LinkTyping {
  from: number;
  to: number;
  typed: string;
  embed: boolean;
  /** Whether `]]` (or `|`, `#`) already follows the target, so none is added. */
  closed: boolean;
}

/** The link target the cursor is in, or null when it is not right after `[[` or inside one. */
export function linkBeforeCursor(state: EditorState, pos: number): LinkTyping | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = TYPED.exec(before);
  if (!m) return null;
  // `\[[` is an escaped bracket, not a link.
  const start = before.length - m[0].length;
  if (start > 0 && before[start - 1] === "\\") return null;
  const from = pos - m[2]!.length;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(from, -1); node; node = node.parent) {
    if (CODE.has(node.name)) return null;
  }
  const after = state.sliceDoc(pos, line.to);
  const rest = REST.exec(after)![0];
  const next = after.slice(rest.length);
  const closed = next.startsWith("]]") || next.startsWith("|") || next.startsWith("#");
  return { from, to: closed ? pos + rest.length : pos, typed: m[2]!, embed: m[1] === "!", closed };
}

/**
 * The suggestions for a link in the note at `path`: its notes (not itself) and files, each as its
 * shortest link, its folder as the detail. For an embed, files only. Notes rank before files, and
 * journal entries after both: they are rarely linked to, and their dates would come first.
 */
export function linkOptions(targets: LinkTargets, path: string, embed: boolean): Completion[] {
  const journal = targets.journal;
  const notes = embed
    ? []
    : targets.notes
        .filter((n) => n !== path)
        .map(
          (n): Completion => ({
            label: shortestWikilink(n, path, targets.notes),
            detail: noteFolder(n) || undefined,
            type: "note",
            boost: journal && entryDate(n, journal) ? -1 : 1,
          }),
        );
  const files = targets.files.map(
    (f): Completion => ({ label: shortestWikilink(f, path, targets.files, resolveEmbed), detail: noteFolder(f) || undefined, type: "file" }),
  );
  // Sorted by name, so equal matches come in a stable, readable order.
  return [...notes, ...files].sort((a, b) => noteName(a.label).localeCompare(noteName(b.label)));
}

/**
 * Writes the chosen target in place of what was typed (`from` to `to`), and of the rest of the
 * target after it in a closed link. An open link is closed with `]]`. The cursor goes after the
 * link, or after the target when text (`|text`) or a heading (`#…`) follows it.
 */
export function linkChoice(state: EditorState, label: string, from: number, to: number): TransactionSpec {
  // Looked at again: more may have been typed since the suggestions came.
  const now = linkBeforeCursor(state, to);
  const closed = now?.closed ?? false;
  const end = closed ? Math.max(to, now!.to) : to;
  const insert = label + (closed ? "" : "]]");
  const skip = closed && state.sliceDoc(end, end + 2) === "]]" ? 2 : 0;
  return { changes: { from, to: end, insert }, selection: { anchor: from + insert.length + skip }, userEvent: "input.complete" };
}

/**
 * The completion source: targets from `load` (the notes and files, fetched once per editor; none
 * when offline), filtered by CodeMirror as more is typed. Choosing one writes it and closes the
 * link (`]]`) when it is not closed yet, the cursor after it.
 */
export function linkCompletion(path: string, load: () => Promise<LinkTargets>): CompletionSource {
  let targets: Promise<LinkTargets | null> | null = null;
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const found = linkBeforeCursor(context.state, context.pos);
    if (!found) return null;
    targets ??= load().catch(() => ((targets = null), null));
    const loaded = await targets;
    if (!loaded) return null;
    const options = linkOptions(loaded, path, found.embed).map(
      (option): Completion => ({
        ...option,
        apply: (view, completion, from, to) => view.dispatch(linkChoice(view.state, completion.label, from, to)),
      }),
    );
    if (!options.length) return null;
    return { from: found.from, to: context.pos, options, validFor: /^[^[\]|#\n]*$/ };
  };
}

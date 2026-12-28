/**
 * Note and file suggestions while editing (Requirements: 12): right after `[[` or `![[`, or while
 * typing the target inside them, the notes and attachments are offered, narrowing as more is
 * typed. Each is written as its shortest link (shared/links.ts, as renaming writes them): its name,
 * with folders only when another note or file has the same name. An embed (`![[`) offers files
 * first, then the notes, whose text it shows. Not in code, where `[[` is plain text.
 *
 * After `#` in a link (`[[#`, `[[Garden plan#`) or an embed, the headings of that note are offered: this
 * note's from the editor's syntax tree, another's read from the server when first asked for.
 * Each is written as its text, which the link's section is found by (links.ts, headingSlug).
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { isListFence } from "../shared/list-block";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { entryDate } from "../shared/journal";
import { noteFolder, noteName, resolveEmbed, resolveEmbedNote, resolveWikilink, shortestWikilink } from "../shared/links";
import { outline, type OutlineHeading } from "./editor-outline";

/**
 * The notes (paths without `.md`), the other files (paths with their extension), and the journal
 * folder (null or absent when the journal is off).
 */
export interface LinkTargets {
  notes: readonly string[];
  files: readonly string[];
  journal?: string | null;
  /** When each note last changed, in ms, as far as known (the Link dialog's order). */
  modified?: ReadonlyMap<string, number>;
}

/** `[[` or `![[` and the target typed so far, right before the cursor: up to `|` or `#`. Not `[[?`, a search (search-link-completion.ts). */
const TYPED = /(!?)\[\[(?![ \t]*\?)([^[\]|#\n]*)$/;
/** `[[`, a note's target (none for this note) and `#`, then the heading typed so far, right before the cursor. */
const TYPED_HEADING = /(!?)\[\[(?![ \t]*\?)([^[\]|#\n]*)#([^[\]|\n]*)$/;
/** The rest of a heading after the cursor. */
const REST_HEADING = /^[^[\]|\n]*/;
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
  // A list block's items hold links, but no embeds.
  const place = codeAt(state, from);
  if (place === "code" || (place === "list" && m[1] === "!")) return null;
  const after = state.sliceDoc(pos, line.to);
  const rest = REST.exec(after)![0];
  const next = after.slice(rest.length);
  const closed = next.startsWith("]]") || next.startsWith("|") || next.startsWith("#");
  return { from, to: closed ? pos + rest.length : pos, typed: m[2]!, embed: m[1] === "!", closed };
}

/** A heading being typed in a link: where it starts and ends, the note's target ("" for this note), and what is typed. */
export interface HeadingTyping {
  from: number;
  to: number;
  target: string;
  typed: string;
  /** Whether `]]` (or `|`) already follows the heading, so none is added. */
  closed: boolean;
}

/** Whether the link starting at `from` (after its `[[`) is in code, where `[[` is text, or in a list block's item, where it is a link. */
export function codeAt(state: EditorState, from: number): "code" | "list" | null {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(from, -1); node; node = node.parent) {
    if (node.name === "FencedCode") {
      const info = node.getChild("CodeInfo");
      return info && from > info.to && isListFence(state.sliceDoc(info.from, info.to)) ? "list" : "code";
    }
    if (CODE.has(node.name) && node.name !== "CodeText") return "code";
    if (node.name === "CodeText" && node.parent?.name !== "FencedCode") return "code";
  }
  return null;
}

/** The heading the cursor is in, after `[[#` or `[[Note#`, in an embed too; null elsewhere. */
export function headingBeforeCursor(state: EditorState, pos: number): HeadingTyping | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = TYPED_HEADING.exec(before);
  if (!m) return null;
  const start = before.length - m[0].length;
  if (start > 0 && before[start - 1] === "\\") return null;
  const place = codeAt(state, line.from + start + m[1]!.length + 2);
  if (place === "code" || (place === "list" && m[1])) return null;
  const from = pos - m[3]!.length;
  const after = state.sliceDoc(pos, line.to);
  const rest = REST_HEADING.exec(after)![0];
  const next = after.slice(rest.length);
  const closed = next.startsWith("]]") || next.startsWith("|");
  return { from, to: closed ? pos + rest.length : pos, target: m[2]!.trim(), typed: m[3]!, closed };
}

/**
 * The headings offered, in the note's order: each text once (a second heading with the same text
 * cannot be linked to by it), not the note's title (its first line) nor those a link cannot hold
 * (`]]`, `|`), with their level as the detail.
 */
export function headingOptions(headings: readonly OutlineHeading[]): Completion[] {
  const seen = new Set<string>();
  const options: Completion[] = [];
  for (const heading of headings) {
    const key = heading.text.toLowerCase();
    if (heading.top || seen.has(key) || /\]\]|\|/.test(heading.text)) continue;
    seen.add(key);
    // Equal matches in the note's order, not by name: a fraction only breaks ties.
    options.push({ label: heading.text, detail: "#".repeat(heading.level), type: "heading", boost: -Math.min(options.length, 999) / 1000 });
  }
  return options;
}

/** Writes the chosen heading in place of what was typed, closing the link with `]]` when it is open, the cursor after it. */
export function headingChoice(state: EditorState, label: string, from: number, to: number): TransactionSpec {
  const now = headingBeforeCursor(state, to);
  const closed = now?.closed ?? false;
  const end = closed ? Math.max(to, now!.to) : to;
  const insert = label + (closed ? "" : "]]");
  const skip = closed && state.sliceDoc(end, end + 2) === "]]" ? 2 : 0;
  return { changes: { from, to: end, insert }, selection: { anchor: from + insert.length + skip }, userEvent: "input.complete" };
}

/**
 * The suggestions for a link in the note at `path`: its notes (not itself) and files, each as its
 * shortest link, its folder as the detail. Notes rank before files, or after them for an embed,
 * and journal entries after both: they are rarely linked to, and their dates would come first.
 */
export function linkOptions(targets: LinkTargets, path: string, embed: boolean): Completion[] {
  const journal = targets.journal;
  // A file of the same name would win in an embed: the note's folder goes in then.
  const resolve = embed
    ? (target: string, from: string, paths: readonly string[]) => resolveEmbedNote(target, from, targets.files, paths)
    : resolveWikilink;
  const notes = targets.notes
    .filter((n) => n !== path)
    .map(
      (n): Completion => ({
        label: shortestWikilink(n, path, targets.notes, resolve),
        detail: noteFolder(n) || undefined,
        type: "note",
        boost: (journal && entryDate(n, journal) ? -1 : 1) - (embed ? 2 : 0),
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
export function linkCompletion(
  path: string,
  load: () => Promise<LinkTargets>,
  /** Another note's headings (none when it cannot be read). */
  noteHeadings: (path: string) => Promise<readonly OutlineHeading[]> = async () => [],
): CompletionSource {
  let targets: Promise<LinkTargets | null> | null = null;
  const loadTargets = () => (targets ??= load().catch(() => ((targets = null), null)));
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const heading = headingBeforeCursor(context.state, context.pos);
    if (heading) {
      let headings: readonly OutlineHeading[];
      if (!heading.target) headings = outline(context.state);
      else {
        const loaded = await loadTargets();
        const note = loaded && resolveWikilink(heading.target, path, loaded.notes);
        if (!note?.exists) return null;
        headings = note.path === path ? outline(context.state) : await noteHeadings(note.path);
      }
      const options = headingOptions(headings).map(
        (option): Completion => ({ ...option, apply: (view, completion, from, to) => view.dispatch(headingChoice(view.state, completion.label, from, to)) }),
      );
      if (!options.length) return null;
      return { from: heading.from, to: context.pos, options, validFor: /^[^[\]|\n]*$/ };
    }
    const found = linkBeforeCursor(context.state, context.pos);
    if (!found) return null;
    const loaded = await loadTargets();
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

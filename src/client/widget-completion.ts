/**
 * Writing a widget, or naming a code block's language, while editing (Requirements: 8, 27): suggestions on a fenced block's opening line,
 * from the settings' one description (shared/widgets.ts), and the mistakes marked there.
 *
 * - A letter typed after an opening fence (```` ```q ````, ```` ```ta ````, ```` ```py ````)
 *   offers `query`, `tags` and `list`, then the languages code blocks are coloured in; a bare fence
 *   offers nothing, so a plain code block is not in the way of Enter. Picking one in a block not
 *   yet closed closes it, the cursor on the empty line inside.
 * - On the opening line of a `query` or `tags` block: after a space, the settings not yet
 *   written, with what they do; after `name=`, its values (a word typed narrows them). A value
 *   already whole, at the end, offers nothing, so Enter still ends the line; Ctrl+Space, or a tap
 *   on a value, offers them all. Other code blocks, and a widget's body, get nothing. The list
 *   ends with Configure…, the Widget dialog (widget-dialog.ts) on this block, also the only
 *   suggestion where there are none (in a title, a number) when asked for with Ctrl+Space.
 * - A setting the widget would refuse is underlined, with the parser's message at the line's end,
 *   once the cursor has left the line (not while it is being typed).
 */
import { t } from "../shared/i18n";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { startCompletion } from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorSelection, EditorState, Range } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { keptSettings, readSettings, widgetBlock, WIDGET_KINDS, WIDGET_SETTINGS, widgetKind, type WidgetKind } from "../shared/widgets";
import { showWidgetDialog, type WidgetDraft } from "./widget-dialog";
import { languagesFor } from "./code-languages";

/** What each kind shows, beside it in the list. */
const KIND_DETAIL: Record<WidgetKind, () => string> = {
  query: () => t("widgetSuggest.query"),
  tags: () => t("widgetSuggest.tags"),
  list: () => t("widgetSuggest.list"),
};

/** The parsed tree up to `pos`: the opening line just typed must be in it. */
function tree(state: EditorState, pos: number) {
  return ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);
}

/** A fenced block's opening line: where its info (the language, the settings) starts and ends. */
export interface Opening {
  /** The FencedCode node. */
  block: SyntaxNode;
  /** The fence's own characters (```` ``` ````, `~~~~`), to close it the same way. */
  fence: string;
  /** What precedes the fence on its line (indentation, `> `), repeated on lines added inside. */
  prefix: string;
  infoFrom: number;
  infoTo: number;
}

/** The fenced block whose opening line `pos` is on, or null (another line, or no block). */
export function openingAt(state: EditorState, pos: number): Opening | null {
  const line = state.doc.lineAt(pos);
  // From the line's end, inside the block whatever `pos` is: at the line's start, the tree is
  // still before it.
  for (let node: SyntaxNode | null = tree(state, line.to).resolveInner(line.to, -1); node; node = node.parent) {
    if (node.name !== "FencedCode") continue;
    if (state.doc.lineAt(node.from).number !== line.number) return null;
    return opening(state, node);
  }
  return null;
}

function opening(state: EditorState, block: SyntaxNode): Opening | null {
  const mark = block.getChild("CodeMark");
  if (!mark) return null;
  const line = state.doc.lineAt(block.from);
  return {
    block,
    fence: state.sliceDoc(mark.from, mark.to),
    prefix: state.sliceDoc(line.from, mark.from),
    infoFrom: mark.to,
    infoTo: line.to,
  };
}

/** Whether a block has its closing fence (a block left open runs to the end of the note). */
function closed(state: EditorState, open: Opening): boolean {
  const marks = open.block.getChildren("CodeMark");
  return marks.length > 1 && state.doc.lineAt(marks.at(-1)!.from).number > state.doc.lineAt(open.block.from).number;
}

/** A setting on the opening line, as written so far: `name`, `name=`, `name=value`, `name="…`. */
interface Token {
  from: number;
  to: number;
  name: string;
  /** Where the value starts (after `=`), or null when there is no `=`. */
  value: number | null;
  quoted: boolean;
  /** For a quoted value: whether its closing `"` is there. */
  closedQuote: boolean;
}

/** The settings after the kind, with where each is (`from` is where the info's text starts). */
function tokens(text: string, from: number): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i]!)) {
      i++;
      continue;
    }
    const start = i;
    while (i < text.length && /[a-z]/.test(text[i]!)) i++;
    const name = text.slice(start, i);
    let value: number | null = null;
    let quoted = false;
    let closedQuote = false;
    if (text[i] === "=") {
      value = from + ++i;
      if (text[i] === '"') {
        quoted = true;
        const end = text.indexOf('"', i + 1);
        closedQuote = end >= 0;
        i = closedQuote ? end + 1 : text.length;
      }
    }
    while (i < text.length && !/\s/.test(text[i]!)) i++;
    out.push({ from: from + start, to: from + i, name, value, quoted, closedQuote });
  }
  return out;
}

/** The suggestions, for the note at `path` (the Widget dialog's preview leaves it out). */
export function widgetCompletion(path: string): (context: CompletionContext) => CompletionResult | null {
  return (context) => suggestions(context, path);
}

function suggestions(context: CompletionContext, path: string): CompletionResult | null {
  const { state, pos, explicit } = context;
  const open = openingAt(state, pos);
  if (!open || pos < open.infoFrom) return null;
  const info = state.sliceDoc(open.infoFrom, open.infoTo);
  const lead = info.length - info.trimStart().length;
  const kindFrom = open.infoFrom + lead;
  const kindTo = kindFrom + (/^\S*/.exec(info.slice(lead))?.[0].length ?? 0);
  if (pos <= kindTo && pos >= kindFrom) return infoOptions(state, open, kindFrom, kindTo, pos, explicit);
  const kind = widgetKind(info);
  if (!kind) return null;
  const result = settingOptions(state, kind, tokens(state.sliceDoc(kindTo, open.infoTo), kindTo), pos, explicit);
  // A list block has no dialog: its items are written in the note.
  if (kind === "list") return result;
  // Configure… ends the list; alone, only when asked for (Ctrl+Space, a tap).
  if (!result && !explicit) return null;
  const configure: Completion = {
    label: t("widgetSuggest.configure"),
    detail: t("widgetSuggest.configureDetail"),
    type: "widget",
    boost: -99,
    apply: (view: EditorView) => void configureWidget(view, open.block.from, path),
  };
  return result ? { ...result, options: [...result.options, configure] } : { from: pos, options: [configure], filter: false };
}

/** The level of the last heading before `pos` (1 when there is none: the note's title's). */
function headingAbove(state: EditorState, pos: number): number {
  let level = 1;
  tree(state, pos).iterate({
    to: pos,
    enter: (node) => {
      const m = /^(?:ATXHeading|SetextHeading)(\d)$/.exec(node.name);
      if (m && node.to <= pos) level = Number(m[1]);
      return node.name === "Document";
    },
  });
  return level;
}

/** The prefix of the lines inside a block: a list item's marker as spaces, a quote's `>` kept. */
export function innerPrefix(prefix: string): string {
  return prefix.replace(/(?:[-*+]|\d+[.)])(?=\s)/g, (m) => " ".repeat(m.length));
}

/** A widget's block as the dialog starts from it, and where it is, to write it back. */
export function readWidget(state: EditorState, at: number): { draft: WidgetDraft; dropped: string[]; open: Opening; from: number; to: number } | null {
  const open = openingAt(state, at);
  if (!open) return null;
  const info = state.sliceDoc(open.infoFrom, open.infoTo);
  const kind = widgetKind(info);
  if (!kind || kind === "list") return null;
  const first = state.doc.lineAt(open.block.from);
  let to = first.to;
  const body: string[] = [];
  // A block left open has no body of its own: the rest of the note is not its.
  if (closed(state, open)) {
    const last = state.doc.lineAt(open.block.getChildren("CodeMark").at(-1)!.from);
    to = last.to;
    for (let n = first.number + 1; n < last.number; n++) {
      const text = state.doc.line(n).text;
      body.push((open.prefix.includes(">") ? text.replace(/^[\s>]*/, "") : text).trim());
    }
  }
  const { settings, dropped } = keptSettings(kind, info);
  return { draft: { kind, settings, body: body.filter(Boolean).join("\n") }, dropped, open, from: first.from, to };
}

/** A search handed over by the Link dialog (link-dialog.ts): its text as the title, and where its link is, or would go. */
export interface WidgetSearch {
  query: string;
  title: string;
  from: number;
  to: number;
}

/** The block written from the dialog's draft, its lines inside indented or quoted as the block is. */
export function writeWidget(open: Opening, draft: WidgetDraft): string {
  const inner = innerPrefix(open.prefix);
  const lines = widgetBlock(draft.kind, draft.settings, draft.body, open.fence);
  return lines.map((line, i) => (i === 0 ? open.prefix : line ? inner : inner.trimEnd()) + line).join("\n");
}

/**
 * The toolbar's Widget button: an empty `query` block on an empty line, or after the cursor's
 * line (the selection is left alone), and where its opening line starts. With `search`, the block
 * holds it, and takes the place of the link it comes from when that is alone on its line.
 */
export function widgetInsertion(state: EditorState, search?: WidgetSearch): { from: number; to: number; insert: string; block: number } {
  const line = state.doc.lineAt(search?.from ?? state.selection.main.head);
  const blank = !(search ? state.sliceDoc(line.from, search.from) + state.sliceDoc(search.to, line.to) : line.text).trim();
  const from = blank ? line.from : line.to;
  const lead = blank ? "" : "\n";
  const block = search ? widgetBlock("query", search.title ? { title: search.title } : {}, search.query).join("\n") : "```query\n\n```";
  return { from, to: line.to, insert: lead + block, block: from + lead.length };
}

/**
 * Where the widget's block starts when `pos` is on any of its lines (the opening line, the body
 * or the closing fence), or null. A block left open has no body of its own, so only its opening
 * line counts: the rest of the note is not its.
 */
export function widgetBlockAt(state: EditorState, pos: number): number | null {
  const line = state.doc.lineAt(pos);
  for (let node: SyntaxNode | null = tree(state, line.to).resolveInner(line.to, -1); node; node = node.parent) {
    if (node.name !== "FencedCode") continue;
    const open = opening(state, node);
    const kind = open && widgetKind(state.sliceDoc(open.infoFrom, open.infoTo));
    if (!open || !kind || kind === "list") return null;
    if (!closed(state, open) && state.doc.lineAt(node.from).number !== line.number) return null;
    return node.from;
  }
  return null;
}

/**
 * The toolbar's Widget button: with the cursor on a line of a widget, the Widget dialog on that
 * widget; else it writes an empty block (widgetInsertion) and opens the dialog on it, as Configure… does.
 * Insert writes the widget into it; closing the dialog any other way takes the empty block out
 * again, so nothing is left behind. With `search`, a new widget on it, from the Link dialog.
 */
export function insertWidget(view: EditorView, path: string, search?: WidgetSearch): void {
  const existing = search ? null : widgetBlockAt(view.state, view.state.selection.main.head);
  if (existing !== null) {
    configureWidget(view, existing, path);
    return;
  }
  const { from, to, insert, block } = widgetInsertion(view.state, search);
  const { selection } = view.state;
  const replaced = view.state.sliceDoc(from, to);
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: block }, userEvent: "input" });
  configureWidget(view, block, path, { from, insert, replaced, selection });
}

/**
 * Configure… (and Fix… in view mode): the Widget dialog on the block at `at`, written back as one
 * change. With `fresh`, the block was just written (insertWidget) and goes again when the dialog
 * is closed without Insert, what it `replaced` and the `selection` before it coming back.
 */
export function configureWidget(view: EditorView, at: number, path: string, fresh?: { from: number; insert: string; replaced: string; selection: EditorSelection }): boolean {
  const read = readWidget(view.state, at);
  if (!read) return false;
  let written = false;
  showWidgetDialog(read.draft, {
    path,
    above: headingAbove(view.state, read.from),
    dropped: read.dropped,
    isNew: Boolean(fresh),
    fence: read.open.fence,
    onSet: (draft) => {
      written = true;
      // The block where it is now: the note may have changed under the dialog (a save, a reload).
      const now = readWidget(view.state, Math.min(read.from, view.state.doc.length));
      if (!now) return;
      const text = writeWidget(now.open, draft);
      view.dispatch({ changes: { from: now.from, to: now.to, insert: text }, selection: { anchor: now.from + text.length }, userEvent: "input", scrollIntoView: true });
    },
    onClose: () => {
      if (fresh && !written && view.state.sliceDoc(fresh.from, fresh.from + fresh.insert.length) === fresh.insert) {
        view.dispatch({ changes: { from: fresh.from, to: fresh.from + fresh.insert.length, insert: fresh.replaced }, selection: fresh.selection, userEvent: "delete" });
      }
      view.focus();
    },
  });
  return true;
}

/**
 * After a fence, for the word being typed (each one when asked for): `query` and `tags` first,
 * then the languages it may name (code-languages.ts), each with its name and its other words.
 * Only once a letter is typed, and only when the list has more than the word as typed: `js` whole
 * still offers `json` and `jsx`, a word nothing extends offers nothing, so Enter ends the line.
 */
function infoOptions(state: EditorState, open: Opening, from: number, to: number, pos: number, explicit: boolean): CompletionResult | null {
  const typed = state.sliceDoc(from, pos).toLowerCase();
  if (!explicit && (!/^[a-z][\w+#.-]*$/.test(typed) || pos !== to)) return null;
  const kinds = WIDGET_KINDS.filter((k) => k.startsWith(typed));
  const langs = languagesFor(typed).filter((l) => !(WIDGET_KINDS as readonly string[]).includes(l.word));
  const words = [...kinds, ...langs.map((l) => l.word)];
  if (!words.length || (!explicit && words.every((w) => w === typed) && langs.every((l) => !l.others.some((o) => o.startsWith(typed))))) return null;
  // A block not closed yet gets its closing fence, the cursor on the empty line inside.
  const write = (word: string) => (view: EditorView) => {
    const now = openingAt(view.state, from) ?? open;
    const close = !closed(view.state, now);
    // Inside a list item, the lines under it are indented past its marker; in a quote, they keep the `>`.
    const prefix = innerPrefix(now.prefix);
    const changes = [{ from, to, insert: word }, ...(close ? [{ from: now.infoTo, insert: `\n${prefix}\n${prefix}${now.fence}` }] : [])];
    const end = now.infoTo + word.length - (to - from);
    const anchor = close ? end + 1 + prefix.length : from + word.length;
    view.dispatch({ changes, selection: { anchor }, userEvent: "input.complete" });
  };
  const options: Completion[] = [
    ...kinds.map((kind, i) => ({ label: kind, detail: KIND_DETAIL[kind](), type: "widget", boost: 99 - i, apply: write(kind) })),
    ...langs.map((l, i) => ({
      label: l.word,
      detail: l.others.length ? `${l.name} (${l.others.join(", ")})` : l.name,
      type: "language",
      boost: -i,
      apply: write(l.word),
    })),
  ];
  return { from, to, options, filter: false };
}

/** The settings not yet written, or a setting's values, for where the cursor is on the line. */
function settingOptions(state: EditorState, kind: WidgetKind, list: Token[], pos: number, explicit: boolean): CompletionResult | null {
  const specs = WIDGET_SETTINGS[kind];
  const at = list.find((t) => t.from <= pos && pos <= t.to);
  // In a quoted title: words, not settings.
  if (at?.quoted && at.value !== null && pos > at.value && (!at.closedQuote || pos < at.to)) return null;
  if (!at || at.value === null || pos < at.value) {
    // A setting's name: what is typed of it narrows the list.
    const from = at?.from ?? pos;
    const typed = state.sliceDoc(from, pos);
    if (!/^[a-z]*$/.test(typed)) return null;
    const written = new Set(list.filter((t) => t !== at).map((t) => t.name));
    const to = at ? (at.value ?? at.to) : pos;
    const options: Completion[] = specs
      .filter((s) => !written.has(s.name) && s.name.startsWith(typed))
      .map((spec, i) => ({
        label: `${spec.name}=`,
        detail: spec.help,
        type: "widget",
        boost: -i,
        apply: (view: EditorView) => {
          // A title's quotes go round the cursor; a value already there stays.
          const quotes = spec.type === "text" && !(at && at.value !== null);
          const insert = `${spec.name}=${quotes ? '""' : ""}`;
          view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + spec.name.length + 1 + (quotes ? 1 : 0) }, userEvent: "input.complete" });
          if (spec.type === "choice" && !(at && at.value !== null && at.to > at.value)) startCompletion(view);
        },
      }));
    return options.length ? { from, to, options, filter: false } : null;
  }
  // A setting's value: only for a setting with a list of them.
  const spec = specs.find((s) => s.name === at.name);
  if (spec?.type !== "choice" || !spec.values) return null;
  const typed = state.sliceDoc(at.value, pos);
  const whole = state.sliceDoc(at.value, at.to);
  const values = spec.values.map((v) => v.value);
  const narrowing = pos === at.to && !values.includes(typed) && values.some((v) => v.startsWith(typed));
  if (!explicit && !narrowing) return null;
  const options: Completion[] = spec.values
    .filter((v) => !narrowing || v.value.startsWith(typed))
    .map((v, i) => ({
      label: v.value,
      detail: v.label + (v.value === spec.default ? " (default)" : ""),
      type: "widget",
      boost: v.value === whole ? 1 : -i,
      apply: (view: EditorView) => {
        view.dispatch({ changes: { from: at.value!, to: at.to, insert: v.value }, selection: { anchor: at.value! + v.value.length }, userEvent: "input.complete" });
      },
    }));
  return options.length ? { from: at.value, to: at.to, options, filter: false } : null;
}

/** Whether `pos` is on a value of a widget's setting, for a tap to offer the others. */
export function widgetValueAt(state: EditorState, pos: number): boolean {
  const open = openingAt(state, pos);
  if (!open || pos <= open.infoFrom) return false;
  const kind = widgetKind(state.sliceDoc(open.infoFrom, open.infoTo));
  if (!kind) return false;
  const info = state.sliceDoc(open.infoFrom, open.infoTo);
  const kindTo = open.infoFrom + (/^\s*\S*/.exec(info)?.[0].length ?? 0);
  const at = tokens(state.sliceDoc(kindTo, open.infoTo), kindTo).find((t) => t.value !== null && t.value <= pos && pos <= t.to);
  return Boolean(at && WIDGET_SETTINGS[kind].find((s) => s.name === at.name)?.type === "choice");
}

/** A widget's opening line the parser refuses: where its settings are, and why. */
export interface WidgetMistake {
  from: number;
  to: number;
  error: string;
}

/** The widgets' opening lines with a mistake, between `from` and `to`. */
export function widgetMistakes(state: EditorState, from: number, to: number): WidgetMistake[] {
  const out: WidgetMistake[] = [];
  tree(state, to).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name !== "FencedCode") return;
      const open = opening(state, node.node);
      if (!open) return false;
      const info = state.sliceDoc(open.infoFrom, open.infoTo);
      const kind = widgetKind(info);
      if (!kind) return false;
      const read = readSettings(kind, info);
      if ("error" in read) {
        const start = open.infoFrom + (/^\s*\S*\s*/.exec(info)?.[0].length ?? 0);
        out.push({ from: start, to: open.infoTo, error: read.error });
      }
      return false;
    },
  });
  return out;
}

class MistakeNote extends WidgetType {
  constructor(readonly error: string) {
    super();
  }
  override eq(other: MistakeNote): boolean {
    return other.error === this.error;
  }
  toDOM(): HTMLElement {
    const note = document.createElement("span");
    note.className = "cm-widget-mistake-note";
    note.textContent = this.error;
    return note;
  }
}

/** The mistakes underlined, their message after them, except on the line with the cursor. */
function mistakeDecorations(view: EditorView): DecorationSet {
  const cursorLines = new Set(view.state.selection.ranges.map((r) => view.state.doc.lineAt(r.head).number));
  const decos: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (const m of widgetMistakes(view.state, from, to)) {
      if (cursorLines.has(view.state.doc.lineAt(m.from).number)) continue;
      if (m.to > m.from) decos.push(Decoration.mark({ class: "cm-widget-mistake", attributes: { title: m.error } }).range(m.from, m.to));
      decos.push(Decoration.widget({ widget: new MistakeNote(m.error), side: 1 }).range(m.to));
    }
  }
  return Decoration.set(decos, true);
}

export const widgetMistakesPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = mistakeDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.decorations = mistakeDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

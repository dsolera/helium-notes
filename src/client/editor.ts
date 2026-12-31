/**
 * The note editor: CodeMirror 6 with Markdown (GFM) highlighting. Loaded only when a note
 * enters edit mode (Requirements: Stack 9), through a dynamic import in views.ts.
 *
 * The editor uses the page font, sizes and colours, and the same heading sizes as view mode,
 * so a note looks the same in both. On touch screens the native selection and caret are kept (no
 * drawSelection): they behave best with the Android and iOS on-screen keyboards. On a computer the
 * editor draws them itself, as it must to show several selections: Alt-drag selects a column.
 */
import { type CompletionContext, autocompletion, startCompletion } from "@codemirror/autocomplete";
import { taskCompletion } from "./task-completion";
import { dueCompletion } from "./due-completion";
import { checklistCompletion, toggleChecklist } from "./checklist-completion";
import { repeatCompletion } from "./repeat-completion";
import { configureWidget, insertWidget, widgetCompletion, widgetMistakesPlugin } from "./widget-completion";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, indentWithTab, moveLineDown, moveLineUp, redo, redoDepth, simplifySelection, undo, undoDepth } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { EditorState, Prec, type TransactionSpec } from "@codemirror/state";
import { asLf, usesCrlf, withEndings } from "../shared/line-endings";
import { crosshairCursor, drawSelection, EditorView, keymap, type KeyBinding } from "@codemirror/view";
import { classHighlighter, tags as t } from "@lezer/highlight";
import { api, NetworkError } from "./api";
import { keptIndex, keptNote, keptNotes } from "./offline-notes";
import { drafts } from "./drafts";
import { h } from "./dom";
import { showHelpDialog } from "./help";
import {
  continueList,
  moveItem,
  nestList,
  emptiedFirstItem,
  renumberAfterDelete,
  renumberAfterSplit,
  cycleHeading,
  insertCodeBlock,
  insertDue,
  insertRepeat,
  insertTag,
  toggleList,
  toggleQuote,
  toggleTask,
  toggleWrap,
} from "./editor-commands";
import { screenColumnSelection } from "./editor-columns";
import { outline, type OutlineHeading } from "./editor-outline";
import { cellAddress } from "./editor-cell";
import { addColumn, addRow, cycleAlign, deleteColumn, deleteRow, insertTable, moveCell, moveRow, tableEnter, tidyTable } from "./editor-table";
import { closeFind, findExtension, findNext, findPrevious, openFind, searchPanelOpen } from "./editor-find";
import { hangingIndentPlugin } from "./editor-indent";
import { noteSpacingPlugin } from "./editor-spacing";
import { atAttributePlace, attributeOnLine, editContext, PLAIN, sameContext, type EditContext } from "./toolbar-context";
import { suggestOnTap } from "./editor-tap";
import { htmlToMarkdown } from "./paste-html";
import { pasteIntoList } from "./paste-list";
import { loadSuggestData } from "./query-suggest";
import { searchLinkCompletion } from "./search-link-completion";
import { linkCompletion, type LinkTargets } from "./link-completion";
import { insertNoteLink } from "./link-dialog";
import { iconCompletion, iconOption } from "./icon-completion";
import { insertIcon } from "./icon-dialog";
import { insertWebLink } from "./web-link-dialog";
import { openLinks } from "./editor-open-link";
import { outsideCode } from "./code-guard";
import { boldMarks } from "./editor-bold";
import { knownJournal } from "./journal";
import { placeholderCompletion, placeholderMarks } from "./placeholder-completion";
import { tagCompletion, type TagCount } from "./tag-completion";
import { changedRange } from "./text-diff";
import { fenceLanguage, NOTE_SYNTAX } from "./markdown-code";
import { attributeCloseTag, attributeNameTag, attributeOpenTag, attributeTag, Frontmatter, hashtagTag, highlightTag, iconTag, mathTag } from "./markdown-syntax";

/** The actions of the formatting toolbar. */
export type EditorAction =
  | "undo"
  | "redo"
  | "task"
  | "wikilink"
  | "tag"
  | "due"
  | "repeat"
  | "indent"
  | "outdent"
  | "location"
  | "attach"
  | "heading"
  | "bold"
  | "italic"
  | "strike"
  | "highlight"
  | "link"
  | "quote"
  | "bullets"
  | "numbers"
  | "code"
  | "codeblock"
  | "widget"
  | "checklist"
  | "icon"
  | "help"
  | "find"
  | "table"
  | "rowAbove"
  | "rowBelow"
  | "rowDelete"
  | "columnLeft"
  | "columnRight"
  | "columnDelete"
  | "align"
  | "tidy";

/**
 * Where the links to files being attached go: a place in the text that follows the edits made
 * while they upload, so typing on meanwhile neither moves the link nor is split by it.
 */
export interface Insertion {
  /**
   * Inserts `text` there, and the place moves after it, for the next file. A `block` (an
   * image) gets a line of its own; other text is kept apart from the words around it by a space.
   * With `follow`, a cursor left at the place moves after the text, so typing goes on after it.
   */
  insert(text: string, block: boolean, follow?: boolean): void;
  /** Stops following the edits: the files are done. */
  release(): void;
}

export interface EditorOptions {
  /** Files pasted, dropped or picked (the toolbar's attachment button), to attach at `at`. */
  onFiles?: (files: File[], at: Insertion) => void;
  /** The toolbar's location button, at the cursor: the position goes `at` once known. */
  onLocate?: (at: Insertion) => void;
  /** Mod+Enter or Escape: leave the editor, as Done does. */
  onDone?: () => void;
  /**
   * Whether there is an edit to undo, and one to redo, each time either changes (the toolbar's
   * Undo and Redo). Both are false until the first edit.
   */
  onHistory?: (undo: boolean, redo: boolean) => void;
  /** Mod+S: save now (the note is saved as it is typed anyway); never the browser's "Save page". */
  onSave?: () => void;
  /** The note being edited (its path, without `.md`): links are suggested as written from it. */
  path?: string;
  /** Where the Find bar goes (toolbar.ts gives a place outside the note); in the editor without it. */
  findHost?: HTMLElement;
  /** The Find bar opened or closed (the toolbar's Find button shows it). */
  onFind?: (open: boolean) => void;
  /** A template (template-view.ts): its placeholders suggested after `{{`, and marked. */
  template?: boolean;
  /** Whether `{{folder: …}}` is among them (it is unless false): not in Journal, which ignores it. */
  templateFolder?: boolean;
  /**
   * The cursor went into a table, out of one, or to a column aligned otherwise (null: not in a
   * table). The computer's toolbar shows the table controls in place of the blocks.
   */
  onContext?: (context: EditContext) => void;
  /**
   * The parser got further through the text without an edit (a long note is parsed a part at a
   * time, in the background): what is read from the syntax tree, such as the headings, may have
   * changed.
   */
  onParsed?: () => void;
}

/** Runs a table command (editor-table.ts); false outside a table, or where it does not apply. */
function tableCommand(view: EditorView, command: (state: EditorState) => TransactionSpec | null): boolean {
  if (view.state.readOnly) return false;
  const spec = command(view.state);
  if (spec) view.dispatch(spec);
  return Boolean(spec);
}

/**
 * Moving up and down (Alt+↑/↓): a table's rows (moveRow), else list items with
 * their sub-items (moveItem), else lines (CodeMirror's own).
 */
function move(view: EditorView, up: boolean): boolean {
  if (view.state.readOnly) return false;
  return tableCommand(view, (s) => moveRow(s, up)) || tableCommand(view, (s) => moveItem(s, up)) || (up ? moveLineUp : moveLineDown)(view);
}

/** Nests or un-nests the selected list items (nestList); false when it does not apply. */
function nest(view: EditorView, deeper: boolean): boolean {
  if (view.state.readOnly) return false;
  const spec = nestList(view.state, deeper);
  if (spec) view.dispatch(spec);
  return Boolean(spec);
}

/**
 * The editor's own shortcuts, ahead of CodeMirror's defaults (whose Mod+I and Mod+Enter they
 * replace). Mod is Ctrl, or ⌘ on a Mac. Escape reaches Done only when the suggestions (tags, links) are
 * closed, their keymap coming first and closing them, Find is closed (it closes Find first) and
 * there is one selection.
 * Mod+F, Mod+G and F3 are Find's here, not the browser's, whose find misses the lines of a long
 * note that the editor has not drawn.
 */
function shortcuts(options: EditorOptions): KeyBinding[] {
  const command = (spec: (state: EditorState) => TransactionSpec) => (view: EditorView) => (view.dispatch(spec(view.state)), true);
  const call = (fn?: () => void) => () => (fn?.(), Boolean(fn));
  return [
    { key: "Mod-Enter", run: call(options.onDone) },
    // Several selections (a column) go back to one before Escape means Done.
    { key: "Escape", run: (view) => closeFind(view) || (view.state.selection.ranges.length > 1 && simplifySelection(view)) || call(options.onDone)() },
    { key: "Mod-f", run: (view) => (openFind(view), true), preventDefault: true },
    { key: "F3", run: findNext, shift: findPrevious, preventDefault: true },
    { key: "Mod-g", run: findNext, shift: findPrevious, preventDefault: true },
    { key: "Mod-s", run: call(options.onSave), preventDefault: true },
    { key: "Mod-b", run: command((s) => toggleWrap(s, "**")) },
    { key: "Mod-i", run: command((s) => toggleWrap(s, "*")) },
    { key: "Mod-e", run: command((s) => toggleWrap(s, "`")) },
    // As in Slack and Teams; Firefox's own Ctrl+Shift+X (switch text direction) gives way.
    { key: "Mod-Shift-x", run: command((s) => toggleWrap(s, "~~")) },
    { key: "Mod-k", run: (view) => (insertWebLink(view), true) },
  ];
}

/** A place in the text: a line and a column, from 0. */
export interface Cursor {
  line: number;
  column: number;
}

export interface Editor {
  /** The note's text, with its original line endings. */
  content(): string;
  /** Replaces the whole text (for example with the other version after a conflict). */
  setContent(content: string): void;
  /** Focuses the editor; with `atEnd`, the cursor goes after the last character (scrolled into view). */
  focus(atEnd?: boolean): void;
  /** Puts the cursor at the start of a line (from 0), scrolled to `margin` px below the top, and focuses. */
  focusLine(line: number, margin: number): void;
  /** The line (from 0) shown at `y` px from the top of the window, or the nearest one. */
  lineAt(y: number): number;
  /** The note's headings, for the table of contents. */
  headings(): OutlineHeading[];
  /** Where a line (from 0) starts, in px from the top of the window (estimated for lines not drawn). */
  lineTop(line: number): number;
  /** Scrolls a line (from 0) to `y` px from the top of the window, leaving the cursor and the focus where they are. */
  scrollToLine(line: number, y: number): void;
  /** How far the text is scrolled, in px: the page and the box it scrolls in, if any. */
  scrolled(): number;
  /** Where the cursor is: its line and column (from 0). */
  cursor(): Cursor;
  /** Puts the cursor back there (kept within the text), scrolled into view, and focuses. */
  focusCursor(at: Cursor): void;
  /** Runs a toolbar action on the selection. */
  run(action: EditorAction): void;
  /** Opens the Widget dialog on the widget whose block starts on `line` (from 0); false when there is none. */
  configureWidget(line: number): boolean;
  destroy(): void;
}

const highlight = HighlightStyle.define([
  { tag: highlightTag, backgroundColor: "var(--mark-bg)", color: "var(--mark-fg)" },
  // The same pill as in view mode: one CSS class for both (styles.css).
  { tag: hashtagTag, class: "hashtag" },
  // Attributes: the same pill as in view mode, with the brackets and the name dimmed. The pill
  // is drawn in pieces (one span per part): only the brackets carry its rounded ends.
  { tag: attributeTag, class: "attribute" },
  { tag: attributeNameTag, class: "attribute-name" },
  { tag: attributeOpenTag, class: "attribute-mark attribute-open" },
  { tag: attributeCloseTag, class: "attribute-mark attribute-close" },
  { tag: t.heading1, fontSize: "1.75rem", fontWeight: "var(--weight-strong)", color: "var(--heading)" },
  { tag: t.heading2, fontSize: "1.5rem", fontWeight: "var(--weight-strong)", color: "var(--heading)" },
  { tag: t.heading3, fontSize: "1.25rem", fontWeight: "var(--weight-strong)", color: "var(--heading)" },
  { tag: [t.heading4, t.heading5, t.heading6], fontSize: "1.125rem", fontWeight: "var(--weight-strong)", color: "var(--heading)" },
  { tag: t.strong, fontWeight: "var(--weight-strong)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--strike)" },
  { tag: [t.link, t.url], color: "var(--accent)" },
  { tag: t.monospace, backgroundColor: "var(--code-bg)", borderRadius: "0.25rem" },
  // Math (Requirements: 48): its TeX in a code colour, the dollars dimmed (processingInstruction).
  { tag: mathTag, color: "var(--code-number)" },
  // Icons (Requirements: 51): in the accent colour, as written; drawn in view mode only.
  { tag: iconTag, color: "var(--accent)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--muted)" },
  { tag: t.quote, color: "var(--muted)" },
]);

/**
 * On a computer, column selection: Alt-drag (Option on a Mac; Alt+Shift too, for Linux desktops
 * that move windows with Alt-drag) selects a rectangle of text as it is on screen, one selection per
 * row, wrapped lines too (editor-columns.ts), the cursor a crosshair while Alt is held. Typing, deleting, copying and pasting then work on every line, and a
 * column copied pastes line by line into another of the same height (CodeMirror's own). Ctrl+Alt+↑
 * and ↓ add a cursor above or below. Several selections need the editor to draw them; touch screens
 * keep the native ones (see the top of this file), so none of this is there.
 */
function columnSelection() {
  if (matchMedia("(pointer: coarse)").matches) return [];
  return [EditorState.allowMultipleSelections.of(true), drawSelection(), screenColumnSelection, crosshairCursor()];
}

const theme = EditorView.theme({
  "&": { color: "inherit", backgroundColor: "transparent", fontSize: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.5", overflow: "visible" },
  ".cm-content": { padding: "0 0 40vh", caretColor: "var(--fg)" },
  ".cm-line": { padding: "0" },
  // Tag suggestions: the app's font and colours, rows tall enough to tap.
  ".cm-tooltip.cm-tooltip-autocomplete": {
    border: "1px solid var(--border)",
    borderRadius: "0.5rem",
    backgroundColor: "var(--bg)",
    boxShadow: "0 8px 24px rgb(0 0 0 / 0.2)",
    overflow: "hidden",
    // Buttons, not text: a finger scrolling the list on a phone would select the text of a row.
    WebkitUserSelect: "none",
    userSelect: "none",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", maxHeight: "min(15rem, 40vh)", minWidth: "12rem", maxWidth: "min(36rem, calc(100vw - 2rem))" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    minHeight: "44px",
    padding: "0.25rem 0.75rem",
    color: "var(--tag-fg)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-fg)" },
  // A long detail (a widget setting's help) wraps under itself, the label kept on one line.
  ".cm-completionLabel": { flex: "1 0 auto", whiteSpace: "nowrap" },
  ".cm-completionDetail": { fontStyle: "normal", color: "var(--muted)", fontSize: "0.875rem", whiteSpace: "normal", textAlign: "right", minWidth: "0" },
  "li[aria-selected] .cm-completionDetail": { color: "inherit" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "var(--weight-strong)" },
  // An icon suggestion's icon (icon-completion.ts), a little larger than the text, in its colour.
  ".cm-completionIcon-svg": { display: "inline-flex", justifyContent: "center", width: "1.5em", fontSize: "1.25em", flex: "none" },
  // Find (editor-find.ts): the matches, the current one, and the part "In selection" searches.
  // A theme's rules take precedence over the base theme's, CodeMirror's own colours for these.
  ".cm-searchMatch": { backgroundColor: "var(--find-bg)", borderRadius: "0.125rem" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--find-current-bg)", outline: "1px solid var(--accent)" },
  ".cm-findScope": { backgroundColor: "var(--surface)" },
  // A widget's setting refused (widget-completion.ts): underlined, the reason after it, small.
  ".cm-widget-mistake": { textDecoration: "underline wavy var(--danger)", textUnderlineOffset: "0.2em" },
  ".cm-widget-mistake-note": { color: "var(--danger)", fontSize: "0.85em", marginLeft: "1ch" },
  // Selections and caret drawn by the editor, on a computer (columnSelection). The selection
  // goes over the text, see-through: behind it, every pill, inline code and highlight covered it
  // with its own background. CodeMirror sets its z-index inline, hence !important; clicks and
  // drags go through it to the text.
  ".cm-cursor, .cm-dropCursor": { borderLeft: "1.5px solid var(--fg)" },
  ".cm-selectionLayer": { zIndex: "1 !important", pointerEvents: "none" },
  ".cm-selectionBackground": { backgroundColor: "var(--selection-unfocused-bg)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--selection-bg)" },
});

/**
 * Files from a paste, or null to let the editor paste text: when the clipboard also has text,
 * the text wins (an office app puts a picture of the copied text next to the text itself).
 * A pasted image has no name of its own ("image.png"): attaching names it (attachment-names.ts).
 */
function pastedFiles(data: DataTransfer | null): File[] | null {
  if (!data?.files.length || data.getData("text/plain").trim()) return null;
  return [...data.files];
}

/** Where pasted text is code: it goes in as it is, never converted from HTML. */
const CODE_NODES = new Set(["FencedCode", "CodeBlock", "CodeText", "InlineCode", "CodeInfo"]);

function inCode(state: EditorState, pos: number): boolean {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (CODE_NODES.has(node.name)) return true;
  }
  return false;
}

/**
 * Rich text pasted from another app, as Markdown (paste-html.ts), or null to let the editor paste
 * the plain text: inside code, into several selections, and when the HTML carries no formatting. Ctrl+Shift+V (paste as
 * plain text) brings no HTML, so it always pastes plain text.
 */
function pastedMarkdown(data: DataTransfer | null, state: EditorState): string | null {
  const html = data?.getData("text/html");
  // A column (several selections): CodeMirror pastes the plain text, a line in each.
  if (!html || state.selection.ranges.length > 1 || inCode(state, state.selection.main.head)) return null;
  return htmlToMarkdown(html);
}

/** The nearest ancestor that scrolls (the note's box while editing on a touch screen), or null: the page. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export function createEditor(
  parent: HTMLElement,
  content: string,
  onChange: (content: string) => void,
  options: EditorOptions = {},
): Editor {
  // The editor works in LF: CodeMirror splits the text on any line ending (\r\n, \r, \n) and
  // joins it with \n, so text pasted or typed is always split into lines. A note written with
  // CRLF is given back with CRLF (`written`), and one mixing both with the one most of its lines
  // have (shared/line-endings.ts). (A CRLF line separator in the editor left lines pasted with \n
  // inside one line, and table edits counted its two characters where the editor counts one.)
  const crlf = usesCrlf(content);
  const written = (text: string) => withEndings(text, crlf);
  /** Places waiting for attachments' links, moved by every edit (see Insertion). */
  const places = new Set<{ pos: number }>();
  /** Whether there is an edit to undo, and one to redo, as last reported (onHistory). */
  let undoRedo: [boolean, boolean] = [false, false];
  /** Where the cursor is, as last reported (onContext). */
  let context: EditContext = PLAIN;
  const reportContext = (state: EditorState) => {
    if (!options.onContext) return;
    const now = editContext(state);
    if (!sameContext(now, context)) options.onContext((context = now));
  };

  function insertion(pos: number): Insertion {
    const place = { pos };
    places.add(place);
    return {
      insert(text, block, follow = false) {
        if (!places.has(place)) return;
        const at = Math.min(place.pos, view.state.doc.length);
        const before = view.state.sliceDoc(at - 1, at);
        const after = view.state.sliceDoc(at, at + 1);
        const [prefix, suffix] = block
          ? [before && before !== "\n" ? "\n" : "", after && after !== "\n" ? "\n" : ""]
          : [before && !/\s/.test(before) ? " " : "", after && !/\s/.test(after) ? " " : ""];
        const end = at + prefix.length + text.length;
        const cursor = view.state.selection.main;
        const moveCursor = follow && view.state.selection.ranges.length === 1 && cursor.empty && cursor.head === at;
        view.dispatch({ changes: { from: at, insert: prefix + text + suffix }, selection: moveCursor ? { anchor: end } : undefined, scrollIntoView: moveCursor });
        place.pos = end;
      },
      release: () => void places.delete(place),
    };
  }

  function attach(files: File[], pos: number): void {
    if (files.length && options.onFiles) options.onFiles(files, insertion(pos));
  }

  /** The file picker (with the camera, on phones), for the toolbar's attachment button. */
  function pickFiles(): void {
    const input = h("input", { type: "file", multiple: true, hidden: true });
    const pos = view.state.selection.main.head;
    input.addEventListener("change", () => {
      attach([...(input.files ?? [])], pos);
      input.remove();
    });
    input.addEventListener("cancel", () => input.remove());
    // Some browsers only open the picker for an input that is in the page.
    document.body.append(input);
    input.click();
  }

  // Code blocks are coloured by their language's grammar, loaded when first used, with the same
  // classes and colours as in view mode (code-highlight.ts); Markdown by Helium Notes' own
  // (markdown-code.ts). HTML: only the tags view mode allows are marked, the rest is text
  // (HtmlTags), and `<` offers no HTML tags. Also parses other notes for their headings.
  const noteLanguage = markdown({
    base: markdownLanguage,
    codeLanguages: fenceLanguage,
    completeHTMLTags: false,
    extensions: [Frontmatter, ...NOTE_SYNTAX],
  });
  /** Other notes' headings, for suggestions after `[[Note#`. */
  const otherHeadings = new Map<string, Promise<OutlineHeading[]>>();

  /**
   * The notes and files links are made to. Offline (Requirements: 34): those last listed on this
   * device, with the notes created offline; tags need the server (none suggested).
   */
  const loadTargets = (): Promise<LinkTargets> =>
    api<{ notes: { path: string; modified?: number }[]; files?: string[] }>("GET", "/api/notes").then(
      (r) => ({
        notes: r.notes.map((n) => n.path),
        files: r.files ?? [],
        journal: knownJournal()?.folder ?? null,
        modified: new Map(r.notes.map((n) => [n.path, n.modified ?? 0])),
      }),
      async (err) => {
        if (!(err instanceof NetworkError)) throw err;
        const index = await keptIndex();
        const created = drafts.paths().filter((p) => drafts.get(p)?.base === null && !index.notes.includes(p));
        return { notes: [...index.notes, ...created], files: index.files, journal: knownJournal()?.folder ?? null };
      },
    );

  /** Another note's headings (offline, from its kept copy), read once per editor, parsed as the editor would. */
  function noteHeadings(path: string): Promise<OutlineHeading[]> {
    let found = otherHeadings.get(path);
    if (!found) {
      found = api<{ content: string }>("GET", `/api/note?path=${encodeURIComponent(path)}`)
        .catch(async (err) => {
          const kept = err instanceof NetworkError ? await keptNote(path) : null;
          if (!kept) throw err;
          return kept;
        })
        .then((note) => outline(EditorState.create({ doc: note.content, extensions: noteLanguage }), 500))
        .catch(() => (otherHeadings.delete(path), []));
      otherHeadings.set(path, found);
    }
    return found;
  }

  /** The toolbar's note link button: the Link dialog (link-dialog.ts). Offline, when each note changed is in the kept copies. */
  function openLinkDialog(): void {
    const path = options.path ?? "";
    insertNoteLink(view, {
      path,
      load: async () => {
        const targets = await loadTargets();
        return targets.modified ? targets : { ...targets, modified: new Map((await keptNotes()).map((n) => [n.path, n.modified ?? 0])) };
      },
      headings: async (note) => (note === path ? outline(view.state) : noteHeadings(note)),
    });
  }

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      extensions: [
        history(),
        // Deleting an item that is not the last of a numbered list numbers the rest again, in the
        // same change, so one Undo brings both back (editor-commands.ts). A first item emptied
        // before its line is deleted is remembered, so the rest starts from its number. A list
        // split in two numbers its lower part from 1, the same way.
        emptiedFirstItem,
        EditorState.transactionFilter.of((tr) => {
          const renumber = renumberAfterDelete(tr) ?? renumberAfterSplit(tr);
          return renumber ? [tr, renumber] : tr;
        }),
        columnSelection(),
        // In a table, Tab and Shift+Tab go from cell to cell, and Alt+↑/↓ move rows, never out of
        // it (editor-table.ts). Elsewhere Tab and Shift+Tab nest list items under their parent's
        // text (editor-commands.ts), else indent as CodeMirror does (indentWithTab); Alt+↑/↓
        // move list items with their sub-items, else lines (move).
        keymap.of([
          ...shortcuts(options),
          { key: "Alt-ArrowUp", run: (view) => move(view, true) },
          { key: "Alt-ArrowDown", run: (view) => move(view, false) },
          ...defaultKeymap,
          ...historyKeymap,
          { key: "Tab", run: (view) => tableCommand(view, (s) => moveCell(s, true)) || nest(view, true) },
          { key: "Shift-Tab", run: (view) => tableCommand(view, (s) => moveCell(s, false)) || nest(view, false) },
          indentWithTab,
        ]),
        // Enter adds a table row (editor-table.ts), or continues lists as Markdown's own Enter
        // does, with the space after a marker kept (editor-commands.ts); ahead of that one, which
        // markdown() adds at high precedence.
        Prec.high(
          keymap.of([
            {
              key: "Enter",
              run: (view) => tableCommand(view, tableEnter) || tableCommand(view, continueList),
            },
          ]),
        ),
        // Helium Notes' Markdown (noteLanguage, above).
        noteLanguage,
        // After #, the tags of every note, most used first (tag-completion.ts). After [[ or ![[,
        // the notes and files, and after [[# or [[Note#, that note's headings (link-completion.ts). After a list marker and [, the task boxes
        // (task-completion.ts). In a [due: …] value, dates (due-completion.ts); in [repeat: …],
        // the rules, and a dialog for others (repeat-completion.ts); in [list: …], a checklist and its
        // options (checklist-completion.ts). On a fenced block's opening
        // line, the widgets and their settings (widget-completion.ts). After icon:, the icons
        // (icon-completion.ts).
        autocompletion({
          override: [
            ...(options.template ? [(context: CompletionContext) => placeholderCompletion(context, options.templateFolder)] : []),
            // A block's first line, nothing inside it.
            widgetCompletion(options.path ?? ""),
            // None in code, nor started by it (code-guard.ts); icons in Mermaid's blocks.
            outsideCode(iconCompletion(), { blocks: true }),
            ...[
              taskCompletion,
              (context: CompletionContext) => dueCompletion(context),
              repeatCompletion,
              checklistCompletion,
              tagCompletion(() => api<{ tags: TagCount[] }>("GET", "/api/tags").then((r) => r.tags)),
              // After [[?, the search box's suggestions (search-link-completion.ts).
              searchLinkCompletion(loadSuggestData),
              linkCompletion(options.path ?? "", loadTargets, noteHeadings),
            ].map((source) => outsideCode(source)),
          ],
          icons: false,
          // An icon suggestion shows its icon before its name (icon-completion.ts).
          addToOptions: [{ render: iconOption, position: 20 }],
        }),
        // Blank lines and headings spaced as in view mode (editor-spacing.ts).
        noteSpacingPlugin,
        options.template ? placeholderMarks : [],
        // The address of the cursor's cell in a table with calculations (editor-cell.ts).
        cellAddress,
        // Bold written with `**` in full black or white, as in view mode (editor-bold.ts).
        boldMarks,
        // Find and replace, its bar outside the note (editor-find.ts).
        findExtension({ host: options.findHost, onToggle: options.onFind }),
        // List items wrap under their text, past the marker and task box (editor-indent.ts).
        hangingIndentPlugin,
        // A widget's settings the parser refuses, marked on its opening line (widget-completion.ts).
        widgetMistakesPlugin,
        syntaxHighlighting(highlight),
        syntaxHighlighting(classHighlighter),
        EditorView.lineWrapping,
        // On a computer the page scrolls under the top bar, which has the toolbar while editing:
        // keep the cursor clear of it. On touch screens the note scrolls in its own box below it.
        EditorView.scrollMargins.of(() => {
          if (matchMedia("(pointer: coarse)").matches) return null;
          const bar = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;
          return { top: Math.max(0, bar) + 8 };
        }),
        EditorView.contentAttributes.of({ autocapitalize: "sentences", autocorrect: "on", spellcheck: "true" }),
        theme,
        EditorView.updateListener.of((update) => {
          if (!update.transactions.length) return;
          const can: [boolean, boolean] = [undoDepth(update.state) > 0, redoDepth(update.state) > 0];
          if (can[0] !== undoRedo[0] || can[1] !== undoRedo[1]) options.onHistory?.(...(undoRedo = can));
        }),
        EditorView.updateListener.of((update) => {
          if (options.onParsed && !update.docChanged && syntaxTree(update.state) !== syntaxTree(update.startState)) options.onParsed();
        }),
        // In a list, a table, code or other text, for the toolbar's buttons.
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) reportContext(update.state);
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          // Text typed where a link will go stays after the link.
          for (const place of places) place.pos = update.changes.mapPos(place.pos, -1);
          onChange(written(update.state.sliceDoc()));
        }),
        // A phone keyboard's own clipboard types the text in, without a paste event.
        EditorView.inputHandler.of((view, from, to, text) => {
          const items = /\S\n|\n\S/.test(text) && view.state.selection.ranges.length === 1 ? pasteIntoList(view.state, text, from, to) : null;
          if (items) view.dispatch(items);
          return items !== null;
        }),
        // Ctrl+click on an external link opens it (editor-open-link.ts).
        openLinks,
        EditorView.domEventHandlers({
          // A due date, repeat or widget setting tapped: its suggestions, to change it.
          click(event, view) {
            suggestOnTap(event, view);
            return false;
          },
          paste(event, view) {
            const files = options.onFiles && pastedFiles(event.clipboardData);
            if (files) {
              event.preventDefault();
              attach(files, view.state.selection.main.head);
              return true;
            }
            const markdown = pastedMarkdown(event.clipboardData, view.state);
            // Items pasted into a list join it (paste-list.ts).
            const text = markdown ?? event.clipboardData?.getData("text/plain");
            const items = text && view.state.selection.ranges.length === 1 ? pasteIntoList(view.state, text) : null;
            if (items) {
              event.preventDefault();
              view.dispatch(items);
              return true;
            }
            if (markdown === null) return false;
            event.preventDefault();
            view.dispatch({ ...view.state.replaceSelection(markdown), scrollIntoView: true, userEvent: "input.paste" });
            return true;
          },
          drop(event, view) {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (!files.length || !options.onFiles) return false;
            event.preventDefault();
            attach(files, view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head);
            return true;
          },
        }),
      ],
    }),
  });
  // Where the cursor starts, once the toolbar is there to hear it.
  queueMicrotask(() => reportContext(view.state));
  return {
    content: () => written(view.state.sliceDoc()),
    setContent(text) {
      // Only the part that differs: the cursor and the scroll stay where they are around it.
      const change = changedRange(view.state.doc.toString(), asLf(text));
      if (change) view.dispatch({ changes: change });
    },
    focus(atEnd = false) {
      if (atEnd) {
        const end = view.state.doc.length;
        view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
      }
      view.focus();
    },
    focusLine(line, margin) {
      const { from } = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "start", yMargin: margin }) });
      view.focus();
    },
    headings() {
      return outline(view.state);
    },
    lineTop(line) {
      const at = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines)).from;
      return view.documentTop + view.lineBlockAt(at).top;
    },
    scrolled() {
      return window.scrollY + (scrollParent(view.dom)?.scrollTop ?? 0);
    },
    scrollToLine(line, y) {
      const at = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines)).from;
      const scroller = scrollParent(view.dom);
      // Not CodeMirror's own scrollIntoView, which left the line about a top bar's height too low
      // (and the cursor and focus are not to move). Lines far from the screen were only estimated:
      // once drawn they measure differently, so look again until the line is where it should be.
      let tries = 12;
      const step = () => {
        const delta = view.documentTop + view.lineBlockAt(at).top - y;
        if (Math.abs(delta) > 1) (scroller ?? window).scrollBy(0, delta);
        if (tries-- > 0 && Math.abs(delta) > 1) requestAnimationFrame(step);
      };
      step();
    },
    configureWidget(line) {
      if (line < 0 || line >= view.state.doc.lines) return false;
      return configureWidget(view, view.state.doc.line(line + 1).from, options.path ?? "");
    },
    cursor() {
      const head = view.state.selection.main.head;
      const line = view.state.doc.lineAt(head);
      return { line: line.number - 1, column: head - line.from };
    },
    focusCursor({ line, column }) {
      const at = view.state.doc.line(Math.min(Math.max(line + 1, 1), view.state.doc.lines));
      const pos = at.from + Math.min(Math.max(column, 0), at.length);
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
      view.focus();
    },
    lineAt(y) {
      const box = view.contentDOM.getBoundingClientRect();
      const pos = view.posAtCoords({ x: box.left + 1, y: Math.min(Math.max(y, box.top), box.bottom - 1) }, false);
      return view.state.doc.lineAt(pos).number - 1;
    },
    run(action) {
      if (action === "undo") undo(view);
      else if (action === "redo") redo(view);
      // As Tab and Shift+Tab, which phone keyboards lack: nests list items and tasks.
      // In a table, the next or previous cell.
      else if (action === "indent") tableCommand(view, (s) => moveCell(s, true)) || nest(view, true) || indentMore(view);
      else if (action === "outdent") tableCommand(view, (s) => moveCell(s, false)) || nest(view, false) || indentLess(view);
      else if (action === "attach") return pickFiles();
      // Find takes the focus to its field; closing it gives it back to the note.
      else if (action === "find") return void (searchPanelOpen(view.state) ? closeFind(view) : openFind(view));
      else if (action === "location") options.onLocate?.(insertion(view.state.selection.main.head));
      // The dialog takes the focus; it gives it back when it closes.
      else if (action === "widget") return insertWidget(view, options.path ?? "");
      // The Icon dialog (icon-dialog.ts): on the icon the cursor is on, if any.
      else if (action === "icon") return insertIcon(view);
      // The Link dialog (link-dialog.ts), on the link the cursor is in, if any.
      else if (action === "wikilink") return openLinkDialog();
      // The same for a web link (web-link-dialog.ts).
      else if (action === "link") return insertWebLink(view);
      // At its Writing section: the syntax, while writing (the menu is out of reach on a phone).
      else if (action === "help") return showHelpDialog("writing");
      else {
        const command = {
          task: toggleTask,
          tag: insertTag,
          due: (s: EditorState) => insertDue(s),
          repeat: insertRepeat,
          heading: cycleHeading,
          bold: (s: EditorState) => toggleWrap(s, "**"),
          italic: (s: EditorState) => toggleWrap(s, "*"),
          strike: (s: EditorState) => toggleWrap(s, "~~"),
          highlight: (s: EditorState) => toggleWrap(s, "=="),
          quote: toggleQuote,
          bullets: (s: EditorState) => toggleList(s, "bullet"),
          numbers: (s: EditorState) => toggleList(s, "number"),
          code: (s: EditorState) => toggleWrap(s, "`"),
          codeblock: insertCodeBlock,
          checklist: toggleChecklist,
          table: insertTable,
          rowAbove: (s: EditorState) => addRow(s, false),
          rowBelow: (s: EditorState) => addRow(s, true),
          rowDelete: deleteRow,
          columnLeft: (s: EditorState) => addColumn(s, false),
          columnRight: (s: EditorState) => addColumn(s, true),
          columnDelete: deleteColumn,
          align: cycleAlign,
          tidy: tidyTable,
        }[action];
        // A date or a rule there already is changed, not written twice.
        const there = action === "due" || action === "repeat" ? attributeOnLine(view.state, action) : null;
        if (there) view.dispatch({ selection: { anchor: there.from, head: there.to }, scrollIntoView: true });
        else if (action === "due" || action === "repeat") view.dispatch(command(atAttributePlace(view.state, action))!);
        else tableCommand(view, command);
        // The toolbar's #, due date and repeat are not typing: ask for the suggestions.
        if (action === "tag" || action === "due" || action === "repeat") startCompletion(view);
      }
      view.focus();
    },
    destroy() {
      places.clear();
      view.destroy();
    },
  };
}

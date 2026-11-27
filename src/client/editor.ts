/**
 * The note editor: CodeMirror 6 with Markdown (GFM) highlighting. Loaded only when a note
 * enters edit mode (Requirements: Stack 9), through a dynamic import in views.ts.
 *
 * The editor uses the page font, sizes and colours, and the same heading sizes as view mode,
 * so a note looks the same in both. Native selection and caret are kept (no drawSelection):
 * they behave best with the Android and iOS on-screen keyboards.
 */
import { autocompletion, startCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { classHighlighter, tags as t } from "@lezer/highlight";
import { api } from "./api";
import { insertDue, insertTag, insertWikilink, toggleTask } from "./editor-commands";
import { tagCompletion, type TagCount } from "./tag-completion";
import {
  Attribute,
  attributeCloseTag,
  attributeNameTag,
  attributeOpenTag,
  attributeTag,
  Hashtag,
  hashtagTag,
  Highlight,
  highlightTag,
} from "./markdown-syntax";

/** The actions of the phone formatting toolbar. */
export type EditorAction = "undo" | "task" | "wikilink" | "tag" | "due";

export interface Editor {
  /** The note's text, with its original line endings. */
  content(): string;
  /** Replaces the whole text (for example with the other version after a conflict). */
  setContent(content: string): void;
  focus(): void;
  /** Runs a toolbar action on the selection. */
  run(action: EditorAction): void;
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
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--accent)" },
  { tag: t.monospace, backgroundColor: "var(--surface)", borderRadius: "0.25rem" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--muted)" },
  { tag: t.quote, color: "var(--muted)" },
]);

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
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", maxHeight: "min(15rem, 40vh)", minWidth: "12rem" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    minHeight: "44px",
    padding: "0 0.75rem",
    color: "var(--tag-fg)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-fg)" },
  ".cm-completionLabel": { flex: "1" },
  ".cm-completionDetail": { fontStyle: "normal", color: "var(--muted)", fontSize: "0.875rem" },
  "li[aria-selected] .cm-completionDetail": { color: "inherit" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "var(--weight-strong)" },
});

export function createEditor(parent: HTMLElement, content: string, onChange: (content: string) => void): Editor {
  const crlf = content.includes("\r\n");
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      extensions: [
        crlf ? EditorState.lineSeparator.of("\r\n") : [],
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        // Code blocks are coloured by their language's grammar, loaded when first used, with the
        // same classes and colours as in view mode (code-highlight.ts).
        markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [Highlight, Hashtag, Attribute] }),
        // After #, the tags of every note, most used first (tag-completion.ts).
        autocompletion({
          override: [tagCompletion(() => api<{ tags: TagCount[] }>("GET", "/api/tags").then((r) => r.tags))],
          icons: false,
        }),
        syntaxHighlighting(highlight),
        syntaxHighlighting(classHighlighter),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ autocapitalize: "sentences", autocorrect: "on", spellcheck: "true" }),
        theme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange(update.state.sliceDoc());
        }),
      ],
    }),
  });
  return {
    content: () => view.state.sliceDoc(),
    setContent(text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    },
    focus: () => view.focus(),
    run(action) {
      if (action === "undo") undo(view);
      else {
        const command = { task: toggleTask, wikilink: insertWikilink, tag: insertTag, due: insertDue }[action];
        view.dispatch(command(view.state));
        // The toolbar's # is not typing: ask for the suggestions.
        if (action === "tag") startCompletion(view);
      }
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}

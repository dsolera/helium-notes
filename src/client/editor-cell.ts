/**
 * While the cursor is in a table with calculations, the address of its cell (`C4`, Requirements:
 * 48) after the row, dimmed, so rows and columns need no counting. Drawn by the line's `::after`
 * (styles.css) rather than a widget: nothing is added to the text the keyboard edits.
 */
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { cellAtCursor } from "./editor-table";
import { isMathOn } from "./math-switch";

function mark(view: EditorView): DecorationSet {
  const address = isMathOn() ? cellAtCursor(view.state) : null;
  if (!address) return Decoration.none;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  return Decoration.set(Decoration.line({ class: "cm-cell-address", attributes: { "data-cell": address } }).range(line.from));
}

export const cellAddress = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = mark(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) this.decorations = mark(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

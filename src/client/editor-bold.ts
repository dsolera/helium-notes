/**
 * Bold written with `**` in the editor: its text in full black or white (`bold` class, styles.css),
 * as in view mode (markdown.ts). The syntax tree does not tell `**` from `__`, so each bold span
 * in sight is checked for its first character; `__` keeps the text's colour.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const bold = Decoration.mark({ class: "bold" });

/** The bold spans written with `**` between `from` and `to`, as [from, to] pairs. */
export function starBold(state: EditorState, from = 0, to = state.doc.length): [number, number][] {
  const found: [number, number][] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (node.name === "StrongEmphasis" && state.sliceDoc(node.from, node.from + 2) === "**") found.push([node.from, node.to]);
    },
  });
  return found;
}

function decorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) for (const [a, b] of starBold(view.state, from, to)) ranges.push(bold.range(a, b));
  return Decoration.set(ranges, true);
}

export const boldMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.decorations = decorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

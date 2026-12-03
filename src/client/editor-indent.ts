/**
 * Lists in the editor wrap as in view mode (decisions.md, "Hanging indent in the editor"): a
 * list item's wrapped lines start under its text, not under its marker, past the task box too
 * (`- [ ] `), and an item's indented continuation lines wrap under their own indentation. The
 * font is monospaced, so the indent is a count of characters, set in `ch` (styles.css:
 * `.cm-hang`).
 */
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Text } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Tree } from "@lezer/common";

/** CodeMirror's default tab size: a tab moves to the next multiple of 4 columns. */
const TAB = 4;

/** A line's prefix: quote marks, indentation, then a list marker and a task box, if any. */
const PREFIX = /^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?)?/;

/** Whether a line belongs to a list item, outside code blocks. */
function inList(tree: Tree, pos: number): boolean {
  for (let node: ReturnType<Tree["resolveInner"]> | null = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") return false;
    if (node.name === "ListItem") return true;
  }
  return false;
}

/** Columns a text takes, tabs to the next tab stop. */
function columns(text: string): number {
  let n = 0;
  for (const c of text) n = c === "\t" ? n + TAB - (n % TAB) : n + 1;
  return n;
}

/** The lines of the note's lists, by number (from 1), with the columns their wrapped lines start at. */
export function hangingIndents(tree: Tree, doc: Text): Map<number, number> {
  const hangs = new Map<number, number>();
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const prefix = PREFIX.exec(line.text)![0];
    // A line holding only its prefix has nothing to wrap.
    if (!prefix || prefix.length === line.text.length) continue;
    if (!inList(tree, line.from + prefix.length)) continue;
    hangs.set(n, columns(prefix));
  }
  return hangs;
}

const decos = new Map<number, Decoration>();

function hangLine(cols: number): Decoration {
  let deco = decos.get(cols);
  if (!deco) decos.set(cols, (deco = Decoration.line({ class: "cm-hang", attributes: { style: `--hang: ${cols}ch` } })));
  return deco;
}

function decorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const [n, cols] of hangingIndents(syntaxTree(state), state.doc)) {
    const from = state.doc.line(n).from;
    builder.add(from, from, hangLine(cols));
  }
  return builder.finish();
}

/** The editor extension: recomputed when the text or its parse changes. */
export const hangingIndentPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: { state: EditorState }) {
      this.decorations = decorations(view.state);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.decorations = decorations(update.state);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

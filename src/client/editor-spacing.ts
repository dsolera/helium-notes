/**
 * Spacing in the editor as in view mode (decisions.md, "Same spacing in the editor"). In view
 * mode blocks are apart by their margins (styles.css: `--space-*`); in the editor, by the blank
 * lines between them, which at the text's line height were taller, or by nothing when one block
 * follows another directly. Each gap is as tall as view mode's there: the larger of the bottom
 * margin of the block above and the top margin of the block below, as margins collapse. A blank
 * line is that tall; a block right after another gets it as space above. Heading lines get the
 * headings' line height. The sizes stay in CSS; this only says which blocks a gap is between.
 */
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Text } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Tree } from "@lezer/common";

/** What a block is, for its margins: a heading, a horizontal rule, or anything else. */
export type BlockKind = "heading" | "rule" | "block";

/**
 * A gap between two blocks, by line number (from 1): a blank line (`blank`; a quote's line holding
 * only `>` is one too), or the first line of a block right after another, with no blank line
 * between (`start`), which view mode still sets apart.
 */
export interface Gap {
  line: number;
  type: "blank" | "start";
  above: BlockKind;
  below: BlockKind;
}

type Node = ReturnType<Tree["resolve"]>;

/**
 * The kind of block a line belongs to; "code" inside a code block, whose blank lines are code.
 * In the Markdown tree only (`resolve`, not `resolveInner`): a code block's language mounts a
 * tree of its own, and from inside an older-style mode's (```q) the walk up never reached the
 * block, so its lines were taken for blocks.
 */
function lineKind(tree: Tree, pos: number): BlockKind | "code" {
  for (let node: Node | null = tree.resolve(pos, 1); node; node = node.parent) {
    if (/^(ATXHeading[1-6]|SetextHeading[12])$/.test(node.name)) return "heading";
    if (node.name === "HorizontalRule") return "rule";
    // A frontmatter's blank lines are part of its YAML, as a code block's are code.
    if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "Frontmatter") return "code";
  }
  return "block";
}

/** The top-level block holding a line: two lines in one block share its start. */
function topBlock(tree: Tree, pos: number): { from: number; name: string } {
  let node: Node = tree.resolve(pos, 1);
  while (node.parent && node.parent.name !== "Document") node = node.parent;
  return { from: node.from, name: node.name };
}

/** A blank line, or one holding only a quote's `>` marks. */
const BLANK = /^\s*(>\s*)*$/;

/**
 * The note's heading lines, and its gaps between blocks: blank lines between two blocks (not
 * those inside a code block, which are code, nor those before the first block or after the
 * last), and blocks starting right after another.
 */
export function noteSpacing(tree: Tree, doc: Text): { gaps: Gap[]; headings: number[] } {
  const gaps: Gap[] = [];
  const headings: number[] = [];
  let above: BlockKind | null = null;
  let aboveBlock = -1;
  let aboveName = "";
  let pending: number[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    // From the line's first character: an indented code block starts after its indentation.
    const at = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
    const kind = lineKind(tree, at);
    if (BLANK.test(line.text) && kind !== "code") {
      if (above) pending.push(n);
      continue;
    }
    const block: BlockKind = kind === "code" ? "block" : kind;
    const top = topBlock(tree, at);
    if (block === "heading") headings.push(n);
    for (const at of pending) gaps.push({ line: at, type: "blank", above: above!, below: block });
    // A paragraph right after another is one in view mode: the editor's parser ends a paragraph
    // at a line that looks like an HTML block (`<div>`, `<!--`), which view mode shows as text.
    const split = top.name === "Paragraph" && aboveName === "Paragraph";
    if (above && !pending.length && top.from !== aboveBlock && !split) gaps.push({ line: n, type: "start", above, below: block });
    pending = [];
    above = block;
    aboveBlock = top.from;
    aboveName = top.name;
  }
  return { gaps, headings };
}

const headingLine = Decoration.line({ class: "cm-heading-line" });
const decos = new Map<string, Decoration>();

/** A gap's decoration: its classes name the blocks around it; styles.css sizes it. */
function gapLine({ type, above, below }: Gap): Decoration {
  const key = `${type} ${above} ${below}`;
  let deco = decos.get(key);
  if (!deco) decos.set(key, (deco = Decoration.line({ class: `cm-gap cm-gap-${type} cm-gap-above-${above} cm-gap-below-${below}` })));
  return deco;
}

function decorations(state: EditorState): DecorationSet {
  const { gaps, headings } = noteSpacing(syntaxTree(state), state.doc);
  const lines = [
    ...gaps.map((g) => [g.line, gapLine(g)] as const),
    ...headings.map((n) => [n, headingLine] as const),
  ].sort((a, b) => a[0] - b[0]);
  const builder = new RangeSetBuilder<Decoration>();
  for (const [n, deco] of lines) {
    const from = state.doc.line(n).from;
    builder.add(from, from, deco);
  }
  return builder.finish();
}

/** The editor extension: recomputed when the text or its parse changes. */
export const noteSpacingPlugin = ViewPlugin.fromClass(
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

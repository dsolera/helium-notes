import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { MARKER_PATTERN } from "../shared/checklist";
import { ICON_PATTERN } from "../shared/icons";

/**
 * The headings of the note being edited, from the editor's syntax tree, for the table of contents
 * in edit mode (decisions.md, "Table of contents while editing"). A `#` inside a code block or a
 * widget is not a heading there, as in view mode.
 */
export interface OutlineHeading {
  level: number;
  text: string;
  /** The line it starts on, from 0. */
  line: number;
  /** Whether it is the first thing in the note, where its title goes. */
  top: boolean;
}

/**
 * The heading's text as view mode shows it: without its marks, emphasis, code and link syntax,
 * icons (`icon:car`) and a checklist's marker, which add no text there.
 */
export function plainHeadingText(source: string): string {
  return source
    .replace(MARKER_PATTERN, "")
    .replace(/^\s*#{1,6}(?:[ \t]+|$)/, "")
    .replace(/(?:^|[ \t]+)#+[ \t]*$/, "")
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(ICON_PATTERN, "")
    .replace(/(\*\*|__|~~|==|\*|`)/g, "")
    .trim();
}

/**
 * All the headings of the note, in order (empty ones left out). A long note may not be parsed to
 * its end yet: the parser is given `timeout` ms more, then what there is is used.
 */
export function outline(state: EditorState, timeout = 50): OutlineHeading[] {
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, timeout);
  if (!tree) return [];
  const headings: OutlineHeading[] = [];
  const firstText = doc.toString().search(/\S/);
  tree.iterate({
    enter(node) {
      const match = /^(?:ATXHeading|SetextHeading)([1-6])$/.exec(node.name);
      if (!match) return;
      const first = doc.lineAt(node.from);
      // A Setext heading's text is its first line; the underline is the second.
      const text = plainHeadingText(first.text);
      if (text) headings.push({ level: Number(match[1]), text, line: first.number - 1, top: node.from === firstText });
      return false;
    },
  });
  return headings;
}

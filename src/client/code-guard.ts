/**
 * Keeps the editor's suggestions out of code, where `[due:`, `[[`, `#` and the rest are only text:
 * none with the cursor in inline code or a code block, and none started by something in code
 * before the cursor (`` `[due:` `` earlier on the line). One guard around the sources (editor.ts),
 * whatever each checks by itself.
 */
import type { CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

const BLOCKS = new Set(["FencedCode", "CodeBlock"]);

/** Parsed up to `pos`, when that takes no longer than a moment. */
const tree = (state: EditorState, pos: number) => ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);

/** Whether any of the text from `from` to `to` is code. */
export function codeBetween(state: EditorState, from: number, to: number): boolean {
  let found = false;
  tree(state, to).iterate({
    from,
    to,
    enter: (node) => {
      if ((node.name === "InlineCode" || BLOCKS.has(node.name)) && node.from < to && node.to > from) found = true;
      return !found;
    },
  });
  return found;
}

/** What code the cursor is in; right after inline code's closing backtick it is out of it. */
function codeAt(state: EditorState, pos: number): "inline" | "block" | null {
  for (let node: SyntaxNode | null = tree(state, pos).resolveInner(pos, -1); node; node = node.parent) {
    if (BLOCKS.has(node.name)) return "block";
    if (node.name === "InlineCode" && pos < node.to) return "inline";
  }
  return null;
}

/** Whether a backtick before `pos` on its line opens code not closed yet: code being typed, which the parser takes for text. */
function openBacktick(state: EditorState, pos: number): boolean {
  const before = state.sliceDoc(state.doc.lineAt(pos).from, pos);
  return before.replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)|\\`/g, "").includes("`");
}

/**
 * The suggestions of `source`, but in code. With `blocks`, it decides about code blocks itself
 * (icons, which Mermaid diagrams have too). Asked for (Ctrl+Space, a tap), a lone backtick before
 * does not matter.
 */
export function outsideCode(source: CompletionSource, { blocks = false } = {}): CompletionSource {
  return (context: CompletionContext) => {
    const { state, pos, explicit } = context;
    const code = codeAt(state, pos);
    if (code === "block") return blocks ? source(context) : null;
    if (code) return null;
    // `from` is where the choice goes, right after what started it.
    const checked = (result: CompletionResult | null) =>
      result && !codeBetween(state, Math.max(0, result.from - 1), pos) && (explicit || !openBacktick(state, result.from)) ? result : null;
    const result = source(context);
    return result instanceof Promise ? result.then(checked) : checked(result);
  };
}

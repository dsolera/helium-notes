/**
 * Checks the icons an agent writes in a note's text (Requirements: 51), so it hears of a name
 * that does not exist in the same answer: it cannot see the note drawn, where such a name shows
 * as text. Read with view mode's parser, so `icon:` in code or an address is not checked. Icons
 * in diagrams are checked with the diagram (diagram-check.ts). A note is always saved, checked
 * or not.
 */
import { createParser } from "../shared/markdown-parse";
import { iconPrefix, iconProblem, iconText } from "../shared/icons";

let parser: ReturnType<typeof createParser> | null = null;

/**
 * What is wrong with the icons in `text`, one message each ("Icon at line 3: no icon icon:cart
 * in Font Awesome Free 7"), lines counted in `text` from 1; empty when all exist.
 */
export async function checkIcons(text: string): Promise<string[]> {
  if (!text.includes("icon:")) return [];
  parser ??= createParser();
  const out: string[] = [];
  const seen = new Set<string>();
  // A table cell's text has no line of its own: its row's.
  let blockLine = 0;
  for (const token of parser.parse(text, {})) {
    if (token.map) blockLine = token.map[0];
    if (token.type !== "inline") continue;
    let line = blockLine + 1;
    for (const child of token.children ?? []) {
      if (child.type === "softbreak" || child.type === "hardbreak") line++;
      if (child.type !== "icon") continue;
      const { name, outline } = child.meta as { name: string; outline: boolean };
      const written = iconText(name, outline);
      if (seen.has(written)) continue;
      seen.add(written);
      const problem = await iconProblem({ text: written, prefix: iconPrefix(outline), name });
      if (problem) out.push(`Icon at line ${line}: ${problem}.`);
    }
  }
  return out;
}

/**
 * Checks the Mermaid diagrams an agent writes (Requirements: 46), so it hears of a mistake in the
 * same answer and can fix it: it cannot see the note drawn. Only the syntax is checked, with
 * Mermaid's own parser; a few mistakes show only when a diagram is drawn (a gantt task's date),
 * and some draw wrongly without any error. Icons are checked too: a name not in Font Awesome Free
 * is drawn as nothing (shared/icons.ts). A note is always saved, checked or not: the file is
 * the source of truth, and the diagram shows as code until it is fixed.
 *
 * Mermaid is loaded the first time a write holds a diagram while `mermaid.enabled` is on (about
 * 20 MB of memory, more as diagram types are used), never otherwise. It needs no DOM to parse,
 * only DOMPurify, which needs a window: on the server, where nothing is drawn and the sanitized
 * text is thrown away, its functions are replaced by ones that do nothing, before Mermaid is
 * imported (decisions.md, "Mermaid diagrams"). No global `window` is made.
 */
import DOMPurify from "dompurify";
import { createParser } from "../shared/markdown-parse";
import { diagramBlocks, diagramError } from "../shared/diagrams";
import { diagramSource, iconNames, iconProblem } from "../shared/icons";

type Mermaid = (typeof import("mermaid"))["default"];

let loading: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  loading ??= (async () => {
    // Same module instance as Mermaid's own import (one copy of dompurify, package.json).
    Object.assign(DOMPurify as object, {
      sanitize: (text: unknown) => text,
      addHook() {},
      removeHook() {},
      removeHooks() {},
      removeAllHooks() {},
    });
    const mermaid = (await import("mermaid")).default;
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    return mermaid;
  })();
  return loading;
}

/** Mermaid keeps a diagram's state while parsing it: one diagram at a time. */
let queue: Promise<unknown> = Promise.resolve();

function serially<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => {});
  return run;
}

let parser: ReturnType<typeof createParser> | null = null;

/**
 * What is wrong with the diagrams in `text`, one message each ("Diagram at line 12: Parse error
 * on line 3: …"), lines counted in `text`; empty when there are none or all can be read.
 */
export async function checkDiagrams(text: string): Promise<string[]> {
  if (!/mermaid/i.test(text)) return [];
  parser ??= createParser();
  const blocks = diagramBlocks(parser, text);
  if (!blocks.length) return [];
  const mermaid = await loadMermaid();
  const out: string[] = [];
  for (const block of blocks) {
    try {
      await serially(() => mermaid.parse(diagramSource(block.source)));
    } catch (err) {
      out.push(`Diagram at line ${block.line}: ${diagramError(err)}`);
    }
    const seen = new Set<string>();
    for (const icon of iconNames(block.source)) {
      if (seen.has(icon.text)) continue;
      seen.add(icon.text);
      const problem = await iconProblem(icon);
      if (problem) out.push(`Diagram at line ${block.line}: ${problem}.`);
    }
  }
  return out;
}

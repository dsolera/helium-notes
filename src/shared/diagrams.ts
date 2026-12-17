/**
 * Mermaid diagrams (Requirements: 46): a fenced code block whose info string starts with
 * `mermaid` holds one. The file is the same whether `mermaid.enabled` is on or off: the option
 * only decides whether view mode draws it (client/diagrams.ts) and whether the agents' writes are
 * checked (server/diagram-check.ts). Off, offline or broken, it is shown as a code block.
 */
import type { Parser } from "./markdown-parse";

/** The fence's first word that makes a code block a diagram. */
export const DIAGRAM_LANGUAGE = "mermaid";

/** Whether a fence's info string (```` ```mermaid ````) names a diagram; any case, as languages are. */
export function isDiagramFence(info: string): boolean {
  return /^(\S+)/.exec(info.trim())?.[1]?.toLowerCase() === DIAGRAM_LANGUAGE;
}

/** A diagram in a note: its source, and the line its opening fence is on, from 1. */
export interface DiagramBlock {
  line: number;
  source: string;
}

/**
 * The diagrams of a note, as the renderer finds them: fences at any depth (in lists and quotes
 * too), not indented code or a fence inside another block's code.
 */
export function diagramBlocks(md: Parser, text: string): DiagramBlock[] {
  return md
    .parse(text, {})
    .filter((t) => t.type === "fence" && isDiagramFence(t.info))
    .map((t) => ({ line: (t.map?.[0] ?? 0) + 1, source: t.content }));
}

/** The longest message kept from Mermaid, which can quote a long line. */
const MAX_MESSAGE = 600;

/**
 * Mermaid's message for a diagram it cannot read, on one line. Mermaid 13 says it all in its first
 * line (where, what it expected, and how to write it: "Error at line 3, column 5: Expected …");
 * the lines after it quote the line with a caret, or (an unknown type) speak to developers, and
 * are left out, for an agent and under a diagram alike.
 */
export function diagramError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const text = (raw.split("\n").find((l) => l.trim()) ?? "").replace(/\s+/g, " ").trim();
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 1)}…` : text || "The diagram cannot be read.";
}

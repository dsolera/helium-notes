import { expect, test } from "bun:test";
import { checkDiagrams } from "./diagram-check";

test("good diagrams of several types, other code and no diagram at all: nothing to say", async () => {
  const text = [
    "```mermaid\nflowchart LR\n  A[Seed] --> B{Water?}\n```",
    "```mermaid\nsequenceDiagram\n  Alice->>Bob: Hello\n```",
    "```mermaid\nmindmap\n  root((Garden))\n    Veg\n```",
    "```mermaid\npie title Pets\n  \"Dogs\" : 3\n```",
    "```js\nflowchart -> nonsense\n```",
  ].join("\n\n");
  expect(await checkDiagrams(text)).toEqual([]);
  expect(await checkDiagrams("# Just a note\n\nmermaid is a word here.\n")).toEqual([]);
});

test("each diagram Mermaid cannot read, by the line of its fence, with Mermaid's message", async () => {
  const text = "# Plan\n\n```mermaid\nflowchart LR\n  A --> B\n  B -> C\n```\n\n```mermaid\nflowchat LR\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n";
  const warnings = await checkDiagrams(text);
  expect(warnings).toHaveLength(2);
  expect(warnings[0]).toMatch(/^Diagram at line 3: Parse error on line 3: \| .* \| Expecting .* got 'MINUS'$/);
  expect(warnings[1]).toMatch(/^Diagram at line 9: No diagram type detected/);
});

test("checked one at a time: the same answers when asked at once", async () => {
  const notes = ["```mermaid\nflowchart LR\n A -> B\n```", "```mermaid\nsequenceDiagram\n A->>B: hi\n```", "```mermaid\nerDiagram\n  A ||--o B : x\n```"];
  const alone: string[][] = [];
  for (const n of notes) alone.push(await checkDiagrams(n));
  expect(await Promise.all(notes.map(checkDiagrams))).toEqual(alone);
  expect(alone.map((w) => w.length)).toEqual([1, 0, 1]);
});

test("no window is made on the server", async () => {
  await checkDiagrams("```mermaid\nflowchart LR\n A --> B\n```");
  expect(typeof (globalThis as { window?: unknown }).window).toBe("undefined");
});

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
  expect(warnings[0]).toMatch(/^Diagram at line 3: Error at line 3, column 5: Expected .* got `-`; links are written like `-->`.*\.$/);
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

test("icons: Font Awesome Free names pass, in labels and icon shapes; a misspelt name, a Pro set or another set is said", async () => {
  const good = '```mermaid\nflowchart LR\n  A[fa:fa-car Car] --> B[fab:fa-github] --> C[far:fa-bell] --> D[fa:fa-github]\n  E@{ icon: "fa:tree", label: "Tree" }\n```';
  expect(await checkDiagrams(good)).toEqual([]);
  const bad = '```mermaid\nflowchart LR\n  A[fa:fa-carr] --> B[fal:fa-car] --> C[fa:fa-carr]\n  E@{ icon: "logos:aws" }\n```';
  expect(await checkDiagrams(bad)).toEqual([
    "Diagram at line 1: no icon fa:fa-carr in Font Awesome Free 7 (solid, then brands).",
    "Diagram at line 1: the icon fal:fa-car is from Font Awesome Pro, which Helium Notes does not have: use fa, fas, far or fab.",
    'Diagram at line 1: no icon set "logos" (logos:aws): only Font Awesome Free, as fa, fas (solid), far (regular) and fab (brands).',
  ]);
});

test("icons written as in the text: icon:car in labels and icon shapes, /outline from the regular set", async () => {
  const good = '```mermaid\nflowchart LR\n  A[icon:car Car] --> B["icon:bell/outline Bell"] --> C[icon:github]\n  E@{ icon: "icon:tree", label: "Tree" }\n```';
  expect(await checkDiagrams(good)).toEqual([]);
  const bad = '```mermaid\nflowchart LR\n  A[icon:carr] --> B[icon:car/outline]\n  E@{ icon: "icon:treee" }\n```';
  expect(await checkDiagrams(bad)).toEqual([
    "Diagram at line 1: no icon icon:carr in Font Awesome Free 7.",
    "Diagram at line 1: icon:car/outline: car has no outline style in Font Awesome Free 7, write icon:car.",
    "Diagram at line 1: no icon icon:treee in Font Awesome Free 7.",
  ]);
});

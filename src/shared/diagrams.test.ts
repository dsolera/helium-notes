import { expect, test } from "bun:test";
import { createParser } from "./markdown-parse";
import { diagramBlocks, diagramError, isDiagramFence } from "./diagrams";

test("a fence is a diagram by its first word, in any case", () => {
  expect(isDiagramFence("mermaid")).toBe(true);
  expect(isDiagramFence(" Mermaid title=x")).toBe(true);
  expect(isDiagramFence("mermaidjs")).toBe(false);
  expect(isDiagramFence("js")).toBe(false);
  expect(isDiagramFence("")).toBe(false);
});

test("the diagrams of a note: fences at any depth, with their opening line from 1; not indented code", () => {
  const text = [
    "# Plan", //                         1
    "",
    "```mermaid", //                     3
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "* Item", //                         8
    "",
    "  ```mermaid", //                  10
    "  pie",
    "  ```",
    "",
    "## End", //                         ends the list
    "",
    "    ```mermaid", //                indented code, not a fence
    "",
    "```js",
    "x",
    "```",
  ].join("\n");
  expect(diagramBlocks(createParser(), text)).toEqual([
    { line: 3, source: "flowchart LR\n  A --> B\n" },
    { line: 10, source: "pie\n" },
  ]);
});

test("Mermaid's message on one line: whole for agents, heading and what was expected under a diagram", () => {
  const err = new Error("Parse error on line 3:\n...rt LR  A --> B  B -> C\n---------------------^\nExpecting 'SEMI', 'NEWLINE', got 'MINUS'");
  expect(diagramError(err)).toBe("Parse error on line 3: | ...rt LR A --> B B -> C | ---------------------^ | Expecting 'SEMI', 'NEWLINE', got 'MINUS'");
  expect(diagramError(err, true)).toBe("Parse error on line 3: Expecting 'SEMI', 'NEWLINE', got 'MINUS'");
  expect(diagramError(new Error("No diagram type detected"), true)).toBe("No diagram type detected");
  expect(diagramError(new Error("x".repeat(2000))).length).toBe(600);
  expect(diagramError({})).toBe("The diagram cannot be read.");
});

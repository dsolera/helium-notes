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
  const err = new Error("Error at line 3, column 5: Expected a line break, got `-`; links are written like `-->`.\n3 |   B -> C\n  |     ^\nExpected: a line break");
  expect(diagramError(err)).toBe("Error at line 3, column 5: Expected a line break, got `-`; links are written like `-->`.");
  expect(diagramError(new Error("No diagram type detected matching given configuration for text: flowchat LR\nTo use a plugin's diagram, register it"))).toBe("No diagram type detected matching given configuration for text: flowchat LR");
  expect(diagramError(new Error("x".repeat(2000))).length).toBe(600);
  expect(diagramError({})).toBe("The diagram cannot be read.");
});

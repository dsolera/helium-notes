import { expect, test } from "bun:test";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { mermaidLanguage } from "./mermaid-syntax";

/** The coloured pieces of `text`: each with its class, plain text left out. */
function pieces(text: string): [string, string][] {
  const out: [string, string][] = [];
  highlightCode(text, mermaidLanguage.parser.parse(text), classHighlighter, (piece, classes) => classes && out.push([piece, classes]), () => {});
  return out;
}

test("a flowchart: its type, keywords, arrows, strings, brackets and comments", () => {
  const got = pieces('flowchart LR\n  %% a comment\n  A["Seed (big)"] --> B{Water?}\n  subgraph Garden\n  end\n  A:::warm -.-> C\n');
  expect(got).toContainEqual(["flowchart", "tok-keyword"]);
  expect(got).toContainEqual(["LR", "tok-keyword"]);
  expect(got).toContainEqual(["%% a comment", "tok-comment"]);
  expect(got).toContainEqual(['"Seed (big)"', "tok-string"]);
  expect(got).toContainEqual(["-->", "tok-operator"]);
  expect(got).toContainEqual(["-.->", "tok-operator"]);
  expect(got).toContainEqual(["subgraph", "tok-keyword"]);
  expect(got).toContainEqual(["end", "tok-keyword"]);
  expect(got).toContainEqual([":::warm", "tok-className"]);
  expect(got).toContainEqual(["[", "tok-punctuation"]);
  // Node names are plain text.
  expect(got.some(([p]) => p === "Garden" || p === "A")).toBe(false);
});

test("a sequence diagram, a directive and a config block", () => {
  const got = pieces('---\ntitle: Hello\n---\n%%{init: {"theme": "forest"}}%%\nsequenceDiagram\n  participant Alice\n  Alice->>Bob: 12 apples\n');
  expect(got.filter(([, c]) => c === "tok-meta").map(([p]) => p)).toEqual(["---", "title: Hello", "---", '%%{init: {"theme": "forest"}}%%']);
  expect(got).toContainEqual(["sequenceDiagram", "tok-keyword"]);
  expect(got).toContainEqual(["participant", "tok-keyword"]);
  expect(got).toContainEqual(["->>", "tok-operator"]);
  // The message is text, numbers in it too.
  expect(got.some(([p]) => p === "12")).toBe(false);
  expect(pieces("xychart-beta\n  bar [1, 2.5, 30]\n")).toContainEqual(["2.5", "tok-number"]);
});

test("a word is a diagram type only first: graph later is plain", () => {
  const got = pieces("pie\n  graph\n");
  expect(got).toEqual([["pie", "tok-keyword"]]);
});

test("words inside brackets are a label's text, and an edge's label is not part of its arrow", () => {
  const got = pieces("flowchart LR\n  A[Harvest in the end] -->|yes| B(Done)\n  C --> D\n");
  expect(got.filter(([, c]) => c === "tok-keyword").map(([p]) => p)).toEqual(["flowchart", "LR"]);
  expect(got).toContainEqual(["-->", "tok-operator"]);
  expect(got.filter(([p]) => p === "|")).toHaveLength(2);
});

test("an entity relationship keeps its ends in the arrow", () => {
  const got = pieces("erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER }|..|{ LINE : has\n");
  expect(got).toContainEqual(["||--o{", "tok-operator"]);
});

test("after a colon, a message or label is text; a gantt task's tags and a slice's number are not", () => {
  const seq = pieces("sequenceDiagram\n  Note over Me,Shop: Paid in cash %% why\n  Me->>Shop: end of it\n");
  expect(seq.filter(([, c]) => c === "tok-keyword").map(([p]) => p)).toEqual(["sequenceDiagram", "Note", "over"]);
  expect(seq).toContainEqual(["%% why", "tok-comment"]);
  const gantt = pieces("gantt\n  Dig :done, a1, after b, 3d\n");
  expect(gantt.filter(([, c]) => c === "tok-keyword").map(([p]) => p)).toEqual(["gantt", "done", "after"]);
  expect(pieces('pie\n  "Dogs" : 386\n')).toContainEqual(["386", "tok-number"]);
});

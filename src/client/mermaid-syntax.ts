/**
 * Colours for Mermaid source (Requirements: 46), in the editor's ```` ```mermaid ```` fences and in
 * view mode when the diagram is not drawn: a small line-by-line tokenizer of our own (CodeMirror's
 * StreamLanguage), as no maintained grammar exists (decisions.md, "Mermaid diagrams"). It knows
 * only the shared shapes of Mermaid's many diagram types: the type on the first line, comments
 * and directives, keywords, strings, numbers, arrows and brackets; words inside brackets, and
 * after a `:` (a message, a label, a description), are text. Loaded with the language list
 * (code-language-list.ts), on demand.
 */
import { StreamLanguage, type StreamParser, type StringStream } from "@codemirror/language";

/** The words a diagram starts with, naming its type. */
const TYPES = new Set([
  "flowchart",
  "graph",
  "sequencediagram",
  "classdiagram",
  "classdiagram-v2",
  "statediagram",
  "statediagram-v2",
  "erdiagram",
  "gantt",
  "pie",
  "mindmap",
  "timeline",
  "gitgraph",
  "journey",
  "quadrantchart",
  "xychart",
  "xychart-beta",
  "sankey",
  "sankey-beta",
  "block",
  "block-beta",
  "architecture",
  "architecture-beta",
  "kanban",
  "packet",
  "packet-beta",
  "radar",
  "radar-beta",
  "requirementdiagram",
  "c4context",
  "c4container",
  "c4component",
  "c4dynamic",
  "c4deployment",
  "treemap",
  "treemap-beta",
  "zenuml",
]);

/** Words with a meaning inside diagrams, of any type; matched in any case. */
const KEYWORDS = new Set([
  // Flowcharts and others.
  "subgraph", "end", "direction", "style", "classdef", "class", "click", "linkstyle", "href", "call",
  "lr", "rl", "tb", "td", "bt",
  // Sequence diagrams.
  "participant", "actor", "as", "loop", "alt", "else", "opt", "par", "and", "critical", "break", "rect",
  "note", "over", "left", "right", "of", "activate", "deactivate", "autonumber", "box", "create", "destroy", "links", "link",
  // Titles, accessibility and sections.
  "title", "section", "acctitle", "accdescr",
  // Gantt.
  "dateformat", "axisformat", "tickinterval", "excludes", "includes", "todaymarker", "weekday", "after", "until",
  "done", "active", "crit", "milestone",
  // State, class and entity diagrams.
  "state", "namespace", "fork", "join", "choice",
  // Git graphs.
  "commit", "branch", "checkout", "switch", "merge", "cherry-pick", "id", "tag", "type", "order",
  // Architecture, block and others.
  "service", "group", "junction", "in", "columns", "space",
  "x-axis", "y-axis", "bar", "line", "quadrant-1", "quadrant-2", "quadrant-3", "quadrant-4", "axis", "curve",
  "requirement", "element", "satisfies", "traces", "contains", "derives", "refines", "verifies", "copies",
  "showdata",
]);

interface State {
  /** Whether the diagram's type was read: the first word that is not a comment, directive or config. */
  typed: boolean;
  /** Inside the `---` config block that may come first. */
  config: boolean;
  /** Inside a `%%{ … }%%` directive spread over lines. */
  directive: boolean;
  /** How many brackets are open: inside any, words are a label's text, not keywords. */
  depth: number;
  /** The diagram's type, its first word in lower case: what follows a `:` depends on it. */
  type: string;
  /** After a `:` on this line, where the rest is text. */
  text: boolean;
}

/** Diagrams where what follows a `:` is not text: a gantt task's tags and dates, a slice's or field's number. */
const COLON_VALUES = new Set(["gantt", "pie", "packet", "packet-beta"]);

/** The rest of a directive, up to its `}%%` or the end of the line. */
function directive(stream: StringStream, state: State): string {
  if (stream.skipTo("}%%")) {
    stream.match("}%%");
    state.directive = false;
  } else stream.skipToEnd();
  return "meta";
}

const parser: StreamParser<State> = {
  name: "mermaid",
  startState: () => ({ typed: false, config: false, directive: false, depth: 0, type: "", text: false }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (stream.sol()) state.text = false;
    if (state.directive) return directive(stream, state);
    if (stream.sol() && !state.typed && stream.match(/^---\s*$/)) {
      state.config = !state.config;
      return "meta";
    }
    if (state.config) {
      stream.skipToEnd();
      return "meta";
    }
    if (stream.eatSpace()) return null;
    if (state.text && !stream.match("%%", false)) {
      stream.skipTo("%%") || stream.skipToEnd();
      return null;
    }
    if (stream.match("%%{")) {
      state.directive = true;
      return directive(stream, state);
    }
    if (stream.match("%%")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^`[^`]*`?/)) return "string";
    if (stream.match(/^:::[\w-]+/)) return "className";
    // Arrows and links: -->, ==>, -.->, ->>, --x, <|--, ||--o{, ---, ~~~ and the like; not the
    // pipe opening an edge's label (-->|yes|).
    if (stream.match(/^(?:[<ox*|}{]{0,2}(?:-{2,}|={2,}|-\.+-?|~{3,}|->>?|-[)x]|--[)x]?)(?:[>ox*}{]|\|(?![\p{L}\p{N}_"]))?(?:[>ox*}{]|\|(?![\p{L}\p{N}_"]))?|<<?->>?)/u)) {
      return "operator";
    }
    if (stream.match(/^\d+(?:\.\d+)?(?:%|px|d|h|m|s|w)?(?![\w-])/)) return "number";
    const brackets = stream.match(/^[[\](){}]+/) as RegExpMatchArray | null;
    if (brackets) {
      for (const b of brackets[0]) state.depth = Math.max(0, state.depth + ("[({".includes(b) ? 1 : -1));
      return "bracket";
    }
    if (stream.match(":")) {
      if (state.depth === 0 && !COLON_VALUES.has(state.type) && !stream.match(":", false)) state.text = true;
      return "punctuation";
    }
    if (stream.match(/^[;,|&@]/)) return "punctuation";
    const word = stream.match(/^[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/u) as RegExpMatchArray | null;
    if (word) {
      const lower = word[0].toLowerCase();
      if (!state.typed) {
        state.typed = true;
        state.type = lower;
        if (TYPES.has(lower)) return "keyword";
      }
      return state.depth === 0 && KEYWORDS.has(lower) ? "keyword" : null;
    }
    stream.next();
    return null;
  },
  blankLine() {},
  languageData: { commentTokens: { line: "%%" } },
};

export const mermaidLanguage = StreamLanguage.define(parser);

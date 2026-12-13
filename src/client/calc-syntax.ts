/**
 * Colours for calculations (Requirements: 48), in the editor's ```` ```calc ```` blocks and in view
 * mode when they are not evaluated: a small line-by-line tokenizer (CodeMirror's StreamLanguage)
 * for mathjs's calculator syntax: numbers, names (a variable or unit; a function before `(`),
 * operators, `to`/`in` conversions, strings and `#` comments. Loaded with the language list
 * (code-language-list.ts), on demand.
 */
import { StreamLanguage, type StreamParser } from "@codemirror/language";

const parser: StreamParser<null> = {
  name: "calc",
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match("#")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?%?/)) return "number";
    if (stream.match(/^"([^"\\]|\\.)*"?/)) return "string";
    const word = stream.match(/^[A-Za-z_][A-Za-z0-9_]*/) as RegExpMatchArray | null;
    if (word) {
      if (/^(to|in|and|or|not|xor|mod)$/.test(word[0])) return "keyword";
      if (stream.peek() === "(") return "function";
      return "variableName";
    }
    if (stream.match(/^[-+*/^=<>!&|:%']+/)) return "operator";
    stream.next();
    return null;
  },
  startState: () => null,
};

export const calcLanguage = StreamLanguage.define(parser);

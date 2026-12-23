/**
 * The languages a fenced code block can name, in view mode and in the editor (Requirements: 8):
 * those of @codemirror/language-data, and Mermaid (Requirements: 46), whose colours are our own
 * (mermaid-syntax.ts); ```` ```math ```` is LaTeX's, and ```` ```calc ```` our own (calc-syntax.ts,
 * Requirements: 48). ```` ```qr ```` (Requirements: 57) is plain text, here to be suggested. Each is loaded the first time a block needs it.
 */
import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

const mermaid = LanguageDescription.of({
  name: "Mermaid",
  alias: ["mermaid"],
  load: async () => new LanguageSupport((await import("./mermaid-syntax")).mermaidLanguage),
});

const calc = LanguageDescription.of({
  name: "Calc",
  alias: ["calc"],
  load: async () => new LanguageSupport((await import("./calc-syntax")).calcLanguage),
});

/** LaTeX's, under the name a math block has. */
const latex = languages.find((l) => l.name === "LaTeX")!;
const math = LanguageDescription.of({ name: "Math", alias: ["math"], load: () => latex.load() });

const qr = LanguageDescription.of({
  name: "QR code",
  alias: ["qr"],
  load: async () => new LanguageSupport(StreamLanguage.define({ name: "qr", token: (stream) => (stream.skipToEnd(), null) })),
});

export const codeLanguages: readonly LanguageDescription[] = [...languages, mermaid, calc, math, qr];

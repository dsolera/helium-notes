/**
 * The languages a fenced code block can name, in view mode and in the editor (Requirements: 8):
 * those of @codemirror/language-data, and Mermaid (Requirements: 46), whose colours are our own
 * (mermaid-syntax.ts); ```` ```math ```` is LaTeX's, and ```` ```calc ```` our own (calc-syntax.ts,
 * Requirements: 48). Each is loaded the first time a block needs it.
 */
import { LanguageDescription, LanguageSupport } from "@codemirror/language";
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

export const codeLanguages: readonly LanguageDescription[] = [...languages, mermaid, calc, math];

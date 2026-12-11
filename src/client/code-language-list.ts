/**
 * The languages a fenced code block can name, in view mode and in the editor (Requirements: 8):
 * those of @codemirror/language-data, and Mermaid (Requirements: 46), whose colours are our own
 * (mermaid-syntax.ts). Each is loaded the first time a block needs it.
 */
import { LanguageDescription, LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

const mermaid = LanguageDescription.of({
  name: "Mermaid",
  alias: ["mermaid"],
  load: async () => new LanguageSupport((await import("./mermaid-syntax")).mermaidLanguage),
});

export const codeLanguages: readonly LanguageDescription[] = [...languages, mermaid];

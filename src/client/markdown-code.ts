/**
 * Markdown as Helium Notes reads it, for Markdown inside a fenced code block (```` ```markdown ````):
 * in view mode (code-highlight.ts) and inside the editor's fences (editor.ts), so
 * `[[wikilinks]]`, `![[embeds]]`, `#tags`, `[attributes]` and `==highlight==` are coloured there
 * as in the note itself, rather than by the stock Markdown grammar of @codemirror/language-data.
 * Frontmatter is left out: a code block's first line is not the top of a note.
 */
import { LanguageDescription, type Language } from "@codemirror/language";
import { codeLanguages as languages } from "./code-language-list";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Attribute, Embed, Hashtag, Highlight, HtmlTags, Icon, InlineMath, PlainCodeBlocks, TaskStates, Wikilink } from "./markdown-syntax";

/** The Markdown extensions of a note's body, shared with the editor (editor.ts). */
export const NOTE_SYNTAX = [Highlight, Hashtag, Icon, Attribute, Wikilink, Embed, TaskStates, PlainCodeBlocks, HtmlTags, InlineMath];

let language: Language | null = null;

/** Helium Notes' Markdown, built the first time it is needed. */
export function noteMarkdown(): Language {
  language ??= markdown({ base: markdownLanguage, codeLanguages: languages, completeHTMLTags: false, extensions: NOTE_SYNTAX }).language;
  return language;
}

/**
 * The language a fence's info names, as @codemirror/lang-markdown finds it (by name or alias),
 * with Helium Notes' Markdown for Markdown.
 */
export function fenceLanguage(info: string): Language | LanguageDescription | null {
  const found = LanguageDescription.matchLanguageName(languages, info, true);
  return found?.name === "Markdown" ? noteMarkdown() : found;
}

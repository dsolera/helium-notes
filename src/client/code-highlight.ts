/**
 * Colours fenced code blocks in view mode (Requirements: 8) with the editor's own grammars, so
 * code looks the same while reading and editing. Loaded on demand, only for notes with code
 * blocks that name a language; each grammar is loaded the first time it is needed.
 *
 * Tokens get the `tok-*` classes of @lezer/highlight's classHighlighter, which the editor uses
 * too; the colours are in styles.css. Markdown is read as Helium Notes reads notes (markdown-code.ts).
 */
import { own } from "./embed-scope";
import { LanguageDescription } from "@codemirror/language";
import { codeLanguages as languages } from "./code-language-list";
import { classHighlighter, highlightCode } from "@lezer/highlight";

/** The language named by a `language-xxx` class (markdown-it sets it from the fence's info). */
export function blockLanguage(code: Element): string | null {
  for (const cls of code.classList) if (cls.startsWith("language-")) return cls.slice("language-".length);
  return null;
}

export async function highlightCodeBlocks(root: HTMLElement): Promise<void> {
  const blocks = own(root, "pre > code");
  await Promise.all(
    blocks.map(async (code) => {
      const name = blockLanguage(code);
      const description = name ? LanguageDescription.matchLanguageName(languages, name) : null;
      if (!description) return;
      let language;
      try {
        // Markdown as Helium Notes reads it, with its wikilinks, embeds, tags and attributes.
        language = description.name === "Markdown" ? (await import("./markdown-code")).noteMarkdown() : (await description.load()).language;
      } catch {
        return; // Offline or failed to load: the block stays plain.
      }
      const text = code.textContent ?? "";
      const tree = language.parser.parse(text);
      const out = document.createDocumentFragment();
      // Text is added as text nodes, never parsed as HTML.
      highlightCode(
        text,
        tree,
        classHighlighter,
        (piece, classes) => {
          if (!classes) return out.append(piece);
          const span = document.createElement("span");
          span.className = classes;
          span.textContent = piece;
          out.append(span);
        },
        () => out.append("\n"),
      );
      if (code.isConnected && code.textContent === text) code.replaceChildren(out);
    }),
  );
}

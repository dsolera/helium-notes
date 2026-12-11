/**
 * The languages a fenced code block can name (```` ```ts ````) and get colours for, in view mode
 * and in the editor (Requirements: 8): those of code-language-list.ts, found by their name or
 * an alias (`LanguageDescription.matchLanguageName`). For the editor's suggestions after a fence
 * (widget-completion.ts), so the exact name need not be known.
 */
import type { LanguageDescription } from "@codemirror/language";
import { codeLanguages as languages } from "./code-language-list";

/** A language, and the words that name it after a fence, shortest first. */
export interface FenceLanguage {
  name: string;
  words: string[];
}

/**
 * Each language with the words a fence can carry: its aliases (which hold its name in lower
 * case), without those with a space, as the fence's first word ends at one (`ms sql`). File
 * extensions are not among them: `py` names no language.
 */
export function fenceLanguages(list: readonly LanguageDescription[] = languages): FenceLanguage[] {
  const out: FenceLanguage[] = [];
  const seen = new Set<string>();
  for (const lang of list) {
    if (seen.has(lang.name)) continue;
    seen.add(lang.name);
    const words = [...new Set([...lang.alias, lang.name.toLowerCase()])].filter((w) => w && !/\s/.test(w));
    if (words.length) out.push({ name: lang.name, words: words.sort((a, b) => a.length - b.length || (a < b ? -1 : 1)) });
  }
  return out;
}

/** A language a word being typed may name: the word to write, the language, its other words. */
export interface LanguageMatch {
  word: string;
  name: string;
  others: string[];
}

/**
 * The languages with a word starting with `typed` (any case), each once, by the word to write:
 * the one typed when it is whole, else the shortest. The one typed whole first, then those whose
 * own name starts so, then the others (another name: `jade` for Pug), each by word.
 * Empty `typed`: every language, by its shortest word.
 */
export function languagesFor(typed: string, list: readonly FenceLanguage[] = fenceLanguages()): LanguageMatch[] {
  const t = typed.toLowerCase();
  const out: LanguageMatch[] = [];
  for (const lang of list) {
    const matching = lang.words.filter((w) => w.startsWith(t));
    if (!matching.length) continue;
    const word = matching.includes(t) ? t : matching[0]!;
    out.push({ word, name: lang.name, others: lang.words.filter((w) => w !== word) });
  }
  // `j`: Java and JavaScript before `jade` (Pug) and `jruby` (Ruby).
  const own = (m: LanguageMatch) => Number(m.name.toLowerCase().startsWith(t));
  return out.sort((a, b) => Number(b.word === t) - Number(a.word === t) || own(b) - own(a) || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));
}

/**
 * The interface's languages (Requirements: 54): those with a catalog, each named in its own
 * language for the Settings page. `appearance.language` is a language tag (`it`, `de`, `es`, `fr`, `en-GB`): the
 * text comes from its language's catalog, the local forms of dates and numbers from the whole tag.
 * A translation is loaded only when used (its own chunk in the browser).
 */
import en from "./en";
import type { Message, Plural, Translation } from "./index";

export const LANGUAGES = ["en", "de", "es", "fr", "it"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each language's name, in itself. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", de: "Deutsch", es: "Español", fr: "Français", it: "Italiano" };

/**
 * The pseudo-language, for checking the interface (docs/dev-environment.md): English made
 * longer and accented, between ⟦ ⟧, so text that does not come from the catalog stands out, and
 * so does a layout that breaks with longer words. Set in config.yaml only; not offered in Settings.
 */
export const PSEUDO = "qps-ploc";

/** A tag's language: `en` for `en-GB`. */
export const baseLanguage = (tag: string) => tag.split("-")[0]!.toLowerCase();

/** A language tag whose language has a catalog, tidied (`EN-gb`: `en-GB`), or null. */
export function validLanguage(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let tag: string;
  try {
    tag = Intl.getCanonicalLocales(value.trim())[0]!;
  } catch {
    return null;
  }
  if (tag.toLowerCase() === PSEUDO) return PSEUDO;
  return (LANGUAGES as readonly string[]).includes(baseLanguage(tag)) ? tag : null;
}

/** The translation for a tag's language: nothing for English, the source. */
export async function loadTranslation(tag: string): Promise<Partial<Translation>> {
  if (tag === PSEUDO) return pseudoTranslation();
  switch (baseLanguage(tag)) {
    case "de":
      return (await import("./de")).default;
    case "es":
      return (await import("./es")).default;
    case "fr":
      return (await import("./fr")).default;
    case "it":
      return (await import("./it")).default;
    default:
      return {};
  }
}

const ACCENTED: Record<string, string> = Object.fromEntries(
  [..."aàbƀcçdđeéfƒgĝhĥiíjĵkķlĺmɱnñoöpþqǫrŕsštŧuüvṽwŵxẋyýzž"].flatMap((c, i, all) => (i % 2 ? [] : [[c, all[i + 1]!], [c.toUpperCase(), all[i + 1]!.toUpperCase()]])),
);

/** One text made pseudo: letters accented, placeholders and markup kept, about 40% longer. */
function pseudo(text: string): string {
  const parts = text.split(/(\{\w+\}|<[^>]*>)/);
  const body = parts.map((p, i) => (i % 2 ? p : p.replace(/[A-Za-z]/g, (c) => ACCENTED[c] ?? c))).join("");
  const letters = text.replace(/\{\w+\}/g, "").length;
  return `⟦${body}${"·".repeat(Math.ceil(letters * 0.4))}⟧`;
}

function pseudoTranslation(): Partial<Translation> {
  const out: Record<string, Message> = {};
  for (const [key, message] of Object.entries(en) as [string, Message][]) {
    out[key] = typeof message === "string" ? pseudo(message) : (Object.fromEntries(Object.entries(message).map(([form, text]) => [form, pseudo(text!)])) as Plural);
  }
  return out as Partial<Translation>;
}

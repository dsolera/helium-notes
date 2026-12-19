/** The interface's text (Requirements: 54): messages, placeholders, plural forms, and the catalog kept tidy. */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setFormats } from "../format";
import en from "./en";
import { currentLanguage, joinList, setLanguage, t, tNodes, type Plural } from "./index";

afterEach(() => {
  setLanguage("en");
  setFormats({ numbers: "plain", locale: undefined });
});

test("placeholders filled by name; numbers in the form chosen for numbers", () => {
  expect(t("error.other", { code: "boom" })).toBe("Something went wrong (boom).");
  expect(t("footer.words", { count: 12345 })).toBe("12345 words");
  setFormats({ numbers: "local", locale: "en" });
  expect(t("footer.words", { count: 12345 })).toBe("12,345 words");
});

test("counts: zero, one and other in English", () => {
  expect(t("rename.linksUpdated", { count: 0 })).toBe("No other note linked to it.");
  expect(t("rename.linksUpdated", { count: 1 })).toBe("Links updated in 1 note.");
  expect(t("rename.linksUpdated", { count: 3 })).toBe("Links updated in 3 notes.");
  // Without a zero form, 0 takes the language's own (English: other).
  expect(t("footer.words", { count: 0 })).toBe("0 words");
});

test("another language: its plural rules, its text, English for what it lacks", () => {
  setLanguage("pl", {
    "footer.words": { one: "{count} słowo", few: "{count} słowa", many: "{count} słów", other: "{count} słowa" },
  });
  expect(currentLanguage()).toBe("pl");
  expect([1, 2, 5, 22, 25].map((count) => t("footer.words", { count }))).toEqual(["1 słowo", "2 słowa", "5 słów", "22 słowa", "25 słów"]);
  expect(t("menu.settings")).toBe("Settings");
});

test("nodes inside a sentence, in the translation's order", () => {
  const link = { nodeType: 1 } as unknown as Node;
  expect(tNodes("settings.accessAddress", { address: "x", account: link })).toEqual(["Its address: ", "x", ". Tokens are made in ", link, "."]);
  setLanguage("it", { "settings.accessAddress": "I token si creano in {account}; indirizzo: {address}" });
  expect(tNodes("settings.accessAddress", { address: "x", account: link })).toEqual(["I token si creano in ", link, "; indirizzo: ", "x"]);
});

test("lists joined as the language joins them, English without a comma before the last word", () => {
  expect(joinList(["a", "b", "c"], "disjunction")).toBe("a, b or c");
  expect(joinList(["a", "b"])).toBe("a and b");
  setLanguage("it");
  expect(joinList(["a", "b", "c"], "disjunction")).toBe("a, b o c");
});

test("the catalog: every plural has its other form, with the same placeholders in each form", () => {
  for (const [key, message] of Object.entries(en)) {
    if (typeof message === "string") continue;
    const plural = message as Plural;
    expect(plural.other, key).toBeString();
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((n) => n !== "count").sort();
    for (const form of Object.values(plural)) expect(names(form!), key).toEqual(names(plural.other));
  }
});

/** Every key is used by the code (as `"key"`), so the catalog holds no text the interface no longer shows. */
test("the catalog: no key left unused", () => {
  let code = "";
  for (const dir of ["src/client", "src/server", "src/shared"]) {
    for (const file of readdirSync(dir, { recursive: true }) as string[]) {
      if (/\.ts$/.test(file) && !file.endsWith(".test.ts") && join(dir, file) !== "src/shared/i18n/en.ts") code += readFileSync(join(dir, file), "utf8");
    }
  }
  const unused = Object.keys(en).filter((key) => !code.includes(`"${key}"`));
  expect(unused).toEqual([]);
});

test("appearance.language: a tag of a language with a catalog, tidied; the pseudo-language too", async () => {
  const { validLanguage, loadTranslation, PSEUDO } = await import("./languages");
  expect(validLanguage("en")).toBe("en");
  expect(validLanguage(" EN-gb ")).toBe("en-GB");
  expect(validLanguage("xx")).toBeNull();
  expect(validLanguage("not a tag")).toBeNull();
  expect(validLanguage(42)).toBeNull();
  expect(validLanguage("QPS-ploc")).toBe(PSEUDO);
  expect(await loadTranslation("en-GB")).toEqual({});
});

test("the pseudo-language: every message, accented and longer, placeholders and markup kept", async () => {
  const { loadTranslation, PSEUDO } = await import("./languages");
  const pseudo = await loadTranslation(PSEUDO);
  expect(Object.keys(pseudo).length).toBe(Object.keys(en).length);
  setLanguage(PSEUDO, pseudo);
  const text = t("error.other", { code: "boom" });
  expect(text).toStartWith("⟦Šöɱéŧĥíñĝ");
  expect(text).toContain("(boom)");
  expect(text).toEndWith("⟧");
  expect(text.length).toBeGreaterThan("Something went wrong (boom).".length * 1.3);
  expect(t("footer.words", { count: 2 })).toContain("2 ŵöŕđš");
});

/**
 * Each translation: every key, each message the same kind as English (text or plural forms), the
 * same placeholders, and the plural forms its language's rules use.
 */
test("each translation: every key, the same placeholders, its language's plural forms", async () => {
  const { LANGUAGES, loadTranslation } = await import("./languages");
  const names = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort();
  for (const language of LANGUAGES.filter((l) => l !== "en")) {
    const translation = (await loadTranslation(language)) as Record<string, string | Plural>;
    expect(Object.keys(translation).sort(), language).toEqual(Object.keys(en).sort());
    const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
    for (const [key, english] of Object.entries(en) as [string, string | Plural][]) {
      const message = translation[key]!;
      expect(typeof message, `${language} ${key}`).toBe(typeof english);
      if (typeof english === "string") {
        expect(names(message as string), `${language} ${key}`).toEqual(names(english));
        continue;
      }
      const forms = message as Plural;
      const all = names(Object.values(english).join(" ")).filter((n) => n !== "count");
      for (const category of categories) expect(forms[category as keyof Plural], `${language} ${key} ${category}`).toBeString();
      if (english.zero !== undefined) expect(forms.zero, `${language} ${key} zero`).toBeString();
      for (const form of Object.values(forms)) expect(names(form!).filter((n) => n !== "count"), `${language} ${key}`).toEqual(all);
    }
  }
});

test("French: 0 and 1 are singular, a million takes \"de\", and no-break spaces before : ; ? ! and inside « »", async () => {
  const { loadTranslation } = await import("./languages");
  const fr = await loadTranslation("fr");
  setLanguage("fr", fr);
  expect([0, 1, 2, 1_000_000].map((count) => t("footer.words", { count }))).toEqual(["0 mot", "1 mot", "2 mots", "1000000 de mots"]);
  expect(t("rename.linksUpdated", { count: 0 })).toBe("Aucune autre note n'y renvoyait.");
  expect(t("delete.name", { name: "Plan" })).toBe("« Plan »");
  const texts = Object.values(fr).flatMap((m) => (typeof m === "string" ? [m] : Object.values(m)));
  expect(texts.filter((s) => / [:;?!]|« | »/.test(s!))).toEqual([]);
});

test("Spanish: one, \"de\" for a million, « » without spaces, ¿ before a question", async () => {
  const { loadTranslation } = await import("./languages");
  const es = await loadTranslation("es");
  setLanguage("es", es);
  expect([0, 1, 2, 1_000_000].map((count) => t("footer.words", { count }))).toEqual(["0 palabras", "1 palabra", "2 palabras", "1000000 de palabras"]);
  expect(t("delete.name", { name: "Plan" })).toBe("«Plan»");
  const texts = Object.values(es).flatMap((m) => (typeof m === "string" ? [m] : Object.values(m))) as string[];
  // A question is opened with ¿ (code, syntax and placeholders aside).
  expect(texts.filter((s) => /^[^¿`]*\?$/.test(s) && !s.includes("¿"))).toEqual([]);
});

test("German: one and other, „…“ around names", async () => {
  const { loadTranslation } = await import("./languages");
  setLanguage("de", await loadTranslation("de"));
  expect([0, 1, 2].map((count) => t("footer.words", { count }))).toEqual(["0 Wörter", "1 Wort", "2 Wörter"]);
  expect(t("rename.linksUpdated", { count: 0 })).toBe("Keine andere Notiz hat darauf verlinkt.");
  expect(t("delete.name", { name: "Plan" })).toBe("„Plan“");
});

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

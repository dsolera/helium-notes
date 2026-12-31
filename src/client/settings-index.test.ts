/** Finding a setting by its words (settings-index.ts, Requirements: 59). */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { CONFIG_OPTIONS } from "../shared/config-options";
import { setLanguage } from "../shared/i18n";
import de from "../shared/i18n/de";
import { matchesWords } from "./match-words";
import { FINDABLE, findSettings, settingUrl, type FindPage } from "./settings-index";

afterEach(() => setLanguage("en"));
const ids = (query: string, page: FindPage) => findSettings(query, page).map((f) => f.id);

test("every word, in any order, without case or accents; short ones only at a word's start", () => {
  expect(matchesWords("Text size", "SIZE text")).toBe(true);
  expect(matchesWords("Text size", "text font")).toBe(false);
  expect(matchesWords("Contraseña", "contrasena")).toBe(true);
  expect(matchesWords("Papierkorb", "korb")).toBe(true);
  expect(matchesWords("Maintain", "ai")).toBe(false);
  expect(matchesWords("an AI agent", "ai")).toBe(true);
  expect(matchesWords("==text== highlighted", "==")).toBe(true);
});

test("found by name, group and other words, each on its page", () => {
  expect(ids("palette", "settings")).toEqual(["appearance.palette"]);
  expect(ids("dark", "settings")).toContain("appearance.palette");
  expect(ids("wider", "settings")).toEqual(["content-width"]);
  expect(ids("formatting", "settings")).toEqual(["editor-toolbar"]);
  expect(ids("trash", "settings")).toEqual(["bin.keep-days"]);
  expect(ids("2fa", "account")).toEqual(["two-factor"]);
  expect(ids("backup", "account")).toEqual(["storage"]);
  expect(ids("notifications", "settings")).toContain("push");
  expect(ids("  ", "settings")).toEqual([]);
  expect(ids("zzz", "settings")).toEqual([]);
});

test("in the interface's language", () => {
  setLanguage("de", de);
  expect(ids("schriftgrosse", "settings")).toEqual([]);
  expect(ids("dunkel", "settings")).toContain("appearance.palette");
  expect(ids("passwort", "account")).toContain("password");
});

test("every option on the Settings page can be found, each id once", () => {
  const all = FINDABLE.map((f) => f.id);
  expect(new Set(all).size).toBe(all.length);
  // Set in the file only.
  const fileOnly = ["storage.limit", "demo.enabled"];
  for (const { key } of CONFIG_OPTIONS) if (!fileOnly.includes(key)) expect(all).toContain(key);
  const code = readFileSync("src/client/settings-view.ts", "utf8") + readFileSync("src/client/views.ts", "utf8");
  const options = CONFIG_OPTIONS.map((o) => o.key as string);
  for (const id of all) if (!options.includes(id)) expect(code).toContain(`"${id}"`);
});

test("a link to a setting names one there is, and no link goes to Settings alone", () => {
  expect(settingUrl("math.enabled")).toBe("/settings/config#find=math.enabled");
  expect(settingUrl("tokens")).toBe("/settings/account#find=tokens");
  const known = new Set(FINDABLE.map((f) => f.id));
  const dir = new URL("./", import.meta.url).pathname;
  const used: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const text = readFileSync(dir + file, "utf8");
    for (const [, args] of text.matchAll(/settingLink\(([^()]*)/g)) for (const [, id] of args!.matchAll(/"([^"]+)"/g)) if (id !== "rest") used.push(id!);
    expect([file, /href: "\/settings\/(?:config|account)"/.test(text)]).toEqual([file, false]);
  }
  expect(used.length).toBeGreaterThan(8);
  expect(used.filter((id) => !known.has(id))).toEqual([]);
});

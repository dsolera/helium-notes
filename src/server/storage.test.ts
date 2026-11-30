import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDataDirs } from "./storage";
import { HOME_CONTENT } from "../shared/home";
import { BLANK_TEMPLATE, JOURNAL_TEMPLATE } from "./templates";
import { DEFAULT_CONFIG, readSettings } from "./settings";

let dataDir: string;
beforeEach(async () => (dataDir = await mkdtemp(join(tmpdir(), "markling-storage-"))));
afterEach(() => rm(dataDir, { recursive: true, force: true }));

test("first start: the notes folder with Home.md, and templates with Default.md and Journal.md like the built-in ones", async () => {
  await ensureDataDirs(dataDir);
  expect((await readdir(dataDir)).sort()).toEqual(["config.yaml", "notes", "templates"]);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(DEFAULT_CONFIG);
  expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(HOME_CONTENT);
  expect(await readFile(join(dataDir, "templates", "Default.md"), "utf8")).toBe(BLANK_TEMPLATE);
  expect(await readFile(join(dataDir, "templates", "Journal.md"), "utf8")).toBe(JOURNAL_TEMPLATE);
});

test("later starts: templates deleted on purpose stay deleted, and nothing is overwritten", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "templates", "Default.md"));
  await rm(join(dataDir, "templates", "Journal.md"));
  await ensureDataDirs(dataDir);
  expect(await readdir(join(dataDir, "templates"))).toEqual([]);
});

test("later starts: a Home.md deleted on purpose is not written again", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "notes", "Home.md"));
  await ensureDataDirs(dataDir);
  expect(await readdir(join(dataDir, "notes"))).toEqual([]);
});

test("config.yaml: written again when missing, as the default changes nothing: the journal stays off, without warnings", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "config.yaml"));
  await ensureDataDirs(dataDir);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(DEFAULT_CONFIG);
  const warnings: string[] = [];
  expect(await readSettings(dataDir, (m) => warnings.push(m))).toEqual({ journalFolder: null });
  expect(warnings).toEqual([]);
});

test("config.yaml: an existing one is never overwritten", async () => {
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: Diary\n");
  await ensureDataDirs(dataDir);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe("journal:\n  folder: Diary\n");
  expect(await readSettings(dataDir)).toEqual({ journalFolder: "Diary" });
});

test("config.yaml: the commented-out journal lines, uncommented, turn the journal on", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(journal:|  folder:)/gm, "$1"));
  expect(await readSettings(dataDir)).toEqual({ journalFolder: "Journal" });
});

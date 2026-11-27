import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDataDirs } from "./storage";
import { HOME_CONTENT } from "../shared/home";
import { BLANK_TEMPLATE, JOURNAL_TEMPLATE } from "./templates";

let dataDir: string;
beforeEach(async () => (dataDir = await mkdtemp(join(tmpdir(), "markling-storage-"))));
afterEach(() => rm(dataDir, { recursive: true, force: true }));

test("first start: the notes folder with Home.md, and templates with Default.md and Journal.md like the built-in ones", async () => {
  await ensureDataDirs(dataDir);
  expect((await readdir(dataDir)).sort()).toEqual(["notes", "templates"]);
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

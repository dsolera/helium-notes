import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDataDirs } from "./storage";
import { homeGuide } from "../shared/home";
import { BLANK_TEMPLATE, journalTemplate } from "./templates";
import { DEFAULT_CONFIG, ignoreTest, readSettings } from "./settings";
import { DEFAULT_MAPS_URL } from "../shared/location";

let dataDir: string;
beforeEach(async () => (dataDir = await mkdtemp(join(tmpdir(), "helium-storage-"))));
afterEach(() => rm(dataDir, { recursive: true, force: true }));

test("first start: the notes folder with Home.md, and templates with Default.md and Journal.md like the built-in ones", async () => {
  await ensureDataDirs(dataDir);
  expect((await readdir(dataDir)).sort()).toEqual(["config.yaml", "notes", "templates"]);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(DEFAULT_CONFIG);
  expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(homeGuide());
  expect(await readFile(join(dataDir, "templates", "Default.md"), "utf8")).toBe(BLANK_TEMPLATE);
  expect(await readFile(join(dataDir, "templates", "Journal.md"), "utf8")).toBe(journalTemplate());
});

test("later starts: templates deleted on purpose stay deleted, and nothing is overwritten", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "templates", "Default.md"));
  await rm(join(dataDir, "templates", "Journal.md"));
  await ensureDataDirs(dataDir);
  expect(await readdir(join(dataDir, "templates"))).toEqual([]);
});

test("the sample Home is the one a first start writes, in English: the widgets, then the guide", async () => {
  const sample = await readFile(join(import.meta.dir, "..", "..", "samples", "notes", "Home.md"), "utf8");
  expect(sample).toBe(homeGuide());
  expect(sample.indexOf("```tags")).toBeLessThan(sample.indexOf("## Welcome to Helium Notes"));
});

test("later starts: a Home.md deleted on purpose is not written again", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "notes", "Home.md"));
  await ensureDataDirs(dataDir);
  expect(await readdir(join(dataDir, "notes"))).toEqual([]);
});

test("first start with a notes folder Docker made for a mounted volume: Home.md is written all the same", async () => {
  await mkdir(join(dataDir, "notes", "Shared"), { recursive: true });
  await writeFile(join(dataDir, "notes", "Shared", "Groceries.md"), "Milk.\n");
  await ensureDataDirs(dataDir);
  expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(homeGuide());
});

test("a notes folder the server cannot write to is refused at once", async () => {
  await mkdir(join(dataDir, "notes"));
  await chmod(join(dataDir, "notes"), 0o555);
  try {
    await expect(ensureDataDirs(dataDir)).rejects.toMatchObject({ code: "EACCES" });
  } finally {
    await chmod(join(dataDir, "notes"), 0o755);
  }
});

test("journal.folder: spelt as the folder already there in another case, where entries are saved", async () => {
  await mkdir(join(dataDir, "notes", "Diary", "Days"), { recursive: true });
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: diary/days\n");
  expect((await readSettings(dataDir, () => {})).journalFolder).toBe("Diary/Days");
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: diary/new\n");
  expect((await readSettings(dataDir, () => {})).journalFolder).toBe("Diary/new");
});

test("config.yaml: written again when missing, as the default changes nothing: the journal stays off, without warnings", async () => {
  await ensureDataDirs(dataDir);
  await rm(join(dataDir, "config.yaml"));
  await ensureDataDirs(dataDir);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(DEFAULT_CONFIG);
  const warnings: string[] = [];
  expect(await readSettings(dataDir, (m) => warnings.push(m))).toEqual({ palette: "slate", font: "argon", language: "en", dates: "iso", numbers: "plain", journalFolder: null, ignore: ["@eaDir", "#recycle"], mapsUrl: DEFAULT_MAPS_URL, mapWidget: null, externalImages: "show", notifyTime: "08:00", remindMinutes: 0, mermaidEnabled: false, mathEnabled: false, mcpEnabled: false, restEnabled: false, sharingEnabled: false, instanceName: "", historyIntervalMs: 600_000, historyMaxAgeMs: 365 * 86_400_000, binKeepMs: 30 * 86_400_000, storageLimit: null, demo: false });
  expect(warnings).toEqual([]);
});

test("config.yaml: an existing one is never overwritten", async () => {
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: Diary\n");
  await ensureDataDirs(dataDir);
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe("journal:\n  folder: Diary\n");
  expect(await readSettings(dataDir)).toEqual({ palette: "slate", font: "argon", language: "en", dates: "iso", numbers: "plain", journalFolder: "Diary", ignore: ["@eaDir", "#recycle"], mapsUrl: DEFAULT_MAPS_URL, mapWidget: null, externalImages: "show", notifyTime: "08:00", remindMinutes: 0, mermaidEnabled: false, mathEnabled: false, mcpEnabled: false, restEnabled: false, sharingEnabled: false, instanceName: "", historyIntervalMs: 600_000, historyMaxAgeMs: 365 * 86_400_000, binKeepMs: 30 * 86_400_000, storageLimit: null, demo: false });
});

test("config.yaml: the commented-out journal lines, uncommented, turn the journal on", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(journal:|  folder:)/gm, "$1"));
  expect(await readSettings(dataDir)).toEqual({ palette: "slate", font: "argon", language: "en", dates: "iso", numbers: "plain", journalFolder: "Journal", ignore: ["@eaDir", "#recycle"], mapsUrl: DEFAULT_MAPS_URL, mapWidget: null, externalImages: "show", notifyTime: "08:00", remindMinutes: 0, mermaidEnabled: false, mathEnabled: false, mcpEnabled: false, restEnabled: false, sharingEnabled: false, instanceName: "", historyIntervalMs: 600_000, historyMaxAgeMs: 365 * 86_400_000, binKeepMs: 30 * 86_400_000, storageLimit: null, demo: false });
});

test("config.yaml: the commented-out ignore lines, uncommented, replace the default list", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(ignore:|  - )/gm, "$1"));
  expect(await readSettings(dataDir)).toEqual({ palette: "slate", font: "argon", language: "en", dates: "iso", numbers: "plain", journalFolder: null, ignore: ["@eaDir", "#recycle", "*.tmp"], mapsUrl: DEFAULT_MAPS_URL, mapWidget: null, externalImages: "show", notifyTime: "08:00", remindMinutes: 0, mermaidEnabled: false, mathEnabled: false, mcpEnabled: false, restEnabled: false, sharingEnabled: false, instanceName: "", historyIntervalMs: 600_000, historyMaxAgeMs: 365 * 86_400_000, binKeepMs: 30 * 86_400_000, storageLimit: null, demo: false });
});

test("config.yaml: ignore, set empty, skips only dot names; invalid, keeps the default with a warning", async () => {
  await writeFile(join(dataDir, "config.yaml"), "ignore: []\n");
  expect((await readSettings(dataDir)).ignore).toEqual([]);
  await writeFile(join(dataDir, "config.yaml"), "ignore:\n");
  expect((await readSettings(dataDir)).ignore).toEqual([]);
  const warnings: string[] = [];
  for (const bad of ["ignore: \"@eaDir\"\n", "ignore:\n  - a/b\n", "ignore:\n  - \"\"\n"]) {
    await writeFile(join(dataDir, "config.yaml"), bad);
    expect((await readSettings(dataDir, (m) => warnings.push(m))).ignore).toEqual(["@eaDir", "#recycle"]);
  }
  // Logged once: the same warning is not repeated at every read.
  expect(warnings).toEqual(["config.yaml: ignore must be a list of file or folder names; using the default (@eaDir, #recycle)"]);
});

test("config.yaml: maps, each commented-out example works; anything but an address with {lat} and {lon} is Google Maps, with a warning", async () => {
  const examples = DEFAULT_CONFIG.split("\n").filter((l) => l.startsWith("#maps: "));
  expect(examples).toHaveLength(3);
  for (const line of examples) {
    await writeFile(join(dataDir, "config.yaml"), line.slice(1) + "\n");
    expect((await readSettings(dataDir)).mapsUrl).toBe(JSON.parse(line.slice("#maps: ".length)));
  }
  expect(examples[0]).toBe(`#maps: "${DEFAULT_MAPS_URL}"`);
  const warnings: string[] = [];
  for (const bad of ["maps: https://example.com/map\n", 'maps: "javascript:alert({lat},{lon})"\n', "maps: 3\n", 'maps: "not a url {lat} {lon}"\n']) {
    await writeFile(join(dataDir, "config.yaml"), bad);
    expect((await readSettings(dataDir, (m) => warnings.push(m))).mapsUrl).toBe(DEFAULT_MAPS_URL);
  }
  expect(warnings).toEqual(["config.yaml: maps must be an http or https address with {lat} and {lon} in it; using Google Maps"]);
});

test("ignore patterns match whole names, with * and ?, and dot names always", () => {
  const ignored = ignoreTest(["@eaDir", "*.tmp", "Thumbs?.db"]);
  expect(["@eaDir", "notes.tmp", "Thumbs1.db", ".git", ".x.md"].every(ignored)).toBe(true);
  expect(["@eaDir2", "my @eaDir", "notes.tmp.md", "Thumbs.db", "Ideas.md"].some(ignored)).toBe(false);
  expect(ignoreTest([])(".git")).toBe(true);
  expect(ignoreTest([])("@eaDir")).toBe(false);
});

test("config.yaml: notifications.time, the commented-out example works; off stops it; anything else is 08:00, with a warning", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(notifications:|  time: )/gm, "$1"));
  expect((await readSettings(dataDir)).notifyTime).toBe("07:30");
  for (const [text, time] of [["7:05", "07:05"], ['"21:00"', "21:00"], ["off", null], ["false", null], ["Off", null]] as const) {
    await writeFile(join(dataDir, "config.yaml"), `notifications:\n  time: ${text}\n`);
    expect((await readSettings(dataDir)).notifyTime).toBe(time);
  }
  const warnings: string[] = [];
  for (const bad of ["24:00", '"8"', "7:60", "soon"]) {
    await writeFile(join(dataDir, "config.yaml"), `notifications:\n  time: ${bad}\n`);
    expect((await readSettings(dataDir, (m) => warnings.push(m))).notifyTime).toBe("08:00");
  }
  expect(warnings).toEqual(['config.yaml: notifications.time must be a time such as "07:30", or off; using 08:00']);
});

test("config.yaml: the commented-out mcp, rest and mermaid lines, uncommented, turn agent access, the REST API and diagrams on", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(map-widget:|mcp:|rest:|mermaid:|  enabled:)/gm, "$1"));
  const settings = await readSettings(dataDir);
  expect(settings.mermaidEnabled).toBe(true);
  expect(settings.mcpEnabled).toBe(true);
  expect(settings.restEnabled).toBe(true);
});

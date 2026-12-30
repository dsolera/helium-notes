/**
 * A public demo of Helium Notes (Requirements: 56; docs/decisions.md, "A public demo"), turned on by
 * `demo.enabled` in config.yaml. Decided once, at startup, before the data folder is set up
 * (index.ts): a demo only ever runs on a data folder it filled with the sample notes itself, so a
 * real one, with someone's notes, is never opened to visitors by a stray line in its config.yaml.
 *
 * - An empty data folder (no notes folder, or an empty one) is filled with the samples
 *   (samples/notes and samples/templates, embedded: demo-samples.ts) and marked with DEMO_MARKER.
 * - A folder with the mark is a demo again; an emptied notes folder in it is filled again, so
 *   resetting a demo is deleting its notes (or the whole folder) and restarting.
 * - Any other folder: the demo stays off, with an error in the log, and nothing is changed.
 *
 * The samples' dates are moved so that they are right on the day they are written (SAMPLES_TODAY).
 *
 * Every DEMO_RESET_MS (30 minutes, fixed), a running demo is put back as it started: notes,
 * templates, history and bin emptied and the samples written again (resetDemo, from api.ts).
 *
 * Asked for by `demo.enabled` in config.yaml, or by the HELIUM_DEMO environment variable, for
 * hosts where the data folder cannot be prepared beforehand (temporary storage): it
 * writes `demo.enabled: true` into config.yaml, with the settings the samples use (DEMO_SETTINGS)
 * where the file does not set them, keeping its comments, and only on a folder a demo may take.
 *
 * What a demo turns off is decided where each thing is: settings.ts (agent access, REST, sharing,
 * notifications, the storage limit), api.ts (the routes, DEMO_BLOCKED), auth/routes.ts (visitors
 * logged in without a password), pwa.ts (not installable), and the client (client/demo.ts).
 */
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ConfigKey, ConfigValues } from "../shared/config-options";
import { editConfig } from "./config-file";
import { isoDate } from "../shared/format";
import { DEMO_SAMPLES } from "./demo-samples";
import { CONFIG_FILE, DEFAULT_CONFIG, markDemoFolder, parseConfig, readConfigText } from "./settings";
import { BIN_DIR } from "./bin";
import { HISTORY_DIR } from "./history";
import { NOTES_DIR } from "./storage";
import { TEMPLATES_DIR } from "./templates";

/** The mark of a data folder a demo filled: a file at its top, saying what it is. */
export const DEMO_MARKER = ".demo";

const MARKER_TEXT = `This data folder holds a Helium Notes demo (demo.enabled in config.yaml, or
HELIUM_DEMO): Helium Notes filled it with its sample notes. While this file is
here, Helium Notes may run it as a demo, open to anyone without a password. Delete
the notes folder to have the samples back at the next start.
`;

/** How often a running demo is put back to the samples (Requirements: 56): fixed, not an option. */
export const DEMO_RESET_MS = 30 * 60 * 1000;

/**
 * Puts a demo back as it started: the notes, templates, history and bin emptied (their folders
 * kept, so the index's watcher stays on the notes folder), then the samples written again.
 * Sessions, settings and the mark stay. Run inside the write queue, then the index re-scanned.
 */
export async function resetDemo(dataDir: string, log: (message: string) => void = console.log): Promise<void> {
  for (const dir of [NOTES_DIR, TEMPLATES_DIR, HISTORY_DIR, BIN_DIR]) {
    const path = join(dataDir, dir);
    const entries = await readdir(path).catch(() => [] as string[]);
    for (const entry of entries) await rm(join(path, entry), { recursive: true, force: true });
  }
  await fillSamples(dataDir);
  log("Demo: reset to the sample notes");
}

/**
 * The day the samples are written for: "today" in them (Welcome's journal entry, "Due today" in
 * the Widget playground). A demo moves every date in the notes by the days since then, so what is
 * due today, tomorrow or overdue in the samples is so on the day they are filled in.
 */
export const SAMPLES_TODAY = "2026-11-25";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A date in words, as the journal entries' headings have it: `Wednesday, 25 November 2026`. */
const DATE_IN_WORDS = new RegExp(`\\b(?:${WEEKDAYS.join("|")}), (\\d{1,2}) (${MONTHS.join("|")}) (\\d{4})\\b`, "g");

/**
 * `text` (a note, or its path) with every date written `YYYY-MM-DD`, or in words with its weekday
 * (DATE_IN_WORDS), moved from SAMPLES_TODAY to `today`, by the same number of days. Counted in
 * UTC, where every day has 24 hours.
 */
export function moveSampleDates(text: string, today: string): string {
  const days = Date.parse(today) - Date.parse(SAMPLES_TODAY);
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => {
      const time = Date.parse(date);
      return Number.isNaN(time) ? date : new Date(time + days).toISOString().slice(0, 10);
    })
    .replace(DATE_IN_WORDS, (_, day: string, month: string, year: string) => {
      const d = new Date(Date.UTC(Number(year), MONTHS.indexOf(month), Number(day)) + days);
      return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    });
}

/**
 * What HELIUM_DEMO writes into config.yaml besides `demo.enabled`, where the file does not set
 * them already: what the samples show (the journal, diagrams, math). Not the
 * map widget, which would have visitors' browsers ask another site for its images: its sample lists the places.
 */
export const DEMO_SETTINGS: Partial<ConfigValues> = {
  "journal.folder": "Journal",
  "mermaid.enabled": true,
  "math.enabled": true,
};

/**
 * Whether the server at `dataDir` runs as a demo, deciding it as the header says, and filling the
 * folder with the samples where it should. `inFile`: config.yaml's `demo.enabled`; `fromEnv`:
 * HELIUM_DEMO, which writes the demo's settings into config.yaml first.
 */
export async function startDemo(dataDir: string, asked: { inFile: boolean; fromEnv?: boolean }, log: (message: string) => void = console.log): Promise<boolean> {
  markDemoFolder(dataDir, false);
  if (!asked.inFile && !asked.fromEnv) return false;
  const marked = await exists(join(dataDir, DEMO_MARKER));
  const notesEmpty = await isEmptyFolder(join(dataDir, NOTES_DIR));
  if (!marked && !notesEmpty) {
    log(
      `Demo: ${asked.fromEnv ? "HELIUM_DEMO" : "demo.enabled"} is set, but ${dataDir} holds notes the demo did not put there: the demo stays off, and nothing is changed. ` +
        "Run a demo on an empty data folder.",
    );
    return false;
  }
  if (asked.fromEnv) await writeDemoSettings(dataDir, log);
  if (notesEmpty) {
    await fillSamples(dataDir);
    if (!marked) await writeFile(join(dataDir, DEMO_MARKER), MARKER_TEXT);
    log(`Demo: ${dataDir} filled with the sample notes`);
  }
  markDemoFolder(dataDir, true);
  log("Demo: on. Visitors are logged in without a password; account features are off");
  return true;
}

/**
 * Writes the sample notes and templates into the data folder. Templates are written only where
 * there are none yet, so a demo's own templates are kept when only its notes were deleted. The
 * notes' dates, and the journal entries' names, are moved to today (moveSampleDates), in the
 * server's time zone.
 */
async function fillSamples(dataDir: string): Promise<void> {
  const templatesThere = !(await isEmptyFolder(join(dataDir, TEMPLATES_DIR)));
  const today = isoDate(new Date());
  for (const [path, source] of DEMO_SAMPLES) {
    const [top, ...rest] = moveSampleDates(path, today).split("/");
    if (top === "templates" && templatesThere) continue;
    const dest = join(dataDir, top === "templates" ? TEMPLATES_DIR : NOTES_DIR, ...rest);
    await mkdir(dirname(dest), { recursive: true });
    const file = Bun.file(source);
    await writeFile(dest, top === "notes" && path.endsWith(".md") ? moveSampleDates(await file.text(), today) : await file.bytes());
  }
}

/**
 * HELIUM_DEMO: `demo.enabled: true` in config.yaml (written from the commented-out default when
 * there is none), and DEMO_SETTINGS where the file does not set them, keeping its comments as the
 * Settings page does (editConfig). Nothing written when all of it is there already.
 */
async function writeDemoSettings(dataDir: string, log: (message: string) => void): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const text = (await readConfigText(dataDir)) ?? DEFAULT_CONFIG;
  const { options } = parseConfig(text);
  const set: Partial<ConfigValues> = {};
  if (!options["demo.enabled"].value) set["demo.enabled"] = true;
  for (const [key, value] of Object.entries(DEMO_SETTINGS) as [ConfigKey, never][]) {
    if (!options[key].set) (set as Record<string, unknown>)[key] = value;
  }
  if (!Object.keys(set).length) return;
  await writeFile(join(dataDir, CONFIG_FILE), editConfig(text, set, []));
  log(`Demo: HELIUM_DEMO wrote ${Object.keys(set).join(", ")} into ${CONFIG_FILE}`);
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null)) !== null;
}

/** Whether `dir` is missing or holds nothing. */
async function isEmptyFolder(dir: string): Promise<boolean> {
  const entries = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  return entries.length === 0;
}

/**
 * A public demo of Markling (Requirements: 56; docs/decisions.md, "A public demo"), turned on by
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
 * What a demo turns off is decided where each thing is: settings.ts (agent access, REST, sharing,
 * notifications, the storage limit), api.ts (the routes, DEMO_BLOCKED), auth/routes.ts (visitors
 * logged in without a password), pwa.ts (not installable), and the client (client/demo.ts).
 */
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DEMO_SAMPLES } from "./demo-samples";
import { markDemoFolder } from "./settings";
import { NOTES_DIR } from "./storage";
import { TEMPLATES_DIR } from "./templates";

/** The mark of a data folder a demo filled: a file at its top, saying what it is. */
export const DEMO_MARKER = ".demo";

const MARKER_TEXT = `This data folder holds a Markling demo (demo.enabled in config.yaml): Markling
filled it with its sample notes. While this file is here, Markling runs it as a
demo, open to anyone without a password. Delete the notes folder to have the
samples back at the next start.
`;

/**
 * Whether the server at `dataDir` runs as a demo, deciding it as the header says, and filling the
 * folder with the samples where it should. `enabled`: config.yaml's `demo.enabled`.
 */
export async function startDemo(dataDir: string, enabled: boolean, log: (message: string) => void = console.log): Promise<boolean> {
  markDemoFolder(dataDir, false);
  if (!enabled) return false;
  const marked = await exists(join(dataDir, DEMO_MARKER));
  const notesEmpty = await isEmptyFolder(join(dataDir, NOTES_DIR));
  if (!marked && !notesEmpty) {
    log(
      `Demo: demo.enabled is set, but ${dataDir} holds notes the demo did not put there: the demo stays off, and nothing is changed. ` +
        "Run a demo on an empty data folder.",
    );
    return false;
  }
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
 * there are none yet, so a demo's own templates are kept when only its notes were deleted.
 */
async function fillSamples(dataDir: string): Promise<void> {
  const templatesThere = !(await isEmptyFolder(join(dataDir, TEMPLATES_DIR)));
  for (const [path, source] of DEMO_SAMPLES) {
    const [top, ...rest] = path.split("/");
    if (top === "templates" && templatesThere) continue;
    const dest = join(dataDir, top === "templates" ? TEMPLATES_DIR : NOTES_DIR, ...rest);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, await Bun.file(source).bytes());
  }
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

import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOME_CONTENT, HOME_PATH } from "../shared/home";
import { CONFIG_FILE, DEFAULT_CONFIG } from "./settings";
import { BLANK_TEMPLATE, DEFAULT_NAME, JOURNAL_NAME, JOURNAL_TEMPLATE, TEMPLATES_DIR } from "./templates";

/**
 * Folder of the data volume holding the notes, in subfolders of any depth, with their
 * attachments anywhere inside it (Requirements: Storage). The journal is one of its subfolders
 * (set by `journal.folder` in config.yaml, off without it: settings.ts), created with the first entry.
 */
export const NOTES_DIR = "notes";

/**
 * Creates the data folder layout if it does not exist yet. Never touches existing files.
 *
 * Without a templates folder (a first start), it is created with a `Default.md` equal to the
 * built-in blank template and a `Journal.md` equal to the built-in journal template, so new notes
 * and journal entries look the same but the files to change them are there to find
 * (templates.ts). Only then: a template deleted on purpose never comes back.
 *
 * Without a notes folder (a first start too), it is created with the home note, `Home.md`
 * (shared/home.ts). Only then as well: after that, `/` offers to create a missing one.
 *
 * Without `config.yaml`, at any start, it is written with every option commented out
 * (settings.ts): it changes nothing, so writing it again after a deletion is harmless, and it
 * shows what can be set.
 */
export async function ensureDataDirs(dataDir: string): Promise<void> {
  const notes = join(dataDir, NOTES_DIR);
  if (!(await stat(notes).catch(() => null))) {
    await mkdir(notes, { recursive: true });
    await writeFile(join(notes, HOME_PATH + ".md"), HOME_CONTENT, { flag: "wx" });
  }
  const templates = join(dataDir, TEMPLATES_DIR);
  if (!(await stat(templates).catch(() => null))) {
    await mkdir(templates);
    await writeFile(join(templates, DEFAULT_NAME + ".md"), BLANK_TEMPLATE, { flag: "wx" });
    await writeFile(join(templates, JOURNAL_NAME + ".md"), JOURNAL_TEMPLATE, { flag: "wx" });
  }
  // "wx": never overwrites, even one created meanwhile by hand.
  await writeFile(join(dataDir, CONFIG_FILE), DEFAULT_CONFIG, { flag: "wx" }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
}

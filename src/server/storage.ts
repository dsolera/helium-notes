import { constants } from "node:fs";
import { access, mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOME_GUIDE, HOME_PATH } from "../shared/home";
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
 * Without a notes folder, it is created. On a first start (no notes folder, or no templates
 * folder: Docker may have made the notes folder, as root, for a volume mounted in it), the home
 * note, `Home.md`, is written if missing, with its guide (HOME_GUIDE in shared/home.ts). Only
 * then: after that, `/` offers to create a missing one, with the widgets alone. A notes folder the server cannot write to is refused (EACCES).
 *
 * Without `config.yaml`, at any start, it is written with every option commented out
 * (settings.ts): it changes nothing, so writing it again after a deletion is harmless, and it
 * shows what can be set.
 */
export async function ensureDataDirs(dataDir: string): Promise<void> {
  const notes = join(dataDir, NOTES_DIR);
  const templates = join(dataDir, TEMPLATES_DIR);
  const notesNew = !(await stat(notes).catch(() => null));
  // A first start, also when Docker made the notes folder already, as root, for a volume mounted
  // in it (`notes/Shared`): it never makes the templates folder.
  const firstStart = notesNew || !(await stat(templates).catch(() => null));
  if (notesNew) await mkdir(notes, { recursive: true });
  // Refused at once, with the startup message saying how to fix it, rather than at the first save.
  await access(notes, constants.W_OK);
  if (firstStart) {
    await writeFile(join(notes, HOME_PATH + ".md"), HOME_GUIDE, { flag: "wx" }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
    });
  }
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

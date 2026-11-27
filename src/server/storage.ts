import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BLANK_TEMPLATE, DEFAULT_NAME, TEMPLATES_DIR } from "./templates";

/**
 * Folder of the data volume holding the notes, in subfolders of any depth, with their
 * attachments anywhere inside it (Requirements: Storage). The journal is its `journal` subfolder,
 * created when the first journal note is.
 */
export const NOTES_DIR = "notes";

/**
 * Creates the data folder layout if it does not exist yet. Never touches existing files.
 *
 * Without a templates folder (a first start), it is created with a `Default.md` equal to the
 * built-in blank template, so new notes look the same but the file to change them is there to
 * find (templates.ts). Only then: a `Default.md` deleted on purpose never comes back.
 */
export async function ensureDataDirs(dataDir: string): Promise<void> {
  await mkdir(join(dataDir, NOTES_DIR), { recursive: true });
  const templates = join(dataDir, TEMPLATES_DIR);
  if (!(await stat(templates).catch(() => null))) {
    await mkdir(templates);
    await writeFile(join(templates, DEFAULT_NAME + ".md"), BLANK_TEMPLATE, { flag: "wx" });
  }
}

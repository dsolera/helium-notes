import { mkdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * Folder of the data volume holding the notes, in subfolders of any depth, with their
 * attachments anywhere inside it (Requirements: Storage). The journal is its `journal` subfolder,
 * created when the first journal note is.
 */
export const NOTES_DIR = "notes";

/** Creates the data folder layout if it does not exist yet. Never touches existing files. */
export async function ensureDataDirs(dataDir: string): Promise<void> {
  await mkdir(join(dataDir, NOTES_DIR), { recursive: true });
}

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

/** Subfolders of the data folder. Notes and attachments are plain files. */
export const DATA_SUBDIRS = ["pages", "journal", "attachments"] as const;

/** Creates the data folder layout if it does not exist yet. Never touches existing files. */
export async function ensureDataDirs(dataDir: string): Promise<void> {
  for (const sub of DATA_SUBDIRS) {
    await mkdir(join(dataDir, sub), { recursive: true });
  }
}

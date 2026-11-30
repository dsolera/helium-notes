/**
 * Settings from the optional `/data/config.yaml` (Technical requirements: 4). Read again at every
 * use, so a change applies without a restart; the file is tiny. Anything missing or invalid falls
 * back to the default, with a warning in the log, so a typo never stops Markling.
 *
 * ```yaml
 * journal:
 *   folder: Journal   # inside the notes folder; may be nested (Diary/Daily)
 * ```
 *
 * The journal is off unless `journal.folder` names a valid folder.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const CONFIG_FILE = "config.yaml";

/**
 * What `config.yaml` starts as, written at startup when it is missing (storage.ts): every option
 * commented out, so it behaves as no file at all and only shows what can be set.
 */
export const DEFAULT_CONFIG = `# Markling configuration. Read again at every use: changes apply without a restart.
# Lines starting with # are comments. The port, user and group, time zone and
# trusted proxies are environment variables of the container, not set here.

# Journal: off until its folder, inside the notes folder, is named here.
# Remove the # from the two lines below to turn it on. A nested folder works
# too (Diary/Daily).
#journal:
#  folder: Journal
`;

export interface Settings {
  /**
   * The journal folder, inside the notes folder, with `/` and no leading or trailing one; null
   * when the journal is off (no valid `journal.folder`).
   */
  journalFolder: string | null;
}

/** A folder inside the notes folder, or null: no hidden, empty, `.` or `..` segments. */
function validFolder(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const folder = value.trim().replace(/^\/+|\/+$/g, "");
  if (!folder || folder.length > 1000 || /[\\\0]/.test(folder)) return null;
  return folder.split("/").some((s) => s === "" || s.startsWith(".") || s.trim() !== s) ? null : folder;
}

/** The last warning logged, so an invalid file is reported once, not at every request. */
let warned = "";

function warn(message: string, log: (message: string) => void): void {
  if (message === warned) return;
  warned = message;
  log(message);
}

export async function readSettings(dataDir: string, log: (message: string) => void = console.warn): Promise<Settings> {
  const settings: Settings = { journalFolder: null };
  const text = await readFile(join(dataDir, CONFIG_FILE), "utf8").catch(() => null);
  if (text === null) return settings;
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(text);
  } catch (err) {
    warn(`${CONFIG_FILE} is not valid YAML, using the defaults: ${err instanceof Error ? err.message : err}`, log);
    return settings;
  }
  const journal = (parsed as { journal?: { folder?: unknown } } | null)?.journal;
  if (journal?.folder !== undefined) {
    const folder = validFolder(journal.folder);
    if (folder) settings.journalFolder = folder;
    else warn(`${CONFIG_FILE}: journal.folder must be a folder inside the notes folder; the journal is off`, log);
  }
  return settings;
}

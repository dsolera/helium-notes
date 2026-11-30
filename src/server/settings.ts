/**
 * Settings from the optional `/data/config.yaml` (Technical requirements: 4). Read again at every
 * use, so a change applies without a restart; the file is tiny. Anything missing or invalid falls
 * back to the default, with a warning in the log, so a typo never stops Markling.
 *
 * ```yaml
 * journal:
 *   folder: Journal   # inside the notes folder; may be nested (Diary/Daily)
 * ignore:             # file and folder names skipped in the notes folder; * and ? match any text
 *   - "@eaDir"
 *   - "#recycle"
 * ```
 *
 * The journal is off unless `journal.folder` names a valid folder. Without `ignore`, the default
 * list applies (DEFAULT_IGNORE); `ignore: []` turns it off.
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

# Files and folders skipped in the notes folder: not listed, indexed or opened.
# Each entry is a name (not a path) matched at any depth; * and ? match any text.
# Names starting with a dot (.git) are always skipped. Without this option, the
# two names below apply (Synology's thumbnail folders and recycle bin). Setting
# it replaces the list, so keep them if you need them; "ignore: []" skips
# nothing more. Quote names starting with # or @, as below.
#ignore:
#  - "@eaDir"
#  - "#recycle"
#  - "*.tmp"
`;

/**
 * What `ignore` is without the option: Synology's thumbnail folders (one in every folder it
 * indexes) and its recycle bin (at the top of a shared folder, when it is on).
 */
export const DEFAULT_IGNORE: readonly string[] = ["@eaDir", "#recycle"];

export interface Settings {
  /**
   * The journal folder, inside the notes folder, with `/` and no leading or trailing one; null
   * when the journal is off (no valid `journal.folder`).
   */
  journalFolder: string | null;
  /** Patterns of file and folder names skipped in the notes folder (`ignore`). */
  ignore: string[];
}

/** A test of one file or folder name: whether it is skipped. */
export type IgnoreTest = (name: string) => boolean;

/**
 * The test for a list of `ignore` patterns. Names starting with a dot are always skipped
 * (Requirements: Storage 1), with or without patterns.
 */
export function ignoreTest(patterns: readonly string[]): IgnoreTest {
  const globs = patterns.map((p) => new Bun.Glob(p));
  return (name) => name.startsWith(".") || globs.some((g) => g.match(name));
}

/** The skip test from the current settings. */
export async function readIgnoreTest(dataDir: string): Promise<IgnoreTest> {
  return ignoreTest((await readSettings(dataDir)).ignore);
}

/** A list of name patterns, or null: strings, each one name (no `/`, `\\` or NUL), not empty. */
function validPatterns(value: unknown): string[] | null {
  if (value === null) return [];
  if (!Array.isArray(value)) return null;
  const patterns = value.map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : ""));
  return patterns.every((p) => p && p.length <= 255 && !/[/\\\0]/.test(p)) ? patterns : null;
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
  const settings: Settings = { journalFolder: null, ignore: [...DEFAULT_IGNORE] };
  const text = await readFile(join(dataDir, CONFIG_FILE), "utf8").catch(() => null);
  if (text === null) return settings;
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(text);
  } catch (err) {
    warn(`${CONFIG_FILE} is not valid YAML, using the defaults: ${err instanceof Error ? err.message : err}`, log);
    return settings;
  }
  const config = parsed as { journal?: { folder?: unknown }; ignore?: unknown } | null;
  const journal = config?.journal;
  if (journal?.folder !== undefined) {
    const folder = validFolder(journal.folder);
    if (folder) settings.journalFolder = folder;
    else warn(`${CONFIG_FILE}: journal.folder must be a folder inside the notes folder; the journal is off`, log);
  }
  if (config && typeof config === "object" && "ignore" in config) {
    const patterns = validPatterns(config.ignore);
    if (patterns) settings.ignore = patterns;
    else warn(`${CONFIG_FILE}: ignore must be a list of file or folder names; using the default (${DEFAULT_IGNORE.join(", ")})`, log);
  }
  return settings;
}

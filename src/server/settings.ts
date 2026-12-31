/**
 * Settings from the optional `/data/config.yaml` (Technical requirements: 4). Read again at every
 * use, so a change applies without a restart; the file is tiny. Anything missing or invalid falls
 * back to the default, with a warning in the log, so a typo never stops Helium Notes.
 *
 * ```yaml
 * journal:
 *   folder: Journal   # inside the notes folder; may be nested (Diary/Daily)
 * ignore:             # file and folder names skipped in the notes folder; * and ? match any text
 *   - "@eaDir"
 *   - "#recycle"
 * maps: "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}"
 * notifications:
 *   time: "07:30"     # the daily notification of tasks due, in TZ; off stops it
 *   remind: 10        # minutes before a task's due time that it is reminded of; off stops them
 * mermaid:
 *   enabled: true     # ```mermaid blocks drawn as diagrams; code without it
 * math:
 *   enabled: true     # $…$, $$ … $$ and ```math typeset, ```calc evaluated; as written without it
 * mcp:
 *   enabled: true     # agent access (/api/mcp); off without it
 * rest:
 *   enabled: true     # the REST API (/api/v1); off without it
 * sharing:
 *   enabled: true     # shared folders sync with other instances (/api/share/v1); off without it
 * instance:
 *   name: Davide's notes  # this Helium Notes as the other side of a shared folder names it
 * history:
 *   interval: 10      # minutes: saves from one source within it make one version
 *   max-age: 365      # days: earlier versions are deleted after it
 * bin:
 *   keep-days: 30     # days deleted notes and files stay in the bin
 * storage:
 *   limit: 20 GB      # no files attached past this data folder size; notes still saved. Never from the Settings page
 * demo:
 *   enabled: true     # a public demo (demo.ts); only on a data folder it filled. Never from the Settings page
 * ```
 *
 * The journal is off unless `journal.folder` names a valid folder. Without `ignore`, the default
 * list applies (DEFAULT_IGNORE); `ignore: []` turns it off. Without `maps`, locations open in
 * Google Maps (DEFAULT_MAPS_URL). Without `notifications.time`, the daily notification is sent at
 * DEFAULT_NOTIFY_TIME (to the devices that turned it on, push.ts).
 */
import { DEFAULT_TILES_CREDIT, DEFAULT_TILES_URL, type MapSource } from "../shared/location";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type ExternalImages, CONFIG_OPTIONS, DEFAULT_IGNORE, DEFAULT_NOTIFY_TIME, optionsFromYaml, type ConfigKey, type ConfigValues, type FontName, type Palette } from "../shared/config-options";
import { setFormats, type DateFormat, type NumberFormat } from "../shared/format";
import { setLanguage } from "../shared/i18n";
import { loadTranslation } from "../shared/i18n/languages";
import { matchFolders } from "./folders";

export { DEFAULT_IGNORE, DEFAULT_NOTIFY_TIME };

export const CONFIG_FILE = "config.yaml";

/**
 * What `config.yaml` starts as, written at startup when it is missing (storage.ts): every option
 * commented out, so it behaves as no file at all and only shows what can be set. Each option's
 * part comes from its description (shared/config-options.ts), which the Settings page also uses
 * when it adds an option to a file that lacks it.
 */
export const DEFAULT_CONFIG = `# Helium Notes configuration. Read again at every use: changes apply without a restart.
# Lines starting with # are comments. The port, user and group, time zone and
# trusted proxies are environment variables of the container, not set here.
# The Settings page, in the menu, changes this file too, keeping its comments.

${CONFIG_OPTIONS.filter((o) => o.doc).map((o) => o.doc).join("\n")}`;

export interface Settings {
  /** The app's colours on every device (`appearance.palette`). */
  palette: Palette;
  /** The app's one font on every device (`appearance.font`). */
  font: FontName;
  /** The interface's language tag (`appearance.language`). */
  language: string;
  /** How dates and numbers are shown on every device (`appearance.dates`, `appearance.numbers`). */
  dates: DateFormat;
  numbers: NumberFormat;
  /**
   * The journal folder, inside the notes folder, with `/` and no leading or trailing one; null
   * when the journal is off (no valid `journal.folder`).
   */
  journalFolder: string | null;
  /** Patterns of file and folder names skipped in the notes folder (`ignore`). */
  ignore: string[];
  /** Where a location opens (`maps`): an http(s) address with `{lat}` and `{lon}` in it. */
  mapsUrl: string;
  /** Where a Map widget's images come from, and their credit (`map-widget`); null while maps are off. */
  mapWidget: MapSource | null;
  /** When images of other sites are loaded (`external-images`); always by a tap in a demo. */
  externalImages: ExternalImages;
  /** When the daily notification of tasks due is sent (`notifications.time`), HH:MM in TZ; null when off. */
  notifyTime: string | null;
  /** Minutes before a task's due time that its reminder is sent (`notifications.remind`); null when off. */
  remindMinutes: number | null;
  /** Whether ```mermaid blocks are drawn as diagrams, and agents' checked (`mermaid.enabled`). */
  mermaidEnabled: boolean;
  /** Whether math is typeset and calculations evaluated, and agents' checked (`math.enabled`). */
  mathEnabled: boolean;
  /** Whether the MCP server answers (`mcp.enabled`). */
  mcpEnabled: boolean;
  /** Whether the REST API answers (`rest.enabled`). */
  restEnabled: boolean;
  /** Whether shared folders sync and the other sides can reach this one (`sharing.enabled`). */
  sharingEnabled: boolean;
  /** This instance's name for the other side of a shared folder (`instance.name`); empty: its address. */
  instanceName: string;
  /** Saves from one source within this long make one version (`history.interval`), in ms. */
  historyIntervalMs: number;
  /** Earlier versions older than this are deleted (`history.max-age`), in ms. */
  historyMaxAgeMs: number;
  /** Bin entries older than this are deleted (`bin.keep-days`), in ms. */
  binKeepMs: number;
  /** The data folder's size past which files are no longer attached (`storage.limit`), in bytes; null when off. */
  storageLimit: number | null;
  /**
   * Whether this is a public demo (Requirements: 56): `demo.enabled`, on a data folder the demo
   * took at startup (demo.ts, markDemoFolder). It turns agent access, the REST API, shared folders
   * and notifications off whatever the file says, and sets a storage limit when there is none.
   */
  demo: boolean;
}

/** The storage limit of a demo whose config.yaml sets none (Requirements: 56): visitors cannot host files in it. */
export const DEMO_STORAGE_LIMIT = 50 * 1024 ** 2;

/** The data folders taken by a demo at startup (demo.ts), as absolute paths. */
const demoFolders = new Set<string>();

/** Marks `dataDir` as a demo's (true) or not, as demo.ts decided at startup. */
export function markDemoFolder(dataDir: string, demo: boolean): void {
  if (demo) demoFolders.add(resolve(dataDir));
  else demoFolders.delete(resolve(dataDir));
}

/** Whether `dataDir` is a demo now (Settings.demo): reads config.yaml only for a folder a demo took. */
export async function isDemo(dataDir: string): Promise<boolean> {
  return demoFolders.has(resolve(dataDir)) && (await readSettings(dataDir)).demo;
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

/** The last warning logged, so an invalid file is reported once, not at every request. */
let warned = "";

function warn(message: string, log: (message: string) => void): void {
  if (message === warned) return;
  warned = message;
  log(message);
}

/** config.yaml as it is, or null when there is none. */
export function readConfigText(dataDir: string): Promise<string | null> {
  return readFile(join(dataDir, CONFIG_FILE), "utf8").catch(() => null);
}

/** Each option of a config.yaml text: set (valid), invalid (with why), or not there; `error` when it is not YAML. */
export interface ConfigReading {
  error: string | null;
  options: { [K in ConfigKey]: { set: boolean; value: ConfigValues[K]; invalid: string | null } };
}

/** Reads the options from config.yaml's text (null: no file); what is missing or invalid is the default. */
export function parseConfig(text: string | null): ConfigReading {
  let parsed: unknown = null;
  let error: string | null = null;
  if (text !== null) {
    try {
      parsed = Bun.YAML.parse(text);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  const found = optionsFromYaml(parsed);
  const options = {} as ConfigReading["options"];
  for (const option of CONFIG_OPTIONS) {
    const { present, value } = found[option.key];
    (options as Record<string, unknown>)[option.key] = {
      set: present && value !== null,
      value: present && value !== null ? value : structuredClone(option.default),
      invalid: present && value === null ? option.invalid : null,
    };
  }
  return { error, options };
}

/** The language the server's texts are in now (notifications, messages the app shows); null before the first read. */
let languageInUse: string | null = null;

/**
 * Puts the server's texts in `tag`'s language, and its local forms of dates and numbers, when it
 * changed (Requirements: 54). The server's log stays English: it never goes through the catalog.
 */
async function useLanguage(tag: string): Promise<void> {
  if (tag === languageInUse) return;
  setLanguage(tag, await loadTranslation(tag));
  setFormats({ locale: tag });
  languageInUse = tag;
}

export async function readSettings(dataDir: string, log: (message: string) => void = console.warn): Promise<Settings> {
  const { error, options } = parseConfig(await readConfigText(dataDir));
  if (error) warn(`${CONFIG_FILE} is not valid YAML, using the defaults: ${error}`, log);
  for (const option of CONFIG_OPTIONS) {
    const invalid = options[option.key].invalid;
    if (invalid) warn(`${CONFIG_FILE}: ${invalid}`, log);
  }
  await useLanguage(options["appearance.language"].value);
  let journalFolder = options["journal.folder"].value;
  // Spelt as the folder already there in another case (`Journal` for `journal`), where entries are saved.
  if (journalFolder) journalFolder = (await matchFolders(join(dataDir, "notes"), `${journalFolder}/x`)).slice(0, -2);
  const time = options["notifications.time"].value;
  const demo = options["demo.enabled"].value && demoFolders.has(resolve(dataDir));
  const storageLimit = options["storage.limit"].value === "off" ? null : options["storage.limit"].value;
  return {
    palette: options["appearance.palette"].value,
    font: options["appearance.font"].value,
    language: options["appearance.language"].value,
    dates: options["appearance.dates"].value,
    numbers: options["appearance.numbers"].value,
    journalFolder,
    ignore: options.ignore.value,
    mapsUrl: options.maps.value,
    mapWidget: options["map-widget.enabled"].value
      ? {
          tiles: options["map-widget.tiles"].value,
          // The default images always carry their own credit.
          attribution: options["map-widget.tiles"].value === DEFAULT_TILES_URL ? DEFAULT_TILES_CREDIT : options["map-widget.attribution"].value,
        }
      : null,
    // Anyone can write in a demo: no image there makes the other visitors' browsers ask a site of its author's choice.
    externalImages: demo ? "tap" : options["external-images"].value,
    // A demo's visitors get no notifications (Requirements: 56).
    notifyTime: time === "off" || demo ? null : time,
    remindMinutes: options["notifications.remind"].value === "off" || demo ? null : options["notifications.remind"].value,
    mermaidEnabled: options["mermaid.enabled"].value,
    mathEnabled: options["math.enabled"].value,
    mcpEnabled: options["mcp.enabled"].value && !demo,
    restEnabled: options["rest.enabled"].value && !demo,
    sharingEnabled: options["sharing.enabled"].value && !demo,
    instanceName: options["instance.name"].value,
    historyIntervalMs: options["history.interval"].value * 60_000,
    historyMaxAgeMs: options["history.max-age"].value * 86_400_000,
    binKeepMs: options["bin.keep-days"].value * 86_400_000,
    storageLimit: storageLimit ?? (demo ? DEMO_STORAGE_LIMIT : null),
    demo,
  };
}

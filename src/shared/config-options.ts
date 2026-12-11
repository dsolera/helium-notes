/**
 * The options of `config.yaml`, each described once (Technical requirements: 4): where it sits in
 * the file, its default, how a value is checked, what the log says about an invalid one, and the
 * explanation written above it in the file. The server reads the file with them (settings.ts),
 * writes the first `config.yaml` from them, and edits the file for the Settings page
 * (config-file.ts); the page draws its form from them (client/settings-view.ts).
 *
 * Environment variables (port, user and group, time zone, trusted proxies) are not options here:
 * they are the container's, and never edited by Markling.
 */
import { DEFAULT_MAPS_URL } from "./location";

/** Each option's value, as Markling uses it. */
export interface ConfigValues {
  /** The journal folder inside the notes folder; null when the journal is off. */
  "journal.folder": string | null;
  /** Names skipped in the notes folder; `*` and `?` match any text. */
  ignore: string[];
  /** Where a location opens: an http(s) address with `{lat}` and `{lon}`. */
  maps: string;
  /** When the daily notification of tasks due is sent, HH:MM in TZ, or `off`. */
  "notifications.time": string;
  /** Whether ```mermaid blocks are drawn as diagrams in view mode, and agents' diagrams checked (Requirements: 46). */
  "mermaid.enabled": boolean;
  /** Whether the MCP server (`/api/mcp`) answers, for AI agents with a token (Requirements: 42). */
  "mcp.enabled": boolean;
  /** Whether the REST API (`/api/v1`) answers, for scripts with a token (Requirements: 43). */
  "rest.enabled": boolean;
}

export type ConfigKey = keyof ConfigValues;

export interface ConfigOption<K extends ConfigKey = ConfigKey> {
  key: K;
  /** Where it sits in the YAML: a top-level key, or one under it. */
  path: readonly [string] | readonly [string, string];
  /** Whether `key: null` (or an empty `key:`) is the same as no option; otherwise it is checked like a value. */
  nullIsUnset: boolean;
  default: ConfigValues[K];
  /** The value written in the file, checked and tidied; null when it is not valid. */
  parse: (raw: unknown) => ConfigValues[K] | null;
  /** What the log and the Settings page say about an invalid value, after `config.yaml: `. */
  invalid: string;
  /** Its name on the Settings page. */
  label: string;
  /** What the Settings page asks for when a value is refused: the user's words, no option names. */
  hint: string;
  /** The explanation, then the examples, commented out, as written above it in config.yaml. */
  doc: string;
}

/** What `ignore` is without the option: Synology's thumbnail folders and its recycle bin. */
export const DEFAULT_IGNORE: readonly string[] = ["@eaDir", "#recycle"];

/** When the daily notification of tasks due is sent without `notifications.time` (HH:MM, in TZ). */
export const DEFAULT_NOTIFY_TIME = "08:00";

/** The maps offered by the Settings page, and given as examples in config.yaml; Google Maps is the default. */
export const MAP_CHOICES: readonly { name: string; url: string }[] = [
  { name: "Google Maps", url: DEFAULT_MAPS_URL },
  { name: "OpenStreetMap", url: "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}" },
  { name: "Apple Maps", url: "https://maps.apple.com/?ll={lat},{lon}&q={lat},{lon}" },
];

/** A folder inside the notes folder, or null: no hidden, empty, `.` or `..` segments. */
export function validFolder(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const folder = value.trim().replace(/^\/+|\/+$/g, "");
  if (!folder || folder.length > 1000 || /[\\\0]/.test(folder)) return null;
  return folder.split("/").some((s) => s === "" || s.startsWith(".") || s.trim() !== s) ? null : folder;
}

/** A list of name patterns, or null: strings, each one name (no `/`, `\\` or NUL), not empty. */
export function validPatterns(value: unknown): string[] | null {
  if (value === null) return [];
  if (!Array.isArray(value)) return null;
  const patterns = value.map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : ""));
  return patterns.every((p) => p && p.length <= 255 && !/[/\\\0]/.test(p)) ? patterns : null;
}

/** A map's address with `{lat}` and `{lon}`, or null: http or https only (no `javascript:`). */
export function validMapsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.length > 2000 || !url.includes("{lat}") || !url.includes("{lon}")) return null;
  try {
    return ["https:", "http:"].includes(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

/**
 * A time of day as HH:MM (`7:30` becomes `07:30`), false for `off` (YAML may read it as false),
 * or null when invalid. YAML 1.1 reads an unquoted 07:30 as a number of minutes (450): taken too.
 */
export function validTime(value: unknown): string | false | null {
  if (value === false || (typeof value === "string" && value.trim().toLowerCase() === "off")) return false;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 24 * 60) {
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  }
  const m = typeof value === "string" ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1]!.padStart(2, "0")}:${m[2]}`;
}

/** A switch: `true` or `false` (YAML's `yes`/`no`, `on`/`off` read as those too), or null when invalid. */
export function validSwitch(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return ["true", "yes", "on"].includes(v) ? true : ["false", "no", "off"].includes(v) ? false : null;
}

const journalFolder: ConfigOption<"journal.folder"> = {
  key: "journal.folder",
  path: ["journal", "folder"],
  nullIsUnset: false,
  default: null,
  parse: validFolder,
  invalid: "journal.folder must be a folder inside the notes folder; the journal is off",
  label: "Journal",
  hint: "Give a folder inside the notes folder, such as Journal or Diary/Daily",
  doc: `# Journal: off until its folder, inside the notes folder, is named here.
# Remove the # from the two lines below to turn it on. A nested folder works
# too (Diary/Daily). New entries start from templates/Journal.md.
#journal:
#  folder: Journal
`,
};

const ignore: ConfigOption<"ignore"> = {
  key: "ignore",
  path: ["ignore"],
  nullIsUnset: false,
  default: [...DEFAULT_IGNORE],
  parse: validPatterns,
  invalid: `ignore must be a list of file or folder names; using the default (${DEFAULT_IGNORE.join(", ")})`,
  label: "Skipped files and folders",
  hint: "Give names only, one per line, without / or \\",
  doc: `# Files and folders skipped in the notes folder: not listed, indexed or opened.
# Each entry is a name (not a path) matched at any depth; * and ? match any text.
# Names starting with a dot (.git) are always skipped. Without this option, the
# two names below apply (Synology's thumbnail folders and recycle bin). Setting
# it replaces the list, so keep them if you need them; "ignore: []" skips
# nothing more. Quote names starting with # or @, as below.
#ignore:
#  - "@eaDir"
#  - "#recycle"
#  - "*.tmp"
`,
};

const maps: ConfigOption<"maps"> = {
  key: "maps",
  path: ["maps"],
  nullIsUnset: true,
  default: DEFAULT_MAPS_URL,
  parse: validMapsUrl,
  invalid: "maps must be an http or https address with {lat} and {lon} in it; using Google Maps",
  label: "Maps",
  hint: "Give an http or https address with {lat} and {lon} in it",
  doc: `# The map a [location: …] opens in, in view mode: an address where {lat} and
# {lon} stand for the place's latitude and longitude. Without this option,
# Google Maps (the first line). Remove the # from one of these lines to use it.
${MAP_CHOICES.map((m) => `#maps: "${m.url}"\n`).join("")}`,
};

const notificationsTime: ConfigOption<"notifications.time"> = {
  key: "notifications.time",
  path: ["notifications", "time"],
  nullIsUnset: true,
  default: DEFAULT_NOTIFY_TIME,
  parse: (raw) => {
    const time = validTime(raw);
    return time === false ? "off" : time;
  },
  invalid: `notifications.time must be a time such as "07:30", or off; using ${DEFAULT_NOTIFY_TIME}`,
  label: "Notifications of tasks due",
  hint: "Give a time of day, or turn it off",
  doc: `# Notifications of tasks due: once a day, at this time in the time zone (TZ),
# to the devices that turned them on in Account. Sent only while open tasks are
# overdue or due today. Without this option, at 08:00; "off" stops the daily
# one (Send now, in Account, still works).
#notifications:
#  time: "07:30"
`,
};

const mermaidEnabled: ConfigOption<"mermaid.enabled"> = {
  key: "mermaid.enabled",
  path: ["mermaid", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "mermaid.enabled must be true or false; diagrams stay off",
  label: "Diagrams",
  hint: "Turn it on or off",
  doc: `# Diagrams: a fenced code block starting with \`\`\`mermaid is drawn as a Mermaid
# diagram (flowcharts, sequence diagrams, timelines, mind maps…) when reading
# a note, and the diagrams AI agents write through MCP are checked for
# mistakes. Off unless turned on here or on the Settings page: the blocks are
# then shown as code. The notes are the same either way.
#mermaid:
#  enabled: true
`,
};

const mcpEnabled: ConfigOption<"mcp.enabled"> = {
  key: "mcp.enabled",
  path: ["mcp", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "mcp.enabled must be true or false; agent access stays off",
  label: "MCP server",
  hint: "Turn it on or off",
  doc: `# Agent access: an MCP server at /api/mcp, for AI agents (Claude Code, the
# Claude API) using a token made in Account, or signing in with OAuth. Off
# unless turned on here or on the Settings page. While off, /api/mcp does not
# exist and no token works there.
#mcp:
#  enabled: true
`,
};

const restEnabled: ConfigOption<"rest.enabled"> = {
  key: "rest.enabled",
  path: ["rest", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "rest.enabled must be true or false; the REST API stays off",
  label: "REST API",
  hint: "Turn it on or off",
  doc: `# REST API at /api/v1, for scripts and shortcuts using a token made in
# Account. Off unless turned on here or on the Settings page. While off,
# /api/v1 does not exist.
#rest:
#  enabled: true
`,
};

/** Every option, in the order of the file and of the Settings page. */
export const CONFIG_OPTIONS: readonly ConfigOption[] = [journalFolder, ignore, maps, notificationsTime, mcpEnabled, restEnabled, mermaidEnabled] as ConfigOption[];


export function configOption<K extends ConfigKey>(key: K): ConfigOption<K> {
  return CONFIG_OPTIONS.find((o) => o.key === key) as unknown as ConfigOption<K>;
}

/** One option as `GET /api/config` reports it. */
export interface ConfigOptionState<K extends ConfigKey = ConfigKey> {
  /** Whether config.yaml sets it (with a valid value). */
  set: boolean;
  /** The value in use: the file's, or the default. */
  value: ConfigValues[K];
  /** Why the value in the file is not used, when it is invalid. */
  invalid: string | null;
}

/** `GET /api/config`, and the answer to `PATCH /api/config`. */
export interface ConfigState {
  /** Changes with config.yaml's content: a `PATCH` sends it back, and is refused if the file changed since. */
  etag: string;
  /** Why config.yaml cannot be read (not valid YAML): the options are then the defaults, and cannot be saved. */
  error: string | null;
  options: { [K in ConfigKey]: ConfigOptionState<K> };
}

/** `PATCH /api/config`: options to write (`set`) and options to take out, back to the default (`reset`). */
export interface ConfigChange {
  etag: string;
  set?: Partial<ConfigValues>;
  reset?: ConfigKey[];
}

/**
 * Each option as written in parsed YAML: whether it is there, and if so its checked value (null
 * when invalid). Anything that is not a mapping at the top sets nothing.
 */
export function optionsFromYaml(parsed: unknown): { [K in ConfigKey]: { present: boolean; value: ConfigValues[K] | null } } {
  const out = {} as { [K in ConfigKey]: { present: boolean; value: ConfigValues[K] | null } };
  for (const option of CONFIG_OPTIONS) {
    let node: unknown = parsed;
    let present = true;
    for (const segment of option.path) {
      if (!node || typeof node !== "object" || Array.isArray(node) || !(segment in node)) {
        present = false;
        break;
      }
      node = (node as Record<string, unknown>)[segment];
    }
    if (present && node === undefined) present = false;
    if (present && node === null && option.nullIsUnset) present = false;
    (out as Record<string, unknown>)[option.key] = { present, value: present ? option.parse(node) : null };
  }
  return out;
}

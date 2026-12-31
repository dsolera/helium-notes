/**
 * The options of `config.yaml`, each described once (Technical requirements: 4): where it sits in
 * the file, its default, how a value is checked, what the log says about an invalid one, and the
 * explanation written above it in the file. The server reads the file with them (settings.ts),
 * writes the first `config.yaml` from them, and edits the file for the Settings page
 * (config-file.ts); the page draws its form from them (client/settings-view.ts).
 *
 * Environment variables (port, user and group, time zone, trusted proxies) are not options here:
 * they are the container's, and never edited by Helium Notes.
 */
import { t } from "./i18n";
import { validDateFormat, validNumberFormat, type DateFormat, type NumberFormat } from "./format";
import { validLanguage } from "./i18n/languages";
import { DEFAULT_MAPS_URL, DEFAULT_TILES_CREDIT, DEFAULT_TILES_URL } from "./location";

/** Each option's value, as Helium Notes uses it. */
export interface ConfigValues {
  /** The colours of the app, on every device (Requirements: 53). */
  "appearance.palette": Palette;
  /** The app's one font, from the bundled Monaspace set, on every device (Requirements: 53). */
  "appearance.font": FontName;
  /** The interface's language, on every device: a language tag such as `it` or `en-GB` (Requirements: 54). */
  "appearance.language": string;
  /** How dates and times are shown, on every device: ISO (2026-12-17) or the language's own (Requirements: 54). */
  "appearance.dates": DateFormat;
  /** How numbers are shown, on every device: plain (1234.5) or the language's own (Requirements: 54). */
  "appearance.numbers": NumberFormat;
  /** The journal folder inside the notes folder; null when the journal is off. */
  "journal.folder": string | null;
  /** Names skipped in the notes folder; `*` and `?` match any text. */
  ignore: string[];
  /** Where a location opens: an http(s) address with `{lat}` and `{lon}`. */
  maps: string;
  /** Whether ```map widgets draw a map, asking a provider for its images; off, they list the places (Requirements: 67). */
  "map-widget.enabled": boolean;
  /** Where the map's images come from: an http(s) address with `{z}`, `{x}` and `{y}`. */
  "map-widget.tiles": string;
  /** The credit shown on a map whose images are not the default ones. */
  "map-widget.attribution": string;
  /** When a note's images from other sites are loaded: as it is opened, or by a tap (Requirements: 69). */
  "external-images": ExternalImages;
  /** When the daily notification of tasks due is sent, HH:MM in TZ, or `off`. */
  "notifications.time": string;
  /** How many minutes before a task's due time its reminder is sent (0: at the time), or `off`. */
  "notifications.remind": number | "off";
  /** Whether ```mermaid blocks are drawn as diagrams in view mode, and agents' diagrams checked (Requirements: 46). */
  "mermaid.enabled": boolean;
  /** Whether math is typeset and calculations evaluated in view mode, and agents' checked (Requirements: 48). */
  "math.enabled": boolean;
  /** Whether the MCP server (`/api/mcp`) answers, for AI agents with a token (Requirements: 42). */
  "mcp.enabled": boolean;
  /** Whether the REST API (`/api/v1`) answers, for scripts with a token (Requirements: 43). */
  "rest.enabled": boolean;
  /** Whether folders can be shared with other Helium Notes instances, and shared ones sync (Requirements: 55). */
  "sharing.enabled": boolean;
  /** This Helium Notes' name, as the instances it shares folders with show it; empty: its address (Requirements: 55). */
  "instance.name": string;
  /** Minutes within which saves from one source replace the latest version of a note instead of adding one (Requirements: 47). */
  "history.interval": number;
  /** Days after which a note's earlier versions are deleted (Requirements: 47). */
  "history.max-age": number;
  /** Days deleted notes and files stay in the bin (Requirements: 47). */
  "bin.keep-days": number;
  /** The data folder's size, in bytes, past which no file is attached, or `off` (Requirements: 39). Set in config.yaml only. */
  "storage.limit": number | "off";
  /** A public demo: visitors logged in without a password, account features off, the sample notes (Requirements: 56). Set in config.yaml only. */
  "demo.enabled": boolean;
}

/** When images of other sites are loaded. */
export const EXTERNAL_IMAGES = ["show", "tap"] as const;
export type ExternalImages = (typeof EXTERNAL_IMAGES)[number];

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
  /** Its name on the Settings page, in the interface's language. */
  label: () => string;
  /** What the Settings page asks for when a value is refused: the user's words, no option names. */
  hint: () => string;
  /**
   * The explanation, then the examples, commented out, as written above it in config.yaml. Empty
   * for an option explained with another under the same key (`history.max-age`): docOf.
   */
  doc: string;
  /**
   * Set only by editing config.yaml: left out of the Settings page, and refused by `PATCH
   * /api/config` (config-file.ts), so nothing signed in can raise it (`storage.limit`).
   */
  fileOnly?: true;
}

/** What `ignore` is without the option: Synology's thumbnail folders and its recycle bin. */
export const DEFAULT_IGNORE: readonly string[] = ["@eaDir", "#recycle"];

/** When the daily notification of tasks due is sent without `notifications.time` (HH:MM, in TZ). */
export const DEFAULT_NOTIFY_TIME = "08:00";

/** Minutes before a task's due time that its reminder is sent, without `notifications.remind`: at the time. */
export const DEFAULT_REMIND_MINUTES = 0;
/** The longest lead for a reminder: a day. */
export const MAX_REMIND_MINUTES = 1440;

/** The maps offered by the Settings page, and given as examples in config.yaml; Google Maps is the default. */
export const MAP_CHOICES: readonly { name: string; url: string }[] = [
  { name: "Google Maps", url: DEFAULT_MAPS_URL },
  { name: "OpenStreetMap", url: "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}" },
  { name: "Apple Maps", url: "https://maps.apple.com/?ll={lat},{lon}&q={lat},{lon}" },
];

/** The built-in palettes, the default first (Requirements: 53; styles.css). */
export const PALETTES = ["slate", "grey", "paper"] as const;
export type Palette = (typeof PALETTES)[number];

/** Each palette's name on the Settings page, the default saying so. */
export const paletteName = (p: Palette) => ({ slate: () => t("config.palette.slate"), grey: () => t("config.palette.grey"), paper: () => t("config.palette.paper") })[p]();

/** A palette's name, any case (`Grey`, `gray`), or null when there is no such palette. */
export function validPalette(value: unknown): Palette | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  const name = v === "gray" ? "grey" : v;
  return (PALETTES as readonly string[]).includes(name) ? (name as Palette) : null;
}

/**
 * The bundled fonts, the default first (Requirements: 53; fonts.ts): two of the Monaspace family,
 * then two from outside it, with their own metrics and OpenType features (styles.css).
 */
export const FONTS = ["argon", "neon", "fantasque", "maple"] as const;
export type FontName = (typeof FONTS)[number];

/** Each font's name on the Settings page, the default saying so (the names are the fonts', never translated). */
export const fontName = (f: FontName) =>
  f === "argon" ? t("config.font.default", { name: "Argon" }) : { neon: "Neon", fantasque: "Fantasque", maple: "Maple" }[f];

/** A font's family name, as its files declare it: `Monaspace Argon`. */
export const fontFamily = (font: FontName) =>
  ({ argon: "Monaspace Argon", neon: "Monaspace Neon", fantasque: "Fantasque Sans Mono", maple: "Maple Mono" })[font];

/** A font's name, any case, short or in full (`neon`, `Monaspace Neon`), or null when it is not bundled. */
export function validFont(value: unknown): FontName | null {
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase().replace(/\s+/g, " ");
  return FONTS.find((f) => name === f || name === fontFamily(f).toLowerCase()) ?? null;
}

/** A folder inside the notes folder, or null: no hidden, empty, `.` or `..` segments. */
export function validFolder(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const folder = value.trim().replace(/^\/+|\/+$/g, "");
  if (!folder || folder.length > 1000 || /[\\\0]/.test(folder)) return null;
  return folder.split("/").some((s) => s === "" || s.startsWith(".") || s.trim() !== s) ? null : folder;
}

/** Whether two folders are the same, ignoring case, or one holds the other: shared folders never nest (Requirements: 55). */
export function foldersOverlap(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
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
 * The address of a map's images with `{z}`, `{x}` and `{y}`, or null: http or https only, and no
 * other placeholders than `{s}` (a server's letter) and `{r}` (`@2x` on a sharp screen), which
 * the map could not fill in (a provider's `{apikey}` left as it was).
 */
export function validTilesUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.length > 2000 || !["{z}", "{x}", "{y}"].every((p) => url.includes(p))) return null;
  const filled = url.replace(/\{[zxysr]\}/g, "1");
  if (/[{}\s"<>]/.test(filled)) return null;
  try {
    return ["https:", "http:"].includes(new URL(filled).protocol) ? url : null;
  } catch {
    return null;
  }
}

/** The longest credit on a map. */
export const MAX_CREDIT_LENGTH = 200;

/** A map's credit: text on one line, may be empty; null when invalid. */
export function validCredit(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length <= MAX_CREDIT_LENGTH && !/[\u0000-\u001f\u007f]/.test(text) ? text : null;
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

const appearancePalette: ConfigOption<"appearance.palette"> = {
  key: "appearance.palette",
  path: ["appearance", "palette"],
  nullIsUnset: true,
  default: "slate",
  parse: validPalette,
  invalid: `appearance.palette must be one of ${PALETTES.join(", ")}; using slate`,
  label: () => t("config.appearancePalette.label"),
  hint: () => t("config.appearancePalette.hint"),
  doc: `# Appearance, the same on every device (light or dark, and the text size, are
# chosen on each device).
# palette: the colours, each with a light and a dark version. slate (the
# default): cool greys and a steel blue; grey: neutral greys; paper: a warm
# off-white page and sepia.
# font: the one font. argon (the default): humanist and warm; neon:
# neo-grotesque; fantasque: narrow and quirky; maple: round and soft.
# language: the language of the interface, as a language tag: en (the
# default) or en-GB, for instance. Dates and numbers in local form follow it.
# Tags, attributes, searches and the rest of the syntax stay in English.
# dates: how dates and times are shown. iso (the default): 2026-12-17 15:04;
# local: the language's own form, such as 17/12/2026 15:04. Dates written in
# notes, such as [due: 2026-12-24], stay as written either way.
# numbers: how numbers and sizes are shown. plain (the default): 1234.5;
# local: the language's own form, such as 1.234,5 or 1,234.5.
#appearance:
#  palette: paper
#  font: neon
#  language: en-GB
#  dates: local
#  numbers: local
`,
};

const appearanceFont: ConfigOption<"appearance.font"> = {
  key: "appearance.font",
  path: ["appearance", "font"],
  nullIsUnset: true,
  default: "argon",
  parse: validFont,
  invalid: `appearance.font must be one of ${FONTS.join(", ")}; using argon`,
  label: () => t("config.appearanceFont.label"),
  hint: () => t("config.appearanceFont.hint"),
  // Explained, with its example, in appearance.palette's part of the file (docOf).
  doc: "",
};

const appearanceLanguage: ConfigOption<"appearance.language"> = {
  key: "appearance.language",
  path: ["appearance", "language"],
  nullIsUnset: true,
  default: "en",
  parse: validLanguage,
  invalid: "appearance.language must be a language tag of a language Helium Notes has, such as en or en-GB; using en",
  label: () => t("config.appearanceLanguage.label"),
  hint: () => t("config.appearanceLanguage.hint"),
  // Explained, with its example, in appearance.palette's part of the file (docOf).
  doc: "",
};

const appearanceDates: ConfigOption<"appearance.dates"> = {
  key: "appearance.dates",
  path: ["appearance", "dates"],
  nullIsUnset: true,
  default: "iso",
  parse: validDateFormat,
  invalid: "appearance.dates must be iso or local; using iso",
  label: () => t("config.appearanceDates.label"),
  hint: () => t("config.appearanceDates.hint"),
  // Explained, with its example, in appearance.palette's part of the file (docOf).
  doc: "",
};

const appearanceNumbers: ConfigOption<"appearance.numbers"> = {
  key: "appearance.numbers",
  path: ["appearance", "numbers"],
  nullIsUnset: true,
  default: "plain",
  parse: validNumberFormat,
  invalid: "appearance.numbers must be plain or local; using plain",
  label: () => t("config.appearanceNumbers.label"),
  hint: () => t("config.appearanceNumbers.hint"),
  // Explained, with its example, in appearance.palette's part of the file (docOf).
  doc: "",
};

const journalFolder: ConfigOption<"journal.folder"> = {
  key: "journal.folder",
  path: ["journal", "folder"],
  nullIsUnset: false,
  default: null,
  parse: validFolder,
  invalid: "journal.folder must be a folder inside the notes folder; the journal is off",
  label: () => t("config.journalFolder.label"),
  hint: () => t("config.journalFolder.hint"),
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
  label: () => t("config.ignore.label"),
  hint: () => t("config.ignore.hint"),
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
  label: () => t("config.maps.label"),
  // The braces are written as they are: the placeholders of the address, not of the message.
  hint: () => t("config.maps.hint", { lat: "{lat}", lon: "{lon}" }),
  doc: `# The map a [location: …] opens in, in view mode: an address where {lat} and
# {lon} stand for the place's latitude and longitude. Without this option,
# Google Maps (the first line). Remove the # from one of these lines to use it.
${MAP_CHOICES.map((m) => `#maps: "${m.url}"\n`).join("")}`,
};

const mapWidgetEnabled: ConfigOption<"map-widget.enabled"> = {
  key: "map-widget.enabled",
  path: ["map-widget", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "map-widget.enabled must be true or false; maps stay off",
  label: () => t("config.mapWidgetEnabled.label"),
  hint: () => t("config.mapWidgetEnabled.hint"),
  doc: `# Map widget: a fenced code block starting with \`\`\`map shows the places of the
# notes a search finds on a map. Off unless turned on here or on the Settings
# page, as the map's images come from another site: whoever looks at a map asks
# it for those of the area shown, and it sees their IP address and this
# server's address. Off, the widget lists the places.
# tiles: where the images come from, an address with {z}, {x} and {y} in it.
# Without it, OpenStreetMap.
# attribution: the credit shown on the map, for images from elsewhere.
#map-widget:
#  enabled: true
#  tiles: "https://tiles.example.com/{z}/{x}/{y}.png"
#  attribution: "© OpenStreetMap contributors, Example Maps"
`,
};

const mapWidgetTiles: ConfigOption<"map-widget.tiles"> = {
  key: "map-widget.tiles",
  path: ["map-widget", "tiles"],
  nullIsUnset: true,
  default: DEFAULT_TILES_URL,
  parse: validTilesUrl,
  invalid: "map-widget.tiles must be an http or https address with {z}, {x} and {y} in it, and no other placeholders than {s} and {r}; using OpenStreetMap",
  label: () => t("config.mapWidgetTiles.label"),
  hint: () => t("config.mapWidgetTiles.hint", { z: "{z}", x: "{x}", y: "{y}" }),
  // Explained, with its example, in map-widget.enabled's part of the file (docOf).
  doc: "",
};

const mapWidgetAttribution: ConfigOption<"map-widget.attribution"> = {
  key: "map-widget.attribution",
  path: ["map-widget", "attribution"],
  nullIsUnset: true,
  default: DEFAULT_TILES_CREDIT,
  parse: validCredit,
  invalid: `map-widget.attribution must be text on one line of at most ${MAX_CREDIT_LENGTH} characters; using OpenStreetMap's`,
  label: () => t("config.mapWidgetAttribution.label"),
  hint: () => t("config.mapWidgetAttribution.hint", { max: MAX_CREDIT_LENGTH }),
  // Explained, with its example, in map-widget.enabled's part of the file (docOf).
  doc: "",
};

const externalImages: ConfigOption<"external-images"> = {
  key: "external-images",
  path: ["external-images"],
  nullIsUnset: true,
  default: "show",
  parse: (raw) => EXTERNAL_IMAGES.find((v) => typeof raw === "string" && raw.trim().toLowerCase() === v) ?? null,
  invalid: "external-images must be show or tap; using show",
  label: () => t("config.externalImages.label"),
  hint: () => t("config.externalImages.hint"),
  doc: `# Images of other sites in notes (![Photo](https://...)). show (the default):
# loaded as soon as the note is opened, so each site sees the IP address of
# whoever opens it, this server's address, and when. tap: a box in their place,
# and a tap on one loads all of the note's. Attachments are always shown.
#external-images: tap
`,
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
  label: () => t("config.notificationsTime.label"),
  hint: () => t("config.notificationsTime.hint"),
  doc: `# Notifications of tasks due, to the devices that turned them on in Settings.
# time: once a day, at this time in the time zone (TZ), while open tasks are
# overdue or due today. Without it, at 08:00; "off" stops the daily one (Send
# now, in Settings, still works).
# remind: a task with a time ([due: 2026-12-15 14:30]) gets a notification of
# its own this many minutes before it (0, the default: at the time); "off"
# stops them.
#notifications:
#  time: "07:30"
#  remind: 10
`,
};

const notificationsRemind: ConfigOption<"notifications.remind"> = {
  key: "notifications.remind",
  path: ["notifications", "remind"],
  nullIsUnset: true,
  default: DEFAULT_REMIND_MINUTES,
  parse: (raw) => {
    if (raw === false || (typeof raw === "string" && raw.trim().toLowerCase() === "off")) return "off";
    return validCount(0, MAX_REMIND_MINUTES)(raw);
  },
  invalid: `notifications.remind must be a number of minutes from 0 to ${MAX_REMIND_MINUTES}, or off; reminding at the task's time`,
  label: () => t("config.notificationsRemind.label"),
  hint: () => t("config.notificationsRemind.hint", { max: MAX_REMIND_MINUTES }),
  // Explained, with its example, in notifications.time's part of the file (docOf).
  doc: "",
};

const mermaidEnabled: ConfigOption<"mermaid.enabled"> = {
  key: "mermaid.enabled",
  path: ["mermaid", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "mermaid.enabled must be true or false; diagrams stay off",
  label: () => t("config.mermaidEnabled.label"),
  hint: () => t("config.mermaidEnabled.hint"),
  doc: `# Diagrams: a fenced code block starting with \`\`\`mermaid is drawn as a Mermaid
# diagram (flowcharts, sequence diagrams, timelines, mind maps…) when reading
# a note, and the diagrams AI agents write through MCP are checked for
# mistakes. Off unless turned on here or on the Settings page: the blocks are
# then shown as code. The notes are the same either way.
#mermaid:
#  enabled: true
`,
};

const mathEnabled: ConfigOption<"math.enabled"> = {
  key: "math.enabled",
  path: ["math", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "math.enabled must be true or false; math stays off",
  label: () => t("config.mathEnabled.label"),
  hint: () => t("config.mathEnabled.hint"),
  doc: `# Math: formulas written in LaTeX between dollars ($E = mc^2$ in a line,
# $$ … $$ on lines of their own, or a \`\`\`math block) are typeset when reading
# a note, and the lines of a \`\`\`calc block are evaluated, each shown with its
# result (price = 12.50, then total = price * 3). \`=total\` in inline code shows
# a value; a note's numeric attributes ([servings: 4]) can be used by name.
# The math AI agents write through MCP is checked for mistakes. Off unless
# turned on here or on the Settings page: it is then shown as written. The
# notes are the same either way.
#math:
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
  label: () => t("config.mcpEnabled.label"),
  hint: () => t("config.mcpEnabled.hint"),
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
  label: () => t("config.restEnabled.label"),
  hint: () => t("config.restEnabled.hint"),
  doc: `# REST API at /api/v1, for scripts and shortcuts using a token made in
# Account. Off unless turned on here or on the Settings page. While off,
# /api/v1 does not exist.
#rest:
#  enabled: true
`,
};

const sharingEnabled: ConfigOption<"sharing.enabled"> = {
  key: "sharing.enabled",
  path: ["sharing", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "sharing.enabled must be true or false; sharing stays off",
  label: () => t("config.sharingEnabled.label"),
  hint: () => t("config.sharingEnabled.hint"),
  doc: `# Shared folders: a folder kept the same in this Helium Notes and another one,
# both sides changing it (Settings, Shared folders). Off unless turned on here
# or on the Settings page; while off, shared folders do not sync and the other
# side cannot reach this one. Each side must be able to reach the other's
# address, or at least the one that accepted the invitation the inviter's.
#sharing:
#  enabled: true
`,
};

/** The longest name of an instance: enough for "Anna's notes on the NAS". */
export const MAX_INSTANCE_NAME_LENGTH = 60;

/** A name for this instance, or null: text on one line, at most MAX_INSTANCE_NAME_LENGTH characters; empty for none. */
export function validInstanceName(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const name = String(value).trim();
  return name.length <= MAX_INSTANCE_NAME_LENGTH && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}

const instanceName: ConfigOption<"instance.name"> = {
  key: "instance.name",
  path: ["instance", "name"],
  nullIsUnset: true,
  default: "",
  parse: validInstanceName,
  invalid: `instance.name must be a name on one line of at most ${MAX_INSTANCE_NAME_LENGTH} characters; using this Helium Notes' address`,
  label: () => t("config.instanceName.label"),
  hint: () => t("config.instanceName.hint", { max: MAX_INSTANCE_NAME_LENGTH }),
  doc: `# This Helium Notes' name, as the other side of a shared folder sees it in its
# list, in history and in the names of conflict copies. Without it, the
# address it is reached at (notes.example.com).
#instance:
#  name: Davide's notes
`,
};

/** A whole number from `min` to `max` (a number, or a string of digits), or null when invalid. */
export function validCount(min: number, max: number): (value: unknown) => number | null {
  return (value) => {
    const n = typeof value === "number" ? value : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
}

/** Saves within this many minutes, from one source, make one version (Requirements: 47). */
export const DEFAULT_HISTORY_INTERVAL = 10;
/** Earlier versions are deleted after this many days (Requirements: 47). */
export const DEFAULT_HISTORY_MAX_AGE = 365;
/** Deleted notes and files stay this many days in the bin (Requirements: 47). */
export const DEFAULT_BIN_KEEP_DAYS = 30;

const historyInterval: ConfigOption<"history.interval"> = {
  key: "history.interval",
  path: ["history", "interval"],
  nullIsUnset: true,
  default: DEFAULT_HISTORY_INTERVAL,
  parse: validCount(1, 1440),
  invalid: `history.interval must be a number of minutes from 1 to 1440; using ${DEFAULT_HISTORY_INTERVAL}`,
  label: () => t("config.historyInterval.label"),
  hint: () => t("config.historyInterval.hint", { min: 1, max: 1440 }),
  doc: `# History: Helium Notes keeps earlier versions of notes in /data/history.
# interval: saves made within this many minutes, from the same device or
# agent, replace the latest version instead of adding one (default 10).
# max-age: versions are thinned out as they age (all for a day, then one an
# hour for a week, one a day for a month, one a week), and deleted after this
# many days; a note's latest version stays while the note exists (default 365).
#history:
#  interval: 10
#  max-age: 365
`,
};

const historyMaxAge: ConfigOption<"history.max-age"> = {
  key: "history.max-age",
  path: ["history", "max-age"],
  nullIsUnset: true,
  default: DEFAULT_HISTORY_MAX_AGE,
  parse: validCount(1, 36500),
  invalid: `history.max-age must be a number of days from 1 to 36500; using ${DEFAULT_HISTORY_MAX_AGE}`,
  label: () => t("config.historyMaxAge.label"),
  hint: () => t("config.days.hint", { min: 1, max: 36500 }),
  // Explained, with its example, in history.interval's part of the file (docOf).
  doc: "",
};

const binKeepDays: ConfigOption<"bin.keep-days"> = {
  key: "bin.keep-days",
  path: ["bin", "keep-days"],
  nullIsUnset: true,
  default: DEFAULT_BIN_KEEP_DAYS,
  parse: validCount(1, 36500),
  invalid: `bin.keep-days must be a number of days from 1 to 36500; using ${DEFAULT_BIN_KEEP_DAYS}`,
  label: () => t("config.binKeepDays.label"),
  hint: () => t("config.days.hint", { min: 1, max: 36500 }),
  doc: `# The bin: deleted notes (with their history) and files are kept in
# /data/bin for this many days, then deleted for good. Without this option, 30.
#bin:
#  keep-days: 30
`,
};

const SIZE_UNITS = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 } as const;

/**
 * A size such as `20 GB`, `500 MB` or `1.5 TB` (units of 1024, as the Storage page counts), in
 * bytes; `off` (false to YAML) for none; null when invalid or under 1 MB.
 */
export function validSize(value: unknown): number | "off" | null {
  if (value === false || (typeof value === "string" && value.trim().toLowerCase() === "off")) return "off";
  const m = typeof value === "string" ? /^(\d+(?:\.\d+)?)\s*([kmgt]b)$/i.exec(value.trim()) : null;
  if (!m) return null;
  const bytes = Math.round(Number(m[1]) * SIZE_UNITS[m[2]!.toLowerCase() as keyof typeof SIZE_UNITS]);
  return bytes >= SIZE_UNITS.mb && Number.isSafeInteger(bytes) ? bytes : null;
}

const storageLimit: ConfigOption<"storage.limit"> = {
  key: "storage.limit",
  path: ["storage", "limit"],
  nullIsUnset: true,
  default: "off",
  parse: validSize,
  invalid: "storage.limit must be a size such as 20 GB or 500 MB (at least 1 MB), or off; using off",
  // Never on the Settings page: its key and the log's words.
  label: () => "storage.limit",
  hint: () => "20 GB, 500 MB, off",
  fileOnly: true,
  doc: `# Storage limit: once the data folder (notes, attachments, history, bin and
# the rest, as the Storage page counts it) would grow past this size, files
# are no longer attached; notes are still created, edited and versioned.
# A size in KB, MB, GB or TB (of 1024), or off (the default). Only set here:
# the Settings page does not show it and cannot change it.
#storage:
#  limit: 20 GB
`,
};

const demoEnabled: ConfigOption<"demo.enabled"> = {
  key: "demo.enabled",
  path: ["demo", "enabled"],
  nullIsUnset: true,
  default: false,
  parse: validSwitch,
  invalid: "demo.enabled must be true or false; the demo stays off",
  // Never on the Settings page: its key and the log's words.
  label: () => "demo.enabled",
  hint: () => "true, false",
  fileOnly: true,
  doc: `# Demo: a public demo of Helium Notes, for anyone to try. Visitors are logged
# in without a password; logging out, the Account and Storage pages, import,
# agent access, the REST API, shared folders, notifications and installing
# the app are off, and settings that apply to every visitor cannot be
# changed. Only on an empty data folder, which it fills with sample notes at
# the first start, or one it filled before: never on one with your notes.
# Read at startup: restart after changing it. Only set here.
#demo:
#  enabled: true
`,
};

/** Every option, in the order of the file and of the Settings page. */
export const CONFIG_OPTIONS: readonly ConfigOption[] = [
  appearancePalette,
  appearanceFont,
  appearanceLanguage,
  appearanceDates,
  appearanceNumbers,
  journalFolder,
  ignore,
  maps,
  mapWidgetEnabled,
  mapWidgetTiles,
  mapWidgetAttribution,
  externalImages,
  notificationsTime,
  notificationsRemind,
  mcpEnabled,
  restEnabled,
  sharingEnabled,
  instanceName,
  mermaidEnabled,
  mathEnabled,
  historyInterval,
  historyMaxAge,
  binKeepDays,
  storageLimit,
  demoEnabled,
] as ConfigOption[];


/**
 * The part of config.yaml explaining an option: its own, or for one explained with another under
 * the same top-level key, that one's (a second `#history:` example would give, uncommented, the
 * key twice).
 */
export function docOf(option: ConfigOption): string {
  return option.doc || CONFIG_OPTIONS.find((o) => o.path[0] === option.path[0] && o.doc)?.doc || "";
}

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

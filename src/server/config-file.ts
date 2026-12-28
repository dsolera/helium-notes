/**
 * Changes to config.yaml from the Settings page (`PATCH /api/config`), made as small edits to the
 * text, so everything else in the file stays as written: comments, blank lines, the order, quotes,
 * options Helium Notes does not know. The `yaml` package finds where each key and value is; Bun's
 * parser, which reads the file everywhere else (settings.ts), then checks the result.
 *
 * - An option already in the file: only its value is replaced; a comment after it on the same
 *   line stays. A list (`ignore`) is written again whole, with the comments between its items.
 * - An option not in the file: written after its commented-out example (`#journal:` …), so it
 *   sits under its explanation; without one, the explanation and examples are added at the end
 *   first, as in a new config.yaml.
 * - Back to the default: the option's lines are taken out when its commented-out example is
 *   still in the file, and commented out (`#` in front) otherwise, so the value is kept to see.
 */
import { matchFolders, newFolderRefused } from "./folders";
import { Hono } from "hono";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isMap, isScalar, parseDocument, type Pair, type YAMLMap } from "yaml";
import {
  CONFIG_OPTIONS,
  configOption,
  docOf,
  optionsFromYaml,
  type ConfigKey,
  type ConfigState,
  type ConfigValues,
} from "../shared/config-options";
import { requester, type AuthEnv } from "./auth/routes";
import { CONFIG_FILE, DEFAULT_CONFIG, parseConfig, readConfigText } from "./settings";

/** Why config.yaml cannot be changed this way. */
export class ConfigEditError extends Error {
  constructor(
    readonly code: "config_invalid" | "config_unsupported" | "edit_failed",
    message: string,
  ) {
    super(message);
  }
}

/** The start of the line holding `at`. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** Just after the line break ending the line where `at - 1` is (the end of the text without one). */
function lineEnd(text: string, at: number): number {
  if (at > 0 && text[at - 1] === "\n") return at;
  const nl = text.indexOf("\n", at);
  return nl < 0 ? text.length : nl + 1;
}

/** Text that YAML reads back as this very string without quotes: a name such as `Journal` or `Diary/Daily`. */
function plain(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9 _./()-]*$/.test(value) && !/\s$/.test(value) && !/^(y|n|yes|no|true|false|on|off|null)$/i.test(value);
}

function scalar(value: string, quote: boolean): string {
  return !quote && plain(value) ? value : JSON.stringify(value);
}

/** An option's value as YAML text, after `key:` (a list starts on its own lines). */
function render<K extends ConfigKey>(key: K, value: ConfigValues[K], indent: string): string {
  if (Array.isArray(value)) return value.length ? "\n" + value.map((v) => `${indent}  - ${scalar(v, true)}`).join("\n") : " []";
  if (typeof value === "boolean" || typeof value === "number") return ` ${value}`;
  // Times and addresses always in quotes, as the examples: an unquoted 07:30 is a number to YAML 1.1.
  return " " + scalar(String(value), key !== "journal.folder");
}

function parse(text: string) {
  const doc = parseDocument(text, { keepSourceTokens: false });
  if (doc.errors.length) throw new ConfigEditError("config_invalid", `config.yaml is not valid YAML: ${doc.errors[0]!.message}`);
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new ConfigEditError("config_unsupported", "config.yaml does not hold options (key: value lines) at its top level");
  }
  return doc.contents as YAMLMap | null;
}

function findPair(map: YAMLMap | null, key: string): Pair | undefined {
  return map?.items.find((p) => isScalar(p.key) && p.key.value === key) as Pair | undefined;
}

/** Where a pair's lines start and end in the text: from its key's line to the end of its value's last line. */
function pairLines(text: string, pair: Pair): [number, number] {
  const key = pair.key as { range: [number, number, number] };
  const value = pair.value as { range?: [number, number, number] } | null;
  return [lineStart(text, key.range[0]), lineEnd(text, value?.range ? value.range[2] : key.range[2])];
}

/** The lines of a commented-out example of this top-level key (`#maps: …`, `#journal:` and `#  folder: …`), if any. */
function exampleLines(text: string, key: string): [number, number] | null {
  const lines = text.split("\n");
  const first = lines.findIndex((l) => l.startsWith(`#${key}:`));
  if (first < 0) return null;
  let last = first;
  while (last + 1 < lines.length && (lines[last + 1]!.startsWith(`#${key}:`) || /^# {2}/.test(lines[last + 1]!))) last++;
  const start = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0);
  const end = lines.slice(0, last + 1).reduce((n, l) => n + l.length + 1, 0);
  return [start, Math.min(end, text.length)];
}

const splice = (text: string, from: number, to: number, insert: string) => text.slice(0, from) + insert + text.slice(to);

/**
 * Takes an option's lines out, or comments them out: back to one of the examples in its
 * explanation (an example uncommented by hand) when the file no longer has it, and kept to see
 * when the file has no example of it left; otherwise taken out, the example still showing it.
 */
function removeLines(text: string, [from, to]: [number, number], key: ConfigKey): string {
  const lines = text.slice(from, to);
  const commented = lines.replace(/^(?=.)/gm, "#");
  const own = docOf(configOption(key)).includes(commented) && !text.includes(commented);
  if (!own && exampleLines(text, configOption(key).path[0])) return splice(text, from, to, "");
  return splice(text, from, to, commented);
}

/** A scalar value replaced by `rendered` (which starts with a space: kept only right after the colon of an empty `key:`). */
function replaceScalar(text: string, range: readonly number[], rendered: string): string {
  return splice(text, range[0]!, range[1]!, text[range[0]! - 1] === ":" ? rendered : rendered.slice(1));
}

/** A whole option (`key: value`, or `key:` with the one below it), for where there is none yet. */
function block<K extends ConfigKey>(key: K, value: ConfigValues[K]): string {
  const { path } = configOption(key);
  return path.length === 1 ? `${path[0]}:${render(key, value, "")}\n` : `${path[0]}:\n  ${path[1]}:${render(key, value, "  ")}\n`;
}

function setOption<K extends ConfigKey>(text: string, key: K, value: ConfigValues[K]): string {
  const option = configOption(key);
  const [top, child] = option.path;
  const map = parse(text);
  const pair = findPair(map, top);
  if (!pair) {
    let example = exampleLines(text, top);
    if (!example) {
      const end = text === "" || text.endsWith("\n\n") ? text : text.endsWith("\n") ? text + "\n" : text + "\n\n";
      text = end + docOf(option);
      example = exampleLines(text, top)!;
    }
    return splice(text, example[1], example[1], block(key, value));
  }
  if (child === undefined) {
    if (isScalar(pair.value) && typeof value === "string" && pair.value.range) {
      return replaceScalar(text, pair.value.range, render(key, value, ""));
    }
    const [from, to] = pairLines(text, pair);
    const indent = text.slice(from, (pair.key as { range: number[] }).range[0]);
    return splice(text, from, to, indent + `${top}:${render(key, value, indent)}\n`);
  }
  if (isMap(pair.value) && pair.value.items.length) {
    if (pair.value.flow) {
      const inner = findPair(pair.value, child);
      if (inner && isScalar(inner.value) && inner.value.range) {
        return replaceScalar(text, inner.value.range, render(key, value, ""));
      }
      throw new ConfigEditError("config_unsupported", `${top} in config.yaml is written on one line ({ … }): change it by hand`);
    }
    const inner = findPair(pair.value, child);
    if (inner && isScalar(inner.value) && inner.value.range) {
      return replaceScalar(text, inner.value.range, render(key, value, ""));
    }
    const first = pair.value.items[0]!.key as { range: number[] };
    const indent = text.slice(lineStart(text, first.range[0]!), first.range[0]);
    const line = `${indent}${child}:${render(key, value, indent)}\n`;
    if (inner) {
      const [from, to] = pairLines(text, inner);
      return splice(text, from, to, line);
    }
    const last = pair.value.items[pair.value.items.length - 1]!;
    const at = pairLines(text, last)[1];
    return splice(text, at, at, (text[at - 1] === "\n" || at === 0 ? "" : "\n") + line);
  }
  // `journal:` with nothing, or something other than options under it: written again whole.
  const [from, to] = pairLines(text, pair);
  return splice(text, from, to, block(key, value));
}

function resetOption(text: string, key: ConfigKey): string {
  const [top, child] = configOption(key).path;
  const map = parse(text);
  const pair = findPair(map, top);
  if (!pair) return text;
  if (child !== undefined && isMap(pair.value) && pair.value.items.length) {
    const inner = findPair(pair.value, child);
    if (!inner) return text;
    if (pair.value.items.length > 1) {
      if (pair.value.flow) throw new ConfigEditError("config_unsupported", `${top} in config.yaml is written on one line ({ … }): change it by hand`);
      return removeLines(text, pairLines(text, inner), key);
    }
  }
  return removeLines(text, pairLines(text, pair), key);
}

/**
 * config.yaml's text with these options written (`set`) and these back to the default (`reset`).
 * Checked by reading the result back: the options changed are as asked, the others as they were.
 */
export function editConfig(text: string, set: Partial<ConfigValues>, reset: readonly ConfigKey[]): string {
  const before = readBack(text);
  let out = text;
  for (const key of reset) out = resetOption(out, key);
  for (const [key, value] of Object.entries(set) as [ConfigKey, ConfigValues[ConfigKey]][]) out = setOption(out, key, value);
  parse(out);
  const after = readBack(out);
  for (const key of Object.keys(after) as ConfigKey[]) {
    const expected = key in set ? { present: true, value: set[key] } : reset.includes(key) ? { present: false, value: null } : before[key];
    if (JSON.stringify(after[key]) !== JSON.stringify(expected)) {
      throw new ConfigEditError("edit_failed", `config.yaml could not be changed safely (${key}): change it by hand`);
    }
  }
  return out;
}

function readBack(text: string) {
  try {
    return optionsFromYaml(Bun.YAML.parse(text));
  } catch (err) {
    throw new ConfigEditError("config_invalid", `config.yaml is not valid YAML: ${err instanceof Error ? err.message : err}`);
  }
}

/** Changes with config.yaml's text; a missing file is the same as an empty one. */
export function configEtag(text: string | null): string {
  return new Bun.CryptoHasher("sha256").update(text ?? "").digest("hex").slice(0, 32);
}

/** `GET /api/config`: each option as config.yaml sets it now. */
export function configState(text: string | null): ConfigState {
  const { error, options } = parseConfig(text);
  return { etag: configEtag(text), error, options };
}

/** One change at a time, so two saves never write over each other's file. */
let queue: Promise<unknown> = Promise.resolve();

/** A `PATCH /api/config` body checked: values tidied as the file will hold them, or why not. */
function checkChange(body: unknown): { etag: string; set: Partial<ConfigValues>; reset: ConfigKey[] } | { key?: string; message: string } {
  if (!body || typeof body !== "object") return { message: "Expected a JSON object" };
  const { etag, set = {}, reset = [] } = body as Record<string, unknown>;
  if (typeof etag !== "string") return { message: "etag is missing" };
  if (!set || typeof set !== "object" || Array.isArray(set) || !Array.isArray(reset)) return { message: "set must be an object and reset a list" };
  const keys = new Set(CONFIG_OPTIONS.map((o) => o.key as string));
  const out = { etag, set: {} as Record<string, unknown>, reset: [] as ConfigKey[] };
  for (const key of reset) {
    if (typeof key !== "string" || !keys.has(key)) return { key: String(key), message: `Unknown option: ${key}` };
    if (configOption(key as ConfigKey).fileOnly) return { key, message: `${key} is set in config.yaml only` };
    out.reset.push(key as ConfigKey);
  }
  for (const [key, raw] of Object.entries(set)) {
    if (!keys.has(key)) return { key, message: `Unknown option: ${key}` };
    const option = configOption(key as ConfigKey);
    if (option.fileOnly) return { key, message: `${key} is set in config.yaml only` };
    // The journal off is no folder: the option taken out, as in a new config.yaml.
    if (key === "journal.folder" && raw === null) {
      out.reset.push(key);
      continue;
    }
    const value =
      key === "ignore" && !Array.isArray(raw)
        ? null
        : typeof raw === "string" || typeof raw === "boolean" || typeof raw === "number" || Array.isArray(raw)
          ? option.parse(raw)
          : null;
    if (value === null) return { key, message: option.invalid.split(";")[0]! };
    out.set[key] = value;
  }
  if (out.reset.some((k) => k in out.set)) return { message: "An option cannot be both set and reset" };
  return out as { etag: string; set: Partial<ConfigValues>; reset: ConfigKey[] };
}

/** Writes config.yaml whole or not at all: a file beside it, then renamed over it. */
async function writeConfig(dataDir: string, text: string): Promise<void> {
  const tmp = join(dataDir, `.${CONFIG_FILE}.${process.pid}.tmp`);
  await writeFile(tmp, text);
  await rename(tmp, join(dataDir, CONFIG_FILE)).catch(async (err) => {
    await rm(tmp, { force: true });
    throw err;
  });
}

/**
 * `GET /api/config` and `PATCH /api/config` (the Settings page). A `PATCH` names the file it was
 * made from (`etag`): if config.yaml changed since (edited by hand), it is refused with 409 and
 * the page shows the file as it is now. A changed `ignore` re-scans the notes at once.
 */
export function configRoutes(
  dataDir: string,
  index?: { rescan(): Promise<void> },
  /** Called when the page turns agent access or the REST API off: their tokens are revoked (auth/token-routes.ts). */
  accessOff?: (iface: "mcp" | "rest") => void,
  /** The server's log: agent access or the REST API turned on or off from the page, and by whom. */
  log: (message: string) => void = () => {},
) {
  const r = new Hono<AuthEnv>();
  r.get("/config", async (c) => c.json(configState(await readConfigText(dataDir))));
  r.patch("/config", async (c) => {
    const change = checkChange(await c.req.json().catch(() => null));
    if (!("etag" in change)) return c.json({ error: "invalid_value", ...change }, 400);
    // A journal folder not there yet is made by its first entry, which would be refused (note-store.ts).
    const journal = change.set["journal.folder"];
    if (journal && (await newFolderRefused(join(dataDir, "notes"), await matchFolders(join(dataDir, "notes"), `${journal}/x`)))) return c.json({ error: "folder_characters" }, 400);
    const result = queue.catch(() => {}).then(async () => {
      const text = await readConfigText(dataDir);
      if (configEtag(text) !== change.etag) return { status: 409 as const, body: { error: "config_changed", state: configState(text) } };
      let out: string;
      try {
        out = editConfig(text ?? DEFAULT_CONFIG, change.set, change.reset);
      } catch (err) {
        if (err instanceof ConfigEditError) return { status: 422 as const, body: { error: err.code, message: err.message } };
        throw err;
      }
      if (out !== text) await writeConfig(dataDir, out);
      // Agent access or the REST API turned off from the page: its tokens end (Requirements: 42).
      // Turned off by hand in the file, they are only suspended until it is on again.
      const before = parseConfig(text).options;
      const after = parseConfig(out).options;
      for (const [option, iface, name] of [["mcp.enabled", "mcp", "MCP server"], ["rest.enabled", "rest", "REST API"]] as const) {
        if (before[option].value === after[option].value) continue;
        log(`${name} turned ${after[option].value ? "on" : "off"} on the Settings page, ${requester(c)}`);
        if (!after[option].value) accessOff?.(iface);
      }
      return { status: 200 as const, body: configState(out) };
    });
    queue = result;
    const { status, body } = await result;
    if (status === 200 && ("ignore" in change.set || change.reset.includes("ignore"))) void index?.rescan();
    return c.json(body, status);
  });
  return r;
}

/**
 * A public demo (Requirements: 56): which data folders it takes and fills, visitors logged in
 * without a password, what it refuses and turns off, and the embedded samples matching samples/.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createApi, DEMO_BLOCKED } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import { parseSwitch, type Config } from "./config";
import { isoDate } from "../shared/format";
import { DEMO_MARKER, DEMO_RESET_MS, moveSampleDates, resetDemo, SAMPLES_TODAY, startDemo } from "./demo";
import { DEMO_SAMPLES } from "./demo-samples";
import { pwaRoutes } from "./pwa";
import { NoteIndex } from "./search-index";
import { DEFAULT_CONFIG, DEMO_STORAGE_LIMIT, isDemo, markDemoFolder, parseConfig, readSettings } from "./settings";
import { ensureDataDirs } from "./storage";

const SAMPLES = join(import.meta.dir, "..", "..", "samples");
const DEMO_CONFIG = "demo:\n  enabled: true\nmcp:\n  enabled: true\nrest:\n  enabled: true\nsharing:\n  enabled: true\n";

let dataDir: string;
let logs: string[];
const log = (m: string) => void logs.push(m);

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-demo-"));
  logs = [];
});
afterEach(async () => {
  markDemoFolder(dataDir, false);
  await rm(dataDir, { recursive: true, force: true });
});

const exists = (path: string) => stat(join(dataDir, path)).then(() => true, () => false);

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name))).sort();
}

/** The sample notes' paths as a demo filled today has them: the journal's entries at today's dates. */
const sampleNotes = async () => (await walk(join(SAMPLES, "notes"))).map((p) => moveSampleDates(p, isoDate(new Date()))).sort();

test("the embedded samples are the samples folder as it is", async () => {
  expect(DEMO_SAMPLES.map(([path]) => path).sort()).toEqual(await walk(SAMPLES));
});

describe("the samples' dates", () => {
  test("a date in words in the samples has its right weekday", async () => {
    for (const path of (await walk(join(SAMPLES, "notes"))).filter((p) => p.endsWith(".md"))) {
      const text = await readFile(join(SAMPLES, "notes", path), "utf8");
      expect(moveSampleDates(text, SAMPLES_TODAY)).toBe(text);
    }
  });

  test("moved by the days since the samples' today, over months, years and clock changes", () => {
    expect(moveSampleDates("Due [due: 2026-11-26 14:30], [[2026-11-24]]", "2026-12-31")).toBe("Due [due: 2027-01-01 14:30], [[2026-12-30]]");
    expect(moveSampleDates("[due: 2026-11-25]", "2027-07-01")).toBe("[due: 2027-07-01]");
    expect(moveSampleDates("Journal/2026-11-25.md", "2028-02-29")).toBe("Journal/2028-02-29.md");
    expect(moveSampleDates("# Wednesday, 25 November 2026", "2027-03-01")).toBe("# Monday, 1 March 2027");
    const same = "Wednesday, 25 November 2026, 2026-11-25, 2026-13-40 and 12026-11-255";
    expect(moveSampleDates(same, SAMPLES_TODAY)).toBe(same);
    expect(moveSampleDates("2026-13-40 and 12026-11-255", "2027-01-01")).toBe("2026-13-40 and 12026-11-255");
  });

  test("a demo's notes are right today: tasks due, the journal's entries and the links to them", async () => {
    await startDemo(dataDir, { inFile: true }, log);
    const day = (n: number) => {
      const d = new Date();
      return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12));
    };
    const note = (path: string) => readFile(join(dataDir, "notes", path), "utf8");
    const playground = await note("Widget playground.md");
    expect(playground).toContain(`Overdue on purpose [due: ${day(-5)}]`);
    expect(playground).toContain(`Due today [due: ${day(0)}]`);
    expect(playground).toContain(`Due tomorrow [due: ${day(1)}]`);
    expect(playground).toContain(`Due next week [due: ${day(7)}]`);
    expect(await note("Welcome.md")).toContain(`Today's journal: [[${day(0)}]]`);
    expect(await note(`Journal/${day(0)}.md`)).toContain(`Yesterday: [[${day(-1)}]]`);
    // Each entry's heading is its own day, in words.
    for (const n of [0, -1]) {
      const words = new Date(`${day(n)}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
      expect((await note(`Journal/${day(n)}.md`)).split("\n")[0]!.replace(",", "")).toBe(`# ${words.replace(",", "")}`);
    }
  });
});

describe("which data folders a demo takes", () => {
  test("an empty one: filled with the samples and marked", async () => {
    expect(await startDemo(dataDir, { inFile: true }, log)).toBe(true);
    expect(await walk(join(dataDir, "notes"))).toEqual(await sampleNotes());
    expect(await walk(join(dataDir, "templates"))).toEqual((await walk(join(SAMPLES, "templates"))));
    expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(await readFile(join(SAMPLES, "notes", "Home.md"), "utf8"));
    expect(await exists(DEMO_MARKER)).toBe(true);
    // The data folder set up after it keeps the samples (Home, templates).
    await ensureDataDirs(dataDir);
    expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(await readFile(join(SAMPLES, "notes", "Home.md"), "utf8"));
  });

  test("one with notes and no mark: the demo stays off, nothing changed", async () => {
    await mkdir(join(dataDir, "notes"));
    await writeFile(join(dataDir, "notes", "Mine.md"), "My own note\n");
    expect(await startDemo(dataDir, { inFile: true }, log)).toBe(false);
    expect(await walk(join(dataDir, "notes"))).toEqual(["Mine.md"]);
    expect(await exists(DEMO_MARKER)).toBe(false);
    expect(logs.join("\n")).toContain("the demo stays off");
  });

  test("one it marked: a demo again, its notes kept; emptied, filled again, its templates kept", async () => {
    await startDemo(dataDir, { inFile: true }, log);
    await writeFile(join(dataDir, "notes", "Visitor.md"), "Hello\n");
    expect(await startDemo(dataDir, { inFile: true }, log)).toBe(true);
    expect(await exists("notes/Visitor.md")).toBe(true);
    await rm(join(dataDir, "notes"), { recursive: true });
    await writeFile(join(dataDir, "templates", "Default.md"), "Changed\n");
    expect(await startDemo(dataDir, { inFile: true }, log)).toBe(true);
    expect(await exists("notes/Visitor.md")).toBe(false);
    expect(await exists("notes/Home.md")).toBe(true);
    expect(await readFile(join(dataDir, "templates", "Default.md"), "utf8")).toBe("Changed\n");
  });

  test("not enabled: never a demo, even on a folder it marked", async () => {
    expect(await startDemo(dataDir, { inFile: false }, log)).toBe(false);
    expect(await exists("notes")).toBe(false);
    await startDemo(dataDir, { inFile: true }, log);
    await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
    expect(await isDemo(dataDir)).toBe(true);
    expect(await startDemo(dataDir, { inFile: false }, log)).toBe(false);
    expect(await isDemo(dataDir)).toBe(false);
  });
});

test("a reset puts the demo back as it started, keeping its sessions, settings and mark", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
  await startDemo(dataDir, { inFile: true }, log);
  await ensureDataDirs(dataDir);
  await mkdir(join(dataDir, ".auth"), { recursive: true });
  await writeFile(join(dataDir, ".auth", "sessions.db"), "kept");
  await writeFile(join(dataDir, "notes", "Visitor.md"), "Hello\n");
  await writeFile(join(dataDir, "notes", "Home.md"), "Changed\n");
  await rm(join(dataDir, "notes", "Welcome.md"));
  await writeFile(join(dataDir, "templates", "Visitor.md"), "Mine\n");
  await mkdir(join(dataDir, "history", "Home.md"), { recursive: true });
  await writeFile(join(dataDir, "history", "Home.md", "v.md"), "old\n");
  await mkdir(join(dataDir, "bin", "entry"), { recursive: true });
  await resetDemo(dataDir, log);
  expect(await walk(join(dataDir, "notes"))).toEqual(await sampleNotes());
  expect(await walk(join(dataDir, "templates"))).toEqual(await walk(join(SAMPLES, "templates")));
  expect(await readFile(join(dataDir, "notes", "Home.md"), "utf8")).toBe(await readFile(join(SAMPLES, "notes", "Home.md"), "utf8"));
  expect(await readdir(join(dataDir, "history"))).toEqual([]);
  expect(await readdir(join(dataDir, "bin"))).toEqual([]);
  expect(await readFile(join(dataDir, ".auth", "sessions.db"), "utf8")).toBe("kept");
  expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(DEMO_CONFIG);
  expect(await exists(DEMO_MARKER)).toBe(true);
  expect(DEMO_RESET_MS).toBe(30 * 60 * 1000);
});

describe("HELIUM_DEMO", () => {
  test("the variable's values", () => {
    expect(["", undefined, "false", "0", "off", "No"].map((v) => parseSwitch("HELIUM_DEMO", v, false))).toEqual([false, false, false, false, false, false]);
    expect(["true", "1", "on", "YES"].map((v) => parseSwitch("HELIUM_DEMO", v, false))).toEqual([true, true, true, true]);
    expect(() => parseSwitch("HELIUM_DEMO", "maybe", false)).toThrow("HELIUM_DEMO");
  });

  test("on a folder that does not exist yet: config.yaml written with the demo's settings, the samples filled", async () => {
    const dir = join(dataDir, "fresh");
    expect(await startDemo(dir, { inFile: false, fromEnv: true }, log)).toBe(true);
    const text = await readFile(join(dir, "config.yaml"), "utf8");
    // The commented-out default, kept, with the options written under their examples.
    expect(text).toStartWith(DEFAULT_CONFIG.split("\n")[0]!);
    expect(text).toContain("#  folder: Journal\njournal:\n  folder: Journal\n");
    const { options } = parseConfig(text);
    expect([options["demo.enabled"].value, options["journal.folder"].value, options["mermaid.enabled"].value, options["math.enabled"].value]).toEqual([true, "Journal", true, true]);
    expect(await isDemo(dir)).toBe(true);
    expect(await readdir(join(dir, "notes"))).toContain("Home.md");
    markDemoFolder(dir, false);
  });

  test("the file's own choices are kept; nothing written when all is there", async () => {
    await writeFile(join(dataDir, "config.yaml"), "# mine\njournal:\n  folder: Diary\nmath:\n  enabled: false\n");
    await startDemo(dataDir, { inFile: false, fromEnv: true }, log);
    const { options } = parseConfig(await readFile(join(dataDir, "config.yaml"), "utf8"));
    expect([options["demo.enabled"].value, options["journal.folder"].value, options["mermaid.enabled"].value, options["math.enabled"].value]).toEqual([true, "Diary", true, false]);
    const before = await readFile(join(dataDir, "config.yaml"), "utf8");
    expect(before).toStartWith("# mine\n");
    logs = [];
    await startDemo(dataDir, { inFile: true, fromEnv: true }, log);
    expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe(before);
    expect(logs.some((l) => l.includes("wrote"))).toBe(false);
  });

  test("on a folder with notes: config.yaml left as it is, the demo off", async () => {
    await mkdir(join(dataDir, "notes"));
    await writeFile(join(dataDir, "notes", "Mine.md"), "My own note\n");
    await writeFile(join(dataDir, "config.yaml"), "# mine\n");
    expect(await startDemo(dataDir, { inFile: false, fromEnv: true }, log)).toBe(false);
    expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe("# mine\n");
    expect(logs.join("\n")).toContain("HELIUM_DEMO is set");
  });
});

test("the settings a demo turns off, and its storage limit", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
  // Enabled in the file, but the folder was not taken at startup: not a demo.
  expect((await readSettings(dataDir)).demo).toBe(false);
  expect((await readSettings(dataDir)).mcpEnabled).toBe(true);
  await startDemo(dataDir, { inFile: true }, log);
  const s = await readSettings(dataDir);
  expect(s).toMatchObject({ demo: true, mcpEnabled: false, restEnabled: false, sharingEnabled: false, notifyTime: null, remindMinutes: null, storageLimit: DEMO_STORAGE_LIMIT });
  // A limit of its own is kept.
  await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG + "storage:\n  limit: 10 MB\n");
  expect((await readSettings(dataDir)).storageLimit).toBe(10 * 1024 ** 2);
  // Turned off in the file: no longer a demo, at once.
  await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
  expect(await readSettings(dataDir)).toMatchObject({ demo: false, mcpEnabled: true });
});

describe("the API of a demo", () => {
  let auth: Auth;
  let index: NoteIndex;
  let api: ReturnType<typeof createApi>;
  let config: Config;

  beforeEach(async () => {
    await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
    await startDemo(dataDir, { inFile: true }, log);
    await ensureDataDirs(dataDir);
    index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
    await index.ready;
    auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log, demo: true });
    config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
    api = createApi(config, auth, index);
  });
  afterEach(() => {
    index.close();
    auth.close();
  });

  const call = (method: string, path: string, cookie?: string, body?: unknown) =>
    api.fetch(
      new Request(`http://helium.test${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { ip: "192.0.2.7" },
    );

  const sessionCookie = (res: Response) => /helium_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")?.[0];

  test("a visitor is logged in without a password, and keeps the session", async () => {
    expect(await auth.passwords.isSet()).toBe(false);
    const first = await call("GET", "/api/auth/status");
    expect(await first.json()).toEqual({ state: "authenticated", demo: true });
    const cookie = sessionCookie(first);
    expect(cookie).toStartWith(`${SESSION_COOKIE}=`);
    const again = await call("GET", "/api/auth/status", cookie);
    expect(sessionCookie(again)).toBeUndefined();
    expect(auth.sessions.list()).toHaveLength(1);
    // Any page of the API, without asking the status first.
    const notes = await call("GET", "/api/note?path=Home");
    expect(notes.status).toBe(200);
    expect(auth.sessions.list()).toHaveLength(2);
    expect(logs.some((l) => l.startsWith("Login: demo visitor"))).toBe(true);
  });

  test("what a demo turns off answers 403 demo", async () => {
    const cookie = sessionCookie(await call("GET", "/api/auth/status"));
    const blocked: [string, string][] = [
      ["POST", "/api/auth/setup"],
      ["POST", "/api/auth/login"],
      ["POST", "/api/auth/logout"],
      ["POST", "/api/auth/password"],
      ["GET", "/api/auth/totp"],
      ["POST", "/api/auth/totp"],
      ["POST", "/api/auth/totp/confirm"],
      ["POST", "/api/auth/totp/recovery-codes"],
      ["DELETE", "/api/auth/totp"],
      ["GET", "/api/sessions"],
      ["POST", "/api/sessions/end-others"],
      ["GET", "/api/tokens"],
      ["GET", "/api/oauth/grants"],
      ["POST", "/api/oauth/register"],
      ["POST", "/api/mcp"],
      ["GET", "/api/v1/notes"],
      ["GET", "/api/storage"],
      ["GET", "/api/export"],
      ["POST", "/api/import"],
      ["GET", "/api/push"],
      ["GET", "/api/shares"],
      ["GET", "/api/share/v1/state"],
      ["PATCH", "/api/config"],
    ];
    for (const [method, path] of blocked) {
      const res = await call(method, path, cookie, method === "GET" ? undefined : {});
      expect([path, res.status, await res.json()]).toEqual([path, 403, { error: "demo" }]);
    }
    expect(DEMO_BLOCKED.every((p) => blocked.some(([, path]) => path === p || path.startsWith(p + "/")))).toBe(true);
    // The rest works: notes, settings read, search.
    expect((await call("GET", "/api/config", cookie)).status).toBe(200);
    expect((await call("GET", "/api/search?q=garden", cookie)).status).toBe(200);
  });

  test("after a reset and a re-scan, searches find the samples only", async () => {
    const cookie = sessionCookie(await call("GET", "/api/auth/status"));
    await writeFile(join(dataDir, "notes", "Zebra visitor.md"), "Zebrafish\n");
    await index.rescan();
    const found = async () => JSON.stringify(await (await call("GET", "/api/search?q=zebrafish", cookie)).json());
    expect(await found()).toContain("Zebra visitor");
    await resetDemo(dataDir, log);
    await index.rescan();
    expect(await found()).not.toContain("Zebra visitor");
  });

  test("the app cannot be installed: no manifest, no service worker", async () => {
    const routes = pwaRoutes(config);
    expect((await routes["/manifest.webmanifest"]()).status).toBe(404);
    expect((await routes["/sw.js"]()).status).toBe(404);
  });

  test("not a demo any more (turned off in config.yaml): nothing refused, the password asked", async () => {
    await writeFile(join(dataDir, "config.yaml"), "");
    expect((await call("GET", "/api/sessions")).status).toBe(401);
    expect(await (await call("GET", "/api/auth/status")).json()).toEqual({ state: "setup" });
  });
});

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
import type { Config } from "./config";
import { DEMO_MARKER, startDemo } from "./demo";
import { DEMO_SAMPLES } from "./demo-samples";
import { pwaRoutes } from "./pwa";
import { NoteIndex } from "./search-index";
import { DEMO_STORAGE_LIMIT, isDemo, markDemoFolder, readSettings } from "./settings";
import { ensureDataDirs } from "./storage";

const SAMPLES = join(import.meta.dir, "..", "..", "samples");
const DEMO_CONFIG = "demo:\n  enabled: true\nmcp:\n  enabled: true\nrest:\n  enabled: true\nsharing:\n  enabled: true\n";

let dataDir: string;
let logs: string[];
const log = (m: string) => void logs.push(m);

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-demo-"));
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

test("the embedded samples are the samples folder as it is", async () => {
  expect(DEMO_SAMPLES.map(([path]) => path).sort()).toEqual(await walk(SAMPLES));
});

describe("which data folders a demo takes", () => {
  test("an empty one: filled with the samples and marked", async () => {
    expect(await startDemo(dataDir, true, log)).toBe(true);
    expect(await walk(join(dataDir, "notes"))).toEqual((await walk(join(SAMPLES, "notes"))));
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
    expect(await startDemo(dataDir, true, log)).toBe(false);
    expect(await walk(join(dataDir, "notes"))).toEqual(["Mine.md"]);
    expect(await exists(DEMO_MARKER)).toBe(false);
    expect(logs.join("\n")).toContain("the demo stays off");
  });

  test("one it marked: a demo again, its notes kept; emptied, filled again, its templates kept", async () => {
    await startDemo(dataDir, true, log);
    await writeFile(join(dataDir, "notes", "Visitor.md"), "Hello\n");
    expect(await startDemo(dataDir, true, log)).toBe(true);
    expect(await exists("notes/Visitor.md")).toBe(true);
    await rm(join(dataDir, "notes"), { recursive: true });
    await writeFile(join(dataDir, "templates", "Default.md"), "Changed\n");
    expect(await startDemo(dataDir, true, log)).toBe(true);
    expect(await exists("notes/Visitor.md")).toBe(false);
    expect(await exists("notes/Home.md")).toBe(true);
    expect(await readFile(join(dataDir, "templates", "Default.md"), "utf8")).toBe("Changed\n");
  });

  test("not enabled: never a demo, even on a folder it marked", async () => {
    expect(await startDemo(dataDir, false, log)).toBe(false);
    expect(await exists("notes")).toBe(false);
    await startDemo(dataDir, true, log);
    await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
    expect(await isDemo(dataDir)).toBe(true);
    expect(await startDemo(dataDir, false, log)).toBe(false);
    expect(await isDemo(dataDir)).toBe(false);
  });
});

test("the settings a demo turns off, and its storage limit", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEMO_CONFIG);
  // Enabled in the file, but the folder was not taken at startup: not a demo.
  expect((await readSettings(dataDir)).demo).toBe(false);
  expect((await readSettings(dataDir)).mcpEnabled).toBe(true);
  await startDemo(dataDir, true, log);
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
    await startDemo(dataDir, true, log);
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
      new Request(`http://markling.test${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { ip: "192.0.2.7" },
    );

  const sessionCookie = (res: Response) => /markling_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")?.[0];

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

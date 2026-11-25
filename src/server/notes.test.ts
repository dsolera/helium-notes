import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";

const SAMPLES = join(import.meta.dir, "..", "..", "samples", "notes");
const OUTSIDE = "MARKLING-OUTSIDE-NOTES-41c2";

let dataDir: string;
let auth: Auth;
let api: ReturnType<typeof createApi>;
let cookie: string;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-notes-"));
  const notes = join(dataDir, "notes");
  await cp(SAMPLES, notes, { recursive: true });
  // Things that exist in the data folder but must never be reachable as notes or files.
  await writeFile(join(dataDir, "config.yaml"), `# ${OUTSIDE}\n`);
  await mkdir(join(notes, ".git"));
  await writeFile(join(notes, ".git", "config"), `${OUTSIDE}\n`);
  await writeFile(join(notes, ".hidden.md"), `${OUTSIDE}\n`);
  await symlink(join(dataDir, "config.yaml"), join(notes, "escape.md"));
  await symlink(dataDir, join(notes, "escape-dir"));
  auth = await Auth.open({ dataDir, log: () => {} });
  await auth.passwords.set("correct horse");
  cookie = `${SESSION_COOKIE}=${auth.sessions.create("test", false).token}`;
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
  api = createApi(config, auth);
});

afterAll(async () => {
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

function get(path: string, withSession = true): Promise<Response> {
  return Promise.resolve(
    api.fetch(new Request(`http://markling.test${path}`, { headers: withSession ? { Cookie: cookie } : {} }), {}),
  );
}

const q = (path: string) => encodeURIComponent(path);

describe("notes", () => {
  test("lists every note in every folder, without hidden files, attachments or links outside", async () => {
    const res = await get("/api/notes");
    expect(res.status).toBe(200);
    const { notes } = (await res.json()) as { notes: { path: string; modified: number }[] };
    expect(notes.map((n) => n.path)).toEqual([
      "journal/2026-11-24",
      "journal/2026-11-25",
      "Markdown showcase",
      "projects/Garden plan",
      "projects/Ideas",
      "recipes/Pasta al pomodoro",
      "Welcome",
      "work/Ideas",
    ]);
    expect(notes.every((n) => n.modified > 0)).toBe(true);
  });

  test("reads a note in a subfolder", async () => {
    const res = await get(`/api/note?path=${q("projects/Garden plan")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const note = (await res.json()) as { path: string; content: string };
    expect(note.path).toBe("projects/Garden plan");
    expect(note.content).toStartWith("# Garden plan\n");
  });

  test("a missing note is 404", async () => {
    expect((await get(`/api/note?path=${q("Reading list")}`)).status).toBe(404);
    expect((await get("/api/note")).status).toBe(404);
  });
});

describe("files", () => {
  test("serves an attachment with its type and protective headers", async () => {
    const res = await get(`/api/file?path=${q("projects/attachments/seedlings.png")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toStartWith("sandbox;");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  test("an SVG cannot run scripts when opened on its own", async () => {
    const res = await get(`/api/file?path=${q("projects/attachments/garden-layout.svg")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toStartWith("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});

describe("paths outside the notes folder or hidden", () => {
  const attempts = [
    "../config.yaml",
    "projects/../../config.yaml",
    "./Welcome.md",
    "/etc/passwd",
    "//etc/passwd",
    "projects//Ideas.md",
    "projects\\..\\..\\config.yaml",
    ".git/config",
    ".hidden.md",
    "escape.md",
    "escape-dir/config.yaml",
    "Welcome.md\0.png",
    "projects",
    "",
  ];

  test.each(attempts)("file %p is refused", async (path) => {
    const res = await get(`/api/file?path=${q(path)}`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(OUTSIDE);
  });

  test.each(["../config", ".hidden", "escape", "escape-dir/config", "../../etc/passwd"])("note %p is refused", async (path) => {
    const res = await get(`/api/note?path=${q(path)}`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(OUTSIDE);
  });
});

describe("without a session", () => {
  test.each([
    "/api/notes",
    `/api/note?path=${q("Welcome")}`,
    `/api/file?path=${q("attachments/hills-at-sunset.png")}`,
  ])("%s is refused", async (path) => {
    const res = await get(path, false);
    expect(res.status).toBe(401);
  });
});

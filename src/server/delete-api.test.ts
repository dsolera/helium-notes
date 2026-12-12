import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseQuery } from "../shared/query";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { noteVersion, removeEmptyFolders } from "./note-files";
import { NoteIndex } from "./search-index";
import { copySamples } from "./test-samples";

let dataDir: string;
let notes: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;
let cookie: string;

// A fresh copy of the sample notes for every test: deleting changes them.
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-delete-"));
  notes = join(dataDir, "notes");
  await copySamples(notes);
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  cookie = `${SESSION_COOKIE}=${auth.sessions.create("test", false).token}`;
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
  api = createApi(config, auth, index);
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(notes, path + ".md"), "utf8");
const exists = (path: string) => stat(join(notes, path)).then(() => true, () => false);

async function remove(path: string, base?: string, withCookie = true, attachments?: unknown): Promise<Response> {
  return api.fetch(
    new Request(`http://markling.test/api/note?path=${encodeURIComponent(path)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...(withCookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ base: base ?? noteVersion(await read(path).catch(() => "")), attachments }),
    }),
    {},
  );
}

describe("deleting", () => {
  test("the file goes, and the index forgets it at once", async () => {
    expect(index.allPaths()).toContain("Projects/Garden plan");
    const res = await remove("Projects/Garden plan");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "Projects/Garden plan", deleted: [], kept: [], bin: expect.any(String) });
    expect(await exists("Projects/Garden plan.md")).toBe(false);
    expect(index.allPaths()).not.toContain("Projects/Garden plan");
    expect(index.search(parseQuery("wheelbarrow")).results).toEqual([]);
  });

  test("its attachments and the links to it stay", async () => {
    const welcome = await read("Welcome");
    expect((await remove("Projects/Garden plan")).status).toBe(200);
    expect(await exists("Projects/Ideas.md")).toBe(true);
    expect(await exists("Projects/Attachments/garden-layout.svg")).toBe(true);
    expect(await read("Welcome")).toBe(welcome);
  });

  test("the last note of a folder: the folder goes, and its parents left empty", async () => {
    expect((await remove("Recipes/Pasta al pomodoro")).status).toBe(200);
    expect(await exists("Recipes")).toBe(false);
    await mkdir(join(notes, "archive/2026/q4"), { recursive: true });
    await writeFile(join(notes, "archive/2026/q4/Old.md"), "old\n");
    await writeFile(join(notes, "archive/Keep.md"), "keep\n");
    expect((await remove("archive/2026/q4/Old")).status).toBe(200);
    expect(await exists("archive/2026")).toBe(false);
    expect(await exists("archive/Keep.md")).toBe(true);
  });

  test("folders that still hold something stay: attachments, hidden files", async () => {
    expect((await remove("Projects/Garden plan")).status).toBe(200);
    expect((await remove("Projects/Ideas")).status).toBe(200);
    expect(await exists("Projects/Attachments/seed-list.txt")).toBe(true);
    await mkdir(join(notes, "hidden"));
    await writeFile(join(notes, "hidden/.DS_Store"), "");
    await writeFile(join(notes, "hidden/Note.md"), "note\n");
    expect((await remove("hidden/Note")).status).toBe(200);
    expect(await exists("hidden/.DS_Store")).toBe(true);
  });

  test("the notes folder itself always stays, even left empty", async () => {
    const root = join(dataDir, "only");
    await mkdir(root);
    await writeFile(join(root, "Only.md"), "only\n");
    await rm(join(root, "Only.md"));
    await removeEmptyFolders(root, join(root, "Only.md"));
    expect((await stat(root)).isDirectory()).toBe(true);
  });
});

describe("with its attachments", () => {
  const GARDEN = ["Projects/Attachments/garden-layout.svg", "Projects/Attachments/seed-list.txt", "Projects/Attachments/seedlings.png"];

  test("the attachment list for one note says which other notes use each file", async () => {
    const res = await api.fetch(
      new Request(`http://markling.test/api/attachments?note=${encodeURIComponent("Projects/Garden plan")}`, { headers: { Cookie: cookie } }),
      {},
    );
    const body = (await res.json()) as { files: { path: string; usedIn: { path: string }[] }[]; missing?: unknown };
    expect(body.missing).toBeUndefined();
    expect(body.files.map((f) => f.path)).toEqual(GARDEN);
    expect(body.files.map((f) => f.usedIn.map((u) => u.path))).toEqual([
      ["Projects/Garden plan"],
      ["Markdown showcase", "Projects/Garden plan"],
      ["Projects/Garden plan"],
    ]);
  });

  test("those only it uses go; one another note uses stays, as do files it does not use", async () => {
    const res = await remove("Projects/Garden plan", undefined, true, [...GARDEN, "Attachments/hills-at-sunset.png"]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      path: "Projects/Garden plan",
      bin: expect.any(String),
      deleted: ["Projects/Attachments/garden-layout.svg", "Projects/Attachments/seedlings.png"],
      kept: ["Projects/Attachments/seed-list.txt"],
    });
    expect(await exists("Projects/Attachments/garden-layout.svg")).toBe(false);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(false);
    expect(await exists("Projects/Attachments/seed-list.txt")).toBe(true);
    expect(await exists("Attachments/hills-at-sunset.png")).toBe(true);
    expect(index.allFiles()).not.toContain("Projects/Attachments/seedlings.png");
  });

  test("a file another note started using meanwhile is kept", async () => {
    await writeFile(join(notes, "Later.md"), "![Tray](Projects/Attachments/seedlings.png)\n");
    await index.rescan();
    const res = await remove("Projects/Garden plan", undefined, true, GARDEN);
    expect(((await res.json()) as { deleted: string[] }).deleted).toEqual(["Projects/Attachments/garden-layout.svg"]);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(true);
  });

  test("the attachments folder left empty goes too", async () => {
    expect((await remove("Markdown showcase")).status).toBe(200);
    expect((await remove("Projects/Ideas")).status).toBe(200);
    expect((await remove("Projects/Garden plan", undefined, true, GARDEN)).status).toBe(200);
    expect(await exists("Projects")).toBe(false);
  });

  test("nothing else when the note changed, and a list that is not one is refused", async () => {
    expect((await remove("Projects/Garden plan", "an old version", true, GARDEN)).status).toBe(409);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(true);
    expect((await remove("Projects/Garden plan", undefined, true, "Projects/Attachments/seedlings.png")).status).toBe(400);
    expect((await remove("Projects/Garden plan", undefined, true, [1])).status).toBe(400);
    expect(await exists("Projects/Garden plan.md")).toBe(true);
  });
});

describe("refused", () => {
  test("a note changed since: nothing is deleted, the current version comes back", async () => {
    const res = await remove("Welcome", "an old version");
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; version: string; content: string };
    expect(body.error).toBe("conflict");
    expect(body.version).toBe(noteVersion(await read("Welcome")));
    expect(await exists("Welcome.md")).toBe(true);
  });

  test("Home", async () => {
    const res = await remove("Home");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "home" });
    expect(await exists("Home.md")).toBe(true);
  });

  test("notes that do not exist, and paths that are not notes", async () => {
    expect((await remove("Nowhere", "x")).status).toBe(404);
    expect((await remove("../config", "x")).status).toBe(404);
    expect((await remove(".hidden", "x")).status).toBe(404);
    // An attachment is not a note: the path gets `.md` added.
    expect((await remove("Projects/Attachments/seed-list.txt", "x")).status).toBe(404);
    expect(await exists("Projects/Attachments/seed-list.txt")).toBe(true);
  });

  test("never out of the notes folder, through a symbolic link", async () => {
    await writeFile(join(dataDir, "outside.md"), "outside\n");
    await symlink(join(dataDir, "outside.md"), join(notes, "escape.md"));
    expect((await remove("escape", noteVersion("outside\n"))).status).toBe(404);
    expect(await readFile(join(dataDir, "outside.md"), "utf8")).toBe("outside\n");
  });

  test("bad requests and no session", async () => {
    const send = (body: string) =>
      api.fetch(
        new Request("http://markling.test/api/note?path=Welcome", {
          method: "DELETE",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body,
        }),
        {},
      );
    expect((await send("not json")).status).toBe(400);
    expect((await send(JSON.stringify({}))).status).toBe(400);
    expect((await remove("Welcome", undefined, false)).status).toBe(401);
    expect(await exists("Welcome.md")).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseQuery } from "../shared/query";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { moveFile, noteVersion } from "./notes";
import { NoteIndex } from "./search-index";
import { copySamples } from "./test-samples";


let dataDir: string;
let notes: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;
let cookie: string;

// A fresh copy of the sample notes for every test: renames change them.
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-rename-"));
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

async function rename(path: string, to: string, base?: string, attachments?: unknown): Promise<Response> {
  return api.fetch(
    new Request("http://markling.test/api/note/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ path, to, base: base ?? noteVersion(await read(path).catch(() => "")), attachments }),
    }),
    {},
  );
}

describe("renaming", () => {
  test("in its folder: the file moves, links to it change everywhere", async () => {
    const res = await rename("Projects/Garden plan", "Projects/Vegetable garden");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; version: string; updated: string[] };
    expect(body.path).toBe("Projects/Vegetable garden");
    expect(body.updated).toEqual([
      "Journal/2026-11-24",
      "Journal/2026-11-25",
      "Markdown showcase",
      "Projects/Ideas",
      "Recipes/Pasta al pomodoro",
      "Welcome",
    ]);
    expect(await exists("Projects/Garden plan.md")).toBe(false);
    const moved = await read("Projects/Vegetable garden");
    expect(body.version).toBe(noteVersion(moved));
    expect(moved).toStartWith("# Garden plan\n"); // The heading is the user's text: unchanged.
    expect(moved).toContain("![Layout of the beds](Attachments/garden-layout.svg)"); // Same folder: as written.
    expect(await read("Welcome")).toContain("- [[Vegetable garden]]: a project note");
    expect(await read("Projects/Ideas")).toContain("Back to the [[Vegetable garden]].");
    expect(await read("Markdown showcase")).toContain("[Garden plan](Projects/Vegetable%20garden.md)");
    // The index follows at once.
    expect(index.backlinks("Projects/Vegetable garden").length).toBe(6);
    expect(index.backlinks("Projects/Garden plan")).toEqual([]);
    expect(index.search(parseQuery("vegetable")).results[0]!.path).toBe("Projects/Vegetable garden");
  });

  test("to another folder: its own links still reach its images and notes", async () => {
    const res = await rename("Projects/Garden plan", "archive/2026/Garden plan");
    expect(res.status).toBe(200);
    const moved = await read("archive/2026/Garden plan");
    expect(moved).toContain("![Layout of the beds](../../Projects/Attachments/garden-layout.svg)");
    expect(moved).toContain("[seed-list.txt](../../Projects/Attachments/seed-list.txt)");
    expect(moved).toContain("[[Projects/Ideas]]"); // Was already explicit: unchanged.
    // The name is still unique, so [[Garden plan]] elsewhere still reaches it: not rewritten.
    const { updated } = (await res.json()) as { updated: string[] };
    expect(updated).toEqual(["Markdown showcase"]); // Only its relative link.
    expect(await read("Markdown showcase")).toContain("[Garden plan](archive/2026/Garden%20plan.md)");
    expect(await read("Welcome")).toContain("- [[Garden plan]]: a project note");
  });

  test("out of a folder: the folders it leaves empty go, the others stay", async () => {
    expect((await rename("Recipes/Pasta al pomodoro", "Pasta al pomodoro")).status).toBe(200);
    expect(await exists("Recipes")).toBe(false);
    expect((await rename("Pasta al pomodoro", "archive/2026/Pasta al pomodoro")).status).toBe(200);
    expect((await rename("archive/2026/Pasta al pomodoro", "Pasta al pomodoro")).status).toBe(200);
    expect(await exists("archive")).toBe(false);
    // Its attachments keep its old folder.
    expect((await rename("Projects/Garden plan", "Garden plan")).status).toBe(200);
    expect((await rename("Projects/Ideas", "Ideas 2")).status).toBe(200);
    expect(await exists("Projects/Attachments/seed-list.txt")).toBe(true);
  });

  test("a change of case only", async () => {
    expect((await rename("Welcome", "welcome")).status).toBe(200);
    expect(await read("welcome")).toStartWith("# Welcome to Markling");
    expect(index.allPaths()).toContain("welcome");
    expect(index.allPaths()).not.toContain("Welcome");
  });

  test("to the same path: nothing to do", async () => {
    const res = await rename("Welcome", "Welcome");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { updated: string[] }).updated).toEqual([]);
  });
});

describe("one way to move a file (moveFile)", () => {
  const then = new Date("2025-03-01T08:30:00Z");

  test("a note moved to another folder keeps its modification time", async () => {
    await mkdir(join(notes, "Shared"));
    await writeFile(join(notes, "Shared/Groceries.md"), "Milk, bread.\n");
    await utimes(join(notes, "Shared/Groceries.md"), then, then);
    expect((await rename("Shared/Groceries", "Groceries")).status).toBe(200);
    expect((await stat(join(notes, "Groceries.md"))).mtime).toEqual(then);
  });

  test("across file systems (a Shared folder on another mount): copied, with its time and permissions", async () => {
    // In the container, the temporary folder and /dev/shm are two tmpfs mounts: a rename fails.
    const other = await mkdtemp("/dev/shm/markling-move-").catch(() => null);
    if (!other) return;
    try {
      if ((await stat(other)).dev === (await stat(notes)).dev) return; // One file system: nothing to show.
      const source = join(notes, "Groceries.md");
      await writeFile(source, "Milk, bread.\n");
      await chmod(source, 0o640);
      await utimes(source, then, then);
      const target = join(other, "Shared/Groceries.md");
      await moveFile(source, target);
      expect(await readFile(target, "utf8")).toBe("Milk, bread.\n");
      const info = await stat(target);
      expect(info.mtime).toEqual(then);
      expect(info.mode & 0o777).toBe(0o640);
      expect(await exists("Groceries.md")).toBe(false);
      expect(await readdir(join(other, "Shared"))).toEqual(["Groceries.md"]); // No temporary file left.
      await moveFile(target, source); // And back.
      expect((await stat(source)).mtime).toEqual(then);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});

describe("refused", () => {
  test("a note already there, or a changed note", async () => {
    expect((await rename("Projects/Ideas", "Work/Ideas")).status).toBe(409);
    const res = await rename("Welcome", "Hello", "an old version");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string; content: string }).content).toStartWith("# Welcome");
    expect(await exists("Welcome.md")).toBe(true);
    expect(await exists("Hello.md")).toBe(false);
  });

  test("Home: stays where it is", async () => {
    const res = await rename("Home", "Start");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "home" });
    expect((await rename("Home", "archive/Home")).status).toBe(403);
    expect(await exists("Home.md")).toBe(true);
  });

  test("names a note may not have, and notes that do not exist", async () => {
    for (const to of ["", "/Plan", "Plan/", ".hidden", "a/.git/b", "../outside", "a/../b", "a\\b", " Plan"]) {
      expect((await rename("Welcome", to)).status).toBe(400);
    }
    expect((await rename("Nowhere", "Somewhere", "x")).status).toBe(404);
    expect(await exists("Welcome.md")).toBe(true);
  });

  test("never out of the notes folder, through a symbolic link", async () => {
    await writeFile(join(dataDir, "outside.md"), "outside\n");
    await symlink(join(dataDir, "outside.md"), join(notes, "escape.md"));
    await symlink(dataDir, join(notes, "escape-dir"));
    expect((await rename("escape", "Inside", noteVersion("outside\n"))).status).toBe(404);
    expect((await rename("Welcome", "escape-dir/Welcome")).status).toBe(400);
    expect(await exists("Welcome.md")).toBe(true);
    expect(await stat(join(dataDir, "Welcome.md")).catch(() => null)).toBeNull();
  });

  test("bad requests and no session", async () => {
    const post = (body: string, withCookie = true) =>
      api.fetch(
        new Request("http://markling.test/api/note/rename", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(withCookie ? { Cookie: cookie } : {}) },
          body,
        }),
        {},
      );
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ path: "Welcome", to: "X" }))).status).toBe(400);
    expect((await post(JSON.stringify({ path: "Welcome", to: "X", base: "v" }), false)).status).toBe(401);
  });
});

describe("with its attachments", () => {
  const OWN = ["Projects/Attachments/garden-layout.svg", "Projects/Attachments/seedlings.png"];
  type Moved = { path: string; version: string; updated: string[]; moved: { from: string; to: string }[] };

  test("they go to the attachments folder of its new folder, and its links follow", async () => {
    const res = await rename("Projects/Garden plan", "archive/2026/Garden plan", undefined, OWN);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Moved;
    expect(body.moved).toEqual([
      { from: "Projects/Attachments/garden-layout.svg", to: "archive/2026/Attachments/garden-layout.svg" },
      { from: "Projects/Attachments/seedlings.png", to: "archive/2026/Attachments/seedlings.png" },
    ]);
    expect(body.updated).toEqual(["Markdown showcase"]);
    const moved = await read("archive/2026/Garden plan");
    expect(body.version).toBe(noteVersion(moved));
    expect(moved).toContain("![Layout of the beds](Attachments/garden-layout.svg)");
    expect(moved).toContain("![Seedlings in the tray](Attachments/seedlings.png)");
    // Not asked for (Markdown showcase uses it too): it stays, and the link reaches it.
    expect(moved).toContain("[seed-list.txt](../../Projects/Attachments/seed-list.txt)");
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(false);
    expect(await exists("archive/2026/Attachments/seedlings.png")).toBe(true);
    expect(index.fileUsers("archive/2026/Attachments/seedlings.png")).toEqual(["archive/2026/Garden plan"]);
  });

  test("a file other notes use is moved when asked, and their links follow", async () => {
    const res = await rename("Projects/Garden plan", "archive/Garden plan", undefined, ["Projects/Attachments/seed-list.txt"]);
    const body = (await res.json()) as Moved;
    expect(body.moved).toEqual([{ from: "Projects/Attachments/seed-list.txt", to: "archive/Attachments/seed-list.txt" }]);
    expect(body.updated).toEqual(["Markdown showcase"]);
    expect(await read("Markdown showcase")).toContain("[seed list](archive/Attachments/seed-list.txt)");
  });

  test("a name taken there gets a number; files it does not use are not moved", async () => {
    await mkdir(join(notes, "archive/Attachments"), { recursive: true });
    await writeFile(join(notes, "archive/Attachments/seedlings.png"), "other");
    const res = await rename("Projects/Garden plan", "archive/Garden plan", undefined, [
      "Projects/Attachments/seedlings.png",
      "Attachments/hills-at-sunset.png",
    ]);
    const body = (await res.json()) as Moved;
    expect(body.moved).toEqual([{ from: "Projects/Attachments/seedlings.png", to: "archive/Attachments/seedlings 2.png" }]);
    expect(await read("archive/Garden plan")).toContain("![Seedlings in the tray](Attachments/seedlings%202.png)");
    expect(await readFile(join(notes, "archive/Attachments/seedlings.png"), "utf8")).toBe("other");
    expect(await exists("Attachments/hills-at-sunset.png")).toBe(true);
  });

  test("a rename within its folder moves nothing", async () => {
    const res = await rename("Projects/Garden plan", "Projects/Vegetable garden", undefined, OWN);
    expect(((await res.json()) as Moved).moved).toEqual([]);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(true);
  });

  test("a list that is not one is refused, and nothing moves", async () => {
    expect((await rename("Projects/Garden plan", "archive/Garden plan", undefined, "seedlings.png")).status).toBe(400);
    expect(await exists("Projects/Garden plan.md")).toBe(true);
  });
});

describe("embeds, ![[file]]", () => {
  const moveFile = (path: string, to: string) =>
    api.fetch(
      new Request("http://markling.test/api/attachment/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ path, to }),
      }),
      {},
    );

  test("an attachment renamed: embeds of it follow, in every note", async () => {
    await writeFile(join(notes, "Gallery.md"), "![[seedlings.png|Tray]] and ![[Projects/Attachments/seed-list.txt]]\n");
    await writeFile(join(notes, "Projects/Beds.md"), "![[seedlings.png]]\n");
    await index.rescan();
    const res = await moveFile("Projects/Attachments/seedlings.png", "photos/tray.png");
    expect(((await res.json()) as { updated: string[] }).updated).toEqual(["Gallery", "Projects/Beds", "Projects/Garden plan"]);
    expect(await read("Gallery")).toBe("![[tray.png|Tray]] and ![[Projects/Attachments/seed-list.txt]]\n");
    expect(await read("Projects/Beds")).toBe("![[tray.png]]\n");
    expect(index.fileUsers("photos/tray.png").sort()).toEqual(["Gallery", "Projects/Beds", "Projects/Garden plan"]);
  });

  test("a note moved: its embeds still reach the same files", async () => {
    await mkdir(join(notes, "journal/Attachments"), { recursive: true });
    await writeFile(join(notes, "journal/Attachments/seedlings.png"), "png");
    await writeFile(join(notes, "Projects/Beds.md"), "![[seedlings.png]] ![[seed-list.txt]]\n");
    await index.rescan();
    const res = await rename("Projects/Beds", "journal/Beds");
    expect(res.status).toBe(200);
    expect(await read("journal/Beds")).toBe("![[Projects/Attachments/seedlings.png]] ![[seed-list.txt]]\n");
    expect(index.fileUsers("Projects/Attachments/seedlings.png")).toContain("journal/Beds");
  });
});

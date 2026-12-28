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
import { matchFolders } from "./folders";
import { moveFile, noteVersion } from "./note-files";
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
  dataDir = await mkdtemp(join(tmpdir(), "helium-rename-"));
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
    new Request("http://helium.test/api/note/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ path, to, base: base ?? noteVersion(await read(path).catch(() => "")), attachments }),
    }),
    {},
  );
}

describe("names with characters links or Windows refuse", () => {
  const save = (path: string, base: string | null, content = "Text.\n") =>
    api.fetch(
      new Request(`http://helium.test/api/note?path=${encodeURIComponent(path)}`, { method: "PUT", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ content, base }) }),
      {},
    );

  test("are given to no new note, nor by a rename", async () => {
    for (const path of ["Plan #2", "Projects/A|b", "[Draft", "Draft]", "What now?", "Meeting: plan", 'The "plan"', "A*b", "<b>"]) {
      const res = await save(path, null);
      expect([res.status, await res.json()]).toEqual([400, { error: "name_characters" }]);
      expect(await exists(`${path}.md`)).toBe(false);
    }
    const res = await rename("Welcome", "Welcome #1");
    expect([res.status, await res.json()]).toEqual([400, { error: "name_characters" }]);
    expect(await exists("Welcome.md")).toBe(true);
  });

  test("stay on notes that have them: saved, moved, and renamed without; folders may have them", async () => {
    for (const name of ["What now?", 'The "plan": a*b']) {
      await writeFile(join(notes, `${name}.md`), "Old.\n");
      expect((await save(name, noteVersion("Old.\n"))).status).toBe(200);
      expect((await rename(name, `Archive/${name}`)).status).toBe(200);
      expect(await read(`Archive/${name}`)).toBe("Text.\n");
    }
    expect((await save("Go!", null)).status).toBe(200);
    await writeFile(join(notes, "Plan #2.md"), "Old.\n");
    expect((await save("Plan #2", noteVersion("Old.\n"))).status).toBe(200);
    await mkdir(join(notes, "Ideas #1"));
    expect((await rename("Plan #2", "Ideas #1/Plan #2")).status).toBe(200);
    expect((await rename("Ideas #1/Plan #2", "Ideas #1/Plan #3")).status).toBe(400);
    expect((await rename("Ideas #1/Plan #2", "Ideas #1/Plan 2")).status).toBe(200);
    expect((await save("Ideas #1/Another", null)).status).toBe(200);
  });
});

describe("new folders with characters links or Windows refuse", () => {
  const send = (method: string, path: string, body?: unknown) =>
    api.fetch(
      new Request(`http://helium.test/api${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }),
      {},
    );
  const save = (path: string) => send("PUT", `/note?path=${encodeURIComponent(path)}`, { content: "Text.\n", base: null });
  const refused = async (res: Response) => expect([res.status, await res.json()]).toEqual([400, { error: "folder_characters" }]);

  test("are not made: by a new note, a move, an attachment, the journal's setting", async () => {
    await refused(await save("Ideas: 2027/Plan"));
    await refused(await save("Projects/What?/Deep/Plan"));
    await refused(await rename("Welcome", "Ideas #1/Welcome"));
    await refused(await send("POST", "/attachment/rename", { path: "Attachments/hills-at-sunset.png", to: "A*b/hills.png" }));
    await refused(await send("POST", `/attachment?note=${encodeURIComponent("A|b/Plan")}&name=a.txt`, "seeds"));
    const { etag } = (await (await send("GET", "/config")).json()) as { etag: string };
    await refused(await send("PATCH", "/config", { etag, set: { "journal.folder": "Diary: mine" }, reset: [] }));
    for (const folder of ["Ideas: 2027", "Projects/What?", "Ideas #1", "A*b", "A|b"]) expect(await exists(folder)).toBe(false);
  });

  test("already there are used, in any case, and take new folders with other names", async () => {
    await mkdir(join(notes, "Ideas: 2027"));
    expect((await save("ideas: 2027/Plan")).status).toBe(200);
    expect(await exists("Ideas: 2027/Plan.md")).toBe(true);
    expect((await save("Ideas: 2027/Garden/Plan")).status).toBe(200);
    await refused(await save("Ideas: 2027/Garden?/Plan"));
    expect((await rename("Welcome", "Ideas: 2027/Welcome")).status).toBe(200);
    const { etag } = (await (await send("GET", "/config")).json()) as { etag: string };
    expect((await send("PATCH", "/config", { etag, set: { "journal.folder": "Ideas: 2027" }, reset: [] })).status).toBe(200);
  });
});

describe("renaming", () => {
  test("a journal entry stays while the journal is on; other notes in its folder do not", async () => {
    await mkdir(join(notes, "Diary"), { recursive: true });
    await writeFile(join(notes, "Diary/2026-12-01.md"), "Snow.\n");
    await writeFile(join(notes, "Diary/2026-12-02.md"), "Rain.\n");
    await writeFile(join(notes, "Diary/Ideas.md"), "Skis.\n");
    await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: Diary\n");
    for (const to of ["Diary/First snow", "Diary/2026-12-03", "Archive/2026-12-01"]) {
      const res = await rename("Diary/2026-12-01", to);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "journal_entry" });
    }
    expect(await exists("Diary/2026-12-01.md")).toBe(true);
    expect((await rename("Diary/Ideas", "Diary/Winter ideas")).status).toBe(200);
    await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder:\n");
    expect((await rename("Diary/2026-12-02", "Diary/Rain")).status).toBe(200);
  });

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
    expect(await read("Welcome")).toContain("* [[Vegetable garden]]: a project note");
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
    expect(await read("Welcome")).toContain("* [[Garden plan]]: a project note");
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
    expect(await read("welcome")).toStartWith("# Welcome to Helium Notes");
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
    const other = await mkdtemp("/dev/shm/helium-move-").catch(() => null);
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

describe("folders differing only in case: the one there is used, never a second", () => {
  const call = (method: string, url: string, body?: unknown) =>
    api.fetch(
      new Request(`http://helium.test${url}`, {
        method,
        headers: { "Content-Type": typeof body === "string" ? "application/octet-stream" : "application/json", Cookie: cookie },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
      {},
    );
  const folders = async (dir = "") =>
    (await readdir(join(notes, dir), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();

  test("matchFolders: each folder spelt as the one there; an exact name wins; the name itself kept", async () => {
    await mkdir(join(notes, "Shared/Lists"), { recursive: true });
    expect(await matchFolders(notes, "shared/lists/groceries")).toBe("Shared/Lists/groceries");
    expect(await matchFolders(notes, "SHARED/New/deeper/Note")).toBe("Shared/New/deeper/Note");
    expect(await matchFolders(notes, "Other/Note")).toBe("Other/Note");
    expect(await matchFolders(notes, "shared")).toBe("shared"); // A name, not a folder.
    await mkdir(join(notes, "shared"));
    expect(await matchFolders(notes, "shared/Note")).toBe("shared/Note");
    expect(await matchFolders(notes, "sHaReD/Note")).toBe("Shared/Note"); // The first, sorted.
  });

  test("a new note: saved in the folder there, answered with its path, read with either", async () => {
    await mkdir(join(notes, "Shared"));
    const res = await call("PUT", "/api/note?path=shared%2Flists%2FGroceries", { content: "Milk.\n", base: null });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { path: string }).path).toBe("Shared/lists/Groceries");
    expect(await folders()).not.toContain("shared");
    expect(await read("Shared/lists/Groceries")).toBe("Milk.\n");
    expect((await call("GET", "/api/note?path=shared%2Flists%2FGroceries")).status).toBe(200);
    // A second note in "LISTS": the same folder.
    await call("PUT", "/api/note?path=SHARED%2FLISTS%2FBread", { content: "Rye.\n", base: null });
    expect(await folders("Shared")).toEqual(["lists"]);
  });

  test("a note or an attachment moved: into the folder there", async () => {
    const res = await rename("Projects/Ideas", "projects/archive/Ideas");
    expect(((await res.json()) as { path: string }).path).toBe("Projects/archive/Ideas");
    expect(await folders()).not.toContain("projects");
    const moved = await call("POST", "/api/attachment/rename", { path: "Projects/Attachments/seed-list.txt", to: "recipes/seed-list.txt" });
    expect(((await moved.json()) as { path: string }).path).toBe("Recipes/seed-list.txt");
    expect(await exists("Recipes/seed-list.txt")).toBe(true);
    expect(await folders()).not.toContain("recipes");
  });

  test("an attachment for a note typed in another case: in that folder's Attachments", async () => {
    const res = await call("POST", "/api/attachment?note=recipes%2FNew&name=a.txt", "bytes");
    expect(((await res.json()) as { path: string }).path).toBe("Recipes/Attachments/a.txt");
    expect(await folders()).not.toContain("recipes");
  });
});

describe("notes differing only in case: the one there is the same note", () => {
  const put = (path: string, content: string, base: string | null) =>
    api.fetch(
      new Request(`http://helium.test/api/note?path=${encodeURIComponent(path)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ content, base }),
      }),
      {},
    );
  const get = (path: string) =>
    api.fetch(new Request(`http://helium.test/api/note?path=${encodeURIComponent(path)}`, { headers: { Cookie: cookie } }), {});

  test("a new note named as one there in another case is refused as taken, naming that one", async () => {
    const res = await put("projects/garden PLAN", "New.\n", null);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", path: "Projects/Garden plan" });
    expect((await readdir(join(notes, "Projects"))).filter((n) => n.toLowerCase() === "garden plan.md")).toEqual(["Garden plan.md"]);
  });

  test("opened and saved in another case: the note there", async () => {
    const res = await get("projects/garden plan");
    expect(res.status).toBe(200);
    const { version } = (await res.json()) as { version: string };
    const saved = await put("projects/garden plan", "Changed.\n", version);
    expect(((await saved.json()) as { path: string }).path).toBe("Projects/Garden plan");
    expect(await read("Projects/Garden plan")).toBe("Changed.\n");
  });

  test("renamed as another note in another case: refused, naming it", async () => {
    const res = await rename("Projects/Ideas", "Projects/garden PLAN");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "exists", path: "Projects/Garden plan" });
    expect(await exists("Projects/Ideas.md")).toBe(true);
  });

  test("two notes already there differing only in case: each is its own note", async () => {
    await writeFile(join(notes, "Projects/ideas.md"), "Lowercase.\n");
    const upper = await read("Projects/Ideas");
    // Each opens and saves as itself.
    const lower = (await (await get("Projects/ideas")).json()) as { content: string; version: string };
    expect(lower.content).toBe("Lowercase.\n");
    const saved = await put("Projects/ideas", "Lowercase, changed.\n", lower.version);
    expect(((await saved.json()) as { path: string }).path).toBe("Projects/ideas");
    expect(await read("Projects/ideas")).toBe("Lowercase, changed.\n");
    expect(await read("Projects/Ideas")).toBe(upper);
    // Each is renamed as itself; neither may take the other's name.
    expect((await rename("Projects/ideas", "Projects/Ideas")).status).toBe(409);
    expect((await rename("Projects/Ideas", "Projects/ideas")).status).toBe(409);
    const res = await rename("Projects/ideas", "Projects/Small ideas");
    expect(((await res.json()) as { path: string }).path).toBe("Projects/Small ideas");
    expect(await read("Projects/Small ideas")).toBe("Lowercase, changed.\n");
    expect(await read("Projects/Ideas")).toBe(upper);
  });

  test("two new notes created at once in different case: one note, the other refused as taken", async () => {
    const [a, b] = await Promise.all([put("Projects/Seed list", "First.\n", null), put("projects/SEED LIST", "Second.\n", null)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await readdir(join(notes, "Projects"))).filter((n) => n.toLowerCase() === "seed list.md")).toHaveLength(1);
  });

  test("Home by a path in another case: still Home, never deleted", async () => {
    const res = await api.fetch(
      new Request("http://helium.test/api/note?path=home", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ base: noteVersion(await read("Home")) }),
      }),
      {},
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "home" });
    expect(await exists("Home.md")).toBe(true);
  });

  test("a note's own name changed in case only: renamed", async () => {
    const res = await rename("Projects/Ideas", "Projects/IDEAS");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { path: string }).path).toBe("Projects/IDEAS");
    expect((await readdir(join(notes, "Projects"))).filter((n) => n.toLowerCase() === "ideas.md")).toEqual(["IDEAS.md"]);
  });
});

describe("an editor elsewhere still on the old name", () => {
  const put = (path: string, content: string, base: string | null) =>
    api.fetch(
      new Request(`http://helium.test/api/note?path=${encodeURIComponent(path)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ content, base }),
      }),
      {},
    );
  const version = (path: string) => api.fetch(new Request(`http://helium.test/api/note/version?path=${encodeURIComponent(path)}`, { headers: { Cookie: cookie } }), {});

  test("its save is refused, saying where the note went, through later renames too; nothing made at the old name", async () => {
    const base = noteVersion(await read("Projects/Ideas"));
    expect((await rename("Projects/Ideas", "Work/Ideas list")).status).toBe(200);
    let res = await put("projects/ideas", "Mine.\n", base);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "conflict", version: null, content: null, renamed: "Work/Ideas list" });
    expect(await exists("Projects/Ideas.md")).toBe(false);
    // Checking for changes finds it too.
    res = await version("Projects/Ideas");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found", renamed: "Work/Ideas list" });
    // Renamed again: the old name leads to the latest.
    expect((await rename("Work/Ideas list", "Work/Ideas archive")).status).toBe(200);
    expect(await (await version("Projects/Ideas")).json()).toEqual({ error: "not_found", renamed: "Work/Ideas archive" });
  });

  test("a note deleted, or a name taken again, is not followed", async () => {
    const base = noteVersion(await read("Projects/Ideas"));
    expect((await rename("Projects/Ideas", "Work/Ideas list")).status).toBe(200);
    // A new note at the old name: that one is the note there.
    expect((await put("Projects/Ideas", "A new one.\n", null)).status).toBe(200);
    expect(await (await put("Projects/Ideas", "Mine.\n", base)).json()).toMatchObject({ error: "conflict", content: "A new one.\n" });
    expect(await (await version("Projects/Ideas")).json()).toMatchObject({ version: noteVersion("A new one.\n") });
    // Never renamed here: deleted, as before.
    expect(await (await version("Projects/Never here")).json()).toEqual({ error: "not_found" });
  });

  test("renamed back: the old name is the note again", async () => {
    expect((await rename("Projects/Ideas", "Work/Ideas list")).status).toBe(200);
    expect((await rename("Work/Ideas list", "Projects/Ideas")).status).toBe(200);
    expect(await (await version("Work/Ideas list")).json()).toEqual({ error: "not_found", renamed: "Projects/Ideas" });
    expect((await version("Projects/Ideas")).status).toBe(200);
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
        new Request("http://helium.test/api/note/rename", {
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
      new Request("http://helium.test/api/attachment/rename", {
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

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseQuery } from "../shared/query";
import { createApi } from "./api";
import { attachmentName, isNoteName, MAX_ATTACHMENT_BYTES, numberedName } from "./attachments";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { NoteIndex } from "./search-index";
import { storageUsage, totalUsage } from "./usage";
import { ignoreTest } from "./settings";
import { copySamples } from "./test-samples";

describe("attachment names", () => {
  test("only the file's own name, made safe", () => {
    expect(attachmentName("photo.jpg")).toBe("photo.jpg");
    expect(attachmentName("C:\\Users\\me\\scan 1.pdf")).toBe("scan 1.pdf");
    expect(attachmentName("../../etc/passwd")).toBe("passwd");
    expect(attachmentName(".hidden")).toBe("hidden");
    expect(attachmentName("  notes. ")).toBe("notes");
    expect(attachmentName('what?:"<a>|*.png')).toBe("what----a---.png");
    expect(attachmentName("tab\there\u0000.txt")).toBe("tabhere.txt");
    expect(attachmentName("città.jpg")).toBe("città.jpg");
    for (const empty of ["", "...", "/", " "]) expect(attachmentName(empty)).toBeNull();
  });

  test("long names are cut, keeping the extension", () => {
    const name = attachmentName("a".repeat(300) + ".jpeg")!;
    expect(name.length).toBe(120);
    expect(name).toEndWith("a.jpeg");
  });

  test("numbers for a name already taken, and notes recognised", () => {
    expect(numberedName("photo.jpg", 1)).toBe("photo.jpg");
    expect(numberedName("photo.jpg", 2)).toBe("photo 2.jpg");
    expect(numberedName("README", 3)).toBe("README 3");
    expect(numberedName("archive.tar.gz", 2)).toBe("archive.tar 2.gz");
    expect(isNoteName("Plan.md")).toBe(true);
    expect(isNoteName("Plan.MD")).toBe(true);
    expect(isNoteName("Plan.mdx")).toBe(false);
  });
});

let dataDir: string;
let notes: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;
let cookie: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-attach-"));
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

function attach(note: string, name: string, body = "bytes", withCookie = true): Promise<Response> {
  return Promise.resolve(
    api.fetch(
      new Request(`http://helium.test/api/attachment?note=${encodeURIComponent(note)}&name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", ...(withCookie ? { Cookie: cookie } : {}) },
        body,
      }),
      {},
    ),
  );
}

const exists = (path: string) => stat(join(notes, path)).then(() => true, () => false);

describe("attaching", () => {
  test("refused past storage.limit (507, with the size used and the limit); notes are still saved", async () => {
    // Past the smallest limit, 1 MB: a file Helium Notes does not list, counted as the rest.
    await writeFile(join(dataDir, "filler.bin"), new Uint8Array(1024 * 1024));
    const used = totalUsage(await storageUsage(dataDir, ignoreTest([])));
    // A limit just above the size now (config.yaml, the next line, counted too), in KB.
    const limitKb = Math.ceil((used + 200) / 1024) + 1;
    await writeFile(join(dataDir, "config.yaml"), `storage:\n  limit: ${limitKb} KB\n`);
    expect((await attach("Welcome", "small.txt", "x".repeat(10))).status).toBe(201);
    const res = await attach("Welcome", "big.bin", "x".repeat(4096));
    expect(res.status).toBe(507);
    const body = (await res.json()) as { error: string; used: number; limit: number };
    expect(body).toEqual({ error: "storage_full", used: expect.any(Number), limit: limitKb * 1024 });
    expect(body.used + 4096).toBeGreaterThan(body.limit);
    expect(await exists("Attachments/big.bin")).toBe(false);
    // The Storage page is told the limit.
    const storage = await api.fetch(new Request("http://helium.test/api/storage", { headers: { Cookie: cookie } }), {});
    expect(((await storage.json()) as { limit: number }).limit).toBe(limitKb * 1024);
    expect((await readdir(join(notes, "Attachments"))).filter((n) => n.startsWith("."))).toEqual([]);
    // Notes are not limited: saved past it, with their history.
    const save = await api.fetch(
      new Request("http://helium.test/api/note?path=Over%20the%20limit", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ content: "y".repeat(8192), base: null }),
      }),
      {},
    );
    expect(save.status).toBeLessThan(300);
  });

  test("saved in Attachments/ next to the note, and indexed at once", async () => {
    const res = await attach("Recipes/Pasta al pomodoro", "sauce photo.jpg", "JPEG");
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ path: "Recipes/Attachments/sauce photo.jpg", name: "sauce photo.jpg" });
    expect(await readFile(join(notes, "Recipes/Attachments/sauce photo.jpg"), "utf8")).toBe("JPEG");
    const found = index.search(parseQuery("sauce"), 10, new Date());
    expect(found.files.map((f) => f.path)).toEqual(["Recipes/Attachments/sauce photo.jpg"]);
  });

  test("a note at the top: the top attachments folder; a note not created yet works too", async () => {
    expect(await (await attach("Welcome", "a.txt")).json()).toEqual({ path: "Attachments/a.txt", name: "a.txt" });
    expect(await (await attach("new/Not saved yet", "b.txt")).json()).toEqual({ path: "new/Attachments/b.txt", name: "b.txt" });
    expect(await exists("new/Attachments/b.txt")).toBe(true);
  });

  test("a name already taken gets a number; nothing is overwritten", async () => {
    // samples/notes/Projects/Attachments/seedlings.png exists.
    const res = await attach("Projects/Ideas", "seedlings.png", "new");
    expect(await res.json()).toEqual({ path: "Projects/Attachments/seedlings 2.png", name: "seedlings 2.png" });
    expect(await readFile(join(notes, "Projects/Attachments/seedlings.png"), "utf8")).not.toBe("new");
    const [a, b] = await Promise.all([attach("Projects/Ideas", "image.jpg", "1"), attach("Projects/Ideas", "image.jpg", "2")]);
    const names = [((await a.json()) as { name: string }).name, ((await b.json()) as { name: string }).name].sort();
    expect(names).toEqual(["image 2.jpg", "image.jpg"]);
  });

  test("an attachments folder already there with a lowercase name is used, not a second one", async () => {
    await mkdir(join(notes, "Old/attachments"), { recursive: true });
    expect(await (await attach("Old/Note", "a.txt")).json()).toEqual({ path: "Old/attachments/a.txt", name: "a.txt" });
    expect(await readdir(join(notes, "Old"))).toEqual(["attachments"]);
  });

  test("no temporary file is left behind", async () => {
    await attach("Welcome", "a.txt");
    expect((await readdir(notes)).filter((n) => n.startsWith("."))).toEqual([]);
    expect((await readdir(join(notes, "Attachments"))).filter((n) => n.startsWith("."))).toEqual([]);
  });

  test("the bytes are written in the Attachments folder itself, so it can be on another mount", async () => {
    // A `Shared` folder mounted into several containers: a rename across mounts fails (EXDEV).
    // A notes folder that cannot be written stands in for the other mount.
    await mkdir(join(notes, "Shared/Attachments"), { recursive: true });
    await chmod(notes, 0o555);
    try {
      const res = await attach("Shared/Groceries", "list.jpg", "JPEG");
      expect(res.status).toBe(201);
      expect(await readFile(join(notes, "Shared/Attachments/list.jpg"), "utf8")).toBe("JPEG");
    } finally {
      await chmod(notes, 0o755);
    }
  });

  test("a failed upload leaves no folder it created behind", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("part"));
        controller.error(new Error("connection lost"));
      },
    });
    const res = await api.fetch(
      new Request("http://helium.test/api/attachment?note=Fresh/Note&name=a.txt", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/octet-stream" },
        body,
        duplex: "half",
      } as RequestInit),
      {},
    );
    expect(res.status).toBe(400);
    expect(await exists("Fresh")).toBe(false);
  });
});

describe("refused", () => {
  test("names that are not usable, and notes", async () => {
    expect((await attach("Welcome", "...")).status).toBe(400);
    const res = await attach("Welcome", "Other note.md");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "note_file" });
  });

  test("note paths outside the notes folder or hidden", async () => {
    for (const note of ["", "../outside", "a/../../b", ".git/x", "/abs"]) {
      expect((await attach(note, "a.txt")).status).toBe(400);
    }
    expect(await exists("../outside")).toBe(false);
  });

  test("never out of the notes folder, through a symbolic link", async () => {
    const outside = join(dataDir, "outside");
    await mkdir(outside);
    await symlink(outside, join(notes, "linked"));
    expect((await attach("linked/Note", "a.txt")).status).toBe(400);
    expect(await readdir(outside)).toEqual([]);
  });

  test("too large", async () => {
    const res = await api.fetch(
      new Request("http://helium.test/api/attachment?note=Welcome&name=big.bin", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Length": String(MAX_ATTACHMENT_BYTES + 1) },
        body: "x",
      }),
      {},
    );
    expect(res.status).toBe(413);
    expect(await exists("Attachments/big.bin")).toBe(false);
  });

  test("no session", async () => {
    expect((await attach("Welcome", "a.txt", "x", false)).status).toBe(401);
    expect(await exists("Attachments/a.txt")).toBe(false);
  });
});

interface Listed {
  path: string;
  name: string;
  folder: string;
  size: number;
  modified: number;
  usedIn: { path: string; name: string; folder: string }[];
}

function call(method: string, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    api.fetch(
      new Request(`http://helium.test${path}`, {
        method,
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      {},
    ),
  );
}

const list = async () => ((await (await call("GET", "/api/attachments")).json()) as { files: Listed[] }).files;
const move = (path: string, to: string) => call("POST", "/api/attachment/rename", { path, to });
const note = (path: string) => readFile(join(notes, path + ".md"), "utf8");

describe("the attachment manager's list", () => {
  test("every file that is not a note, with its size and the notes using it; unused ones too", async () => {
    await mkdir(join(notes, "Work/Attachments"), { recursive: true });
    await Bun.write(join(notes, "Work/Attachments/old.pdf"), "PDF!");
    const files = await list();
    expect(files.map((f) => f.path)).toEqual([
      "Attachments/hills-at-sunset.png",
      "Projects/Attachments/garden-layout.svg",
      "Projects/Attachments/seed-list.txt",
      "Projects/Attachments/seedlings.png",
      "Work/Attachments/old.pdf",
    ]);
    const seeds = files.find((f) => f.name === "seed-list.txt")!;
    expect(seeds.folder).toBe("Projects/Attachments");
    expect(seeds.usedIn.map((n) => n.path)).toEqual(["Markdown showcase", "Projects/Garden plan"]);
    const old = files.find((f) => f.name === "old.pdf")!;
    expect(old).toMatchObject({ size: 4, usedIn: [] });
    expect(old.modified).toBeGreaterThan(0);
  });
});

describe("uploading a missing file", () => {
  const put = (path: string, body = "bytes", withCookie = true) =>
    api.fetch(
      new Request(`http://helium.test/api/attachment?path=${encodeURIComponent(path)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", ...(withCookie ? { Cookie: cookie } : {}) },
        body,
      }),
      {},
    );
  const missing = async () => ((await (await call("GET", "/api/attachments")).json()) as { missing: { path: string }[] }).missing.map((f) => f.path);

  test("at the path the notes link to, its folders created: no longer missing", async () => {
    await Bun.write(join(notes, "Work/Trip.md"), "![Map](Maps/2026/route.png)\n");
    expect(await missing()).toEqual(["Work/Maps/2026/route.png"]);
    const res = await put("Work/Maps/2026/route.png");
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ path: "Work/Maps/2026/route.png", updated: [] });
    expect(await readFile(join(notes, "Work/Maps/2026/route.png"), "utf8")).toBe("bytes");
    expect(await missing()).toEqual([]);
  });

  test("an embed by name finds it", async () => {
    await Bun.write(join(notes, "Work/Trip.md"), "![[route.png]]\n");
    expect(await missing()).toEqual(["route.png"]);
    expect((await put("route.png")).status).toBe(201);
    expect(await missing()).toEqual([]);
  });

  test("a folder there in another case is used, and the links follow", async () => {
    await Bun.write(join(notes, "Projects/Trip.md"), "![Map](attachments/route.png) `attachments/route.png`\n");
    const res = await put("Projects/attachments/route.png");
    expect(await res.json()).toEqual({ path: "Projects/Attachments/route.png", updated: ["Projects/Trip"] });
    expect(await note("Projects/Trip")).toBe("![Map](Attachments/route.png) `attachments/route.png`\n");
    expect(await missing()).toEqual([]);
  });

  test("refused: a file there, a note, unsafe paths, no session", async () => {
    const before = await readFile(join(notes, "Projects/Attachments/seed-list.txt"), "utf8");
    const taken = await put("Projects/Attachments/seed-list.txt");
    expect([taken.status, await taken.json()]).toEqual([409, { error: "exists" }]);
    expect(await readFile(join(notes, "Projects/Attachments/seed-list.txt"), "utf8")).toBe(before);
    expect(await (await put("Projects/New.md")).json()).toEqual({ error: "note_file" });
    for (const path of ["", "/a.png", "../a.png", ".hidden.png", "what?.png"]) expect((await put(path)).status).toBe(400);
    expect((await put("a.png", "x", false)).status).toBe(401);
    expect(await exists("a.png")).toBe(false);
  });
});

describe("renaming and moving attachments", () => {
  test("in its folder: the links in every note follow", async () => {
    const res = await move("Projects/Attachments/seed-list.txt", "Projects/Attachments/seeds 2027.txt");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "Projects/Attachments/seeds 2027.txt", updated: ["Markdown showcase", "Projects/Garden plan"] });
    expect(await exists("Projects/Attachments/seed-list.txt")).toBe(false);
    expect(await note("Projects/Garden plan")).toContain("[seed-list.txt](Attachments/seeds%202027.txt)");
    expect(await note("Markdown showcase")).toContain("[seed list](Projects/Attachments/seeds%202027.txt)");
    expect((await list()).find((f) => f.name === "seeds 2027.txt")!.usedIn.length).toBe(2);
  });

  test("to another folder: links follow, and the folder left empty goes", async () => {
    const res = await move("Attachments/hills-at-sunset.png", "photos/2026/hills.png");
    expect(await res.json()).toEqual({ path: "photos/2026/hills.png", updated: ["Welcome"] });
    expect(await note("Welcome")).toContain("![Hills at sunset](photos/2026/hills.png)");
    expect(await exists("Attachments")).toBe(false);
  });

  test("a change of case only", async () => {
    const res = await move("Projects/Attachments/seedlings.png", "Projects/Attachments/Seedlings.png");
    expect(res.status).toBe(200);
    expect(await note("Projects/Garden plan")).toContain("(Attachments/Seedlings.png)");
  });

  test("refused: a name taken, a note's name, unsafe names, missing files and notes", async () => {
    expect((await move("Projects/Attachments/seedlings.png", "Projects/Attachments/seed-list.txt")).status).toBe(409);
    expect(await (await move("Projects/Attachments/seedlings.png", "Projects/Seedlings.md")).json()).toEqual({ error: "note_file" });
    for (const to of ["", "/a.png", "a/../b.png", ".hidden.png", "a/.git/b.png", "what?.png", " a.png", "a\\b.png"]) {
      expect((await move("Projects/Attachments/seedlings.png", to)).status).toBe(400);
    }
    expect((await move("nowhere.png", "somewhere.png")).status).toBe(404);
    expect((await move("Welcome.md", "Welcome.txt")).status).toBe(404);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(true);
    expect(await exists("Welcome.md")).toBe(true);
  });
});

describe("deleting attachments", () => {
  test("the file goes, links to it stay, and the folders left empty go", async () => {
    const res = await call("DELETE", "/api/attachment?path=" + encodeURIComponent("Attachments/hills-at-sunset.png"));
    expect(res.status).toBe(200);
    expect(await exists("Attachments")).toBe(false);
    expect(await note("Welcome")).toContain("(Attachments/hills-at-sunset.png)");
    expect((await list()).map((f) => f.path)).not.toContain("Attachments/hills-at-sunset.png");
  });

  test("never a note, nor anything outside the notes folder", async () => {
    expect((await call("DELETE", "/api/attachment?path=Welcome.md")).status).toBe(404);
    expect((await call("DELETE", "/api/attachment?path=../config.yaml")).status).toBe(404);
    expect((await call("DELETE", "/api/attachment?path=nowhere.png")).status).toBe(404);
    expect(await exists("Welcome.md")).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from "node:fs/promises";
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
  dataDir = await mkdtemp(join(tmpdir(), "markling-attach-"));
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
      new Request(`http://markling.test/api/attachment?note=${encodeURIComponent(note)}&name=${encodeURIComponent(name)}`, {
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
  test("saved in attachments/ next to the note, and indexed at once", async () => {
    const res = await attach("recipes/Pasta al pomodoro", "sauce photo.jpg", "JPEG");
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ path: "recipes/attachments/sauce photo.jpg", name: "sauce photo.jpg" });
    expect(await readFile(join(notes, "recipes/attachments/sauce photo.jpg"), "utf8")).toBe("JPEG");
    const found = index.search(parseQuery("sauce"), 10, new Date());
    expect(found.files.map((f) => f.path)).toEqual(["recipes/attachments/sauce photo.jpg"]);
  });

  test("a note at the top: the top attachments folder; a note not created yet works too", async () => {
    expect(await (await attach("Welcome", "a.txt")).json()).toEqual({ path: "attachments/a.txt", name: "a.txt" });
    expect(await (await attach("new/Not saved yet", "b.txt")).json()).toEqual({ path: "new/attachments/b.txt", name: "b.txt" });
    expect(await exists("new/attachments/b.txt")).toBe(true);
  });

  test("a name already taken gets a number; nothing is overwritten", async () => {
    // samples/notes/projects/attachments/seedlings.png exists.
    const res = await attach("projects/Ideas", "seedlings.png", "new");
    expect(await res.json()).toEqual({ path: "projects/attachments/seedlings 2.png", name: "seedlings 2.png" });
    expect(await readFile(join(notes, "projects/attachments/seedlings.png"), "utf8")).not.toBe("new");
    const [a, b] = await Promise.all([attach("projects/Ideas", "image.jpg", "1"), attach("projects/Ideas", "image.jpg", "2")]);
    const names = [((await a.json()) as { name: string }).name, ((await b.json()) as { name: string }).name].sort();
    expect(names).toEqual(["image 2.jpg", "image.jpg"]);
  });

  test("no temporary file is left behind", async () => {
    await attach("Welcome", "a.txt");
    expect((await readdir(notes)).filter((n) => n.startsWith("."))).toEqual([]);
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
      new Request("http://markling.test/api/attachment?note=Welcome&name=big.bin", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Length": String(MAX_ATTACHMENT_BYTES + 1) },
        body: "x",
      }),
      {},
    );
    expect(res.status).toBe(413);
    expect(await exists("attachments/big.bin")).toBe(false);
  });

  test("no session", async () => {
    expect((await attach("Welcome", "a.txt", "x", false)).status).toBe(401);
    expect(await exists("attachments/a.txt")).toBe(false);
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
      new Request(`http://markling.test${path}`, {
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
    await mkdir(join(notes, "work/attachments"), { recursive: true });
    await Bun.write(join(notes, "work/attachments/old.pdf"), "PDF!");
    const files = await list();
    expect(files.map((f) => f.path)).toEqual([
      "attachments/hills-at-sunset.png",
      "projects/attachments/garden-layout.svg",
      "projects/attachments/seed-list.txt",
      "projects/attachments/seedlings.png",
      "work/attachments/old.pdf",
    ]);
    const seeds = files.find((f) => f.name === "seed-list.txt")!;
    expect(seeds.folder).toBe("projects/attachments");
    expect(seeds.usedIn.map((n) => n.path)).toEqual(["Markdown showcase", "projects/Garden plan"]);
    const old = files.find((f) => f.name === "old.pdf")!;
    expect(old).toMatchObject({ size: 4, usedIn: [] });
    expect(old.modified).toBeGreaterThan(0);
  });
});

describe("renaming and moving attachments", () => {
  test("in its folder: the links in every note follow", async () => {
    const res = await move("projects/attachments/seed-list.txt", "projects/attachments/seeds 2027.txt");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "projects/attachments/seeds 2027.txt", updated: ["Markdown showcase", "projects/Garden plan"] });
    expect(await exists("projects/attachments/seed-list.txt")).toBe(false);
    expect(await note("projects/Garden plan")).toContain("[seed-list.txt](attachments/seeds%202027.txt)");
    expect(await note("Markdown showcase")).toContain("[seed list](projects/attachments/seeds%202027.txt)");
    expect((await list()).find((f) => f.name === "seeds 2027.txt")!.usedIn.length).toBe(2);
  });

  test("to another folder: links follow, and the folder left empty goes", async () => {
    const res = await move("attachments/hills-at-sunset.png", "photos/2026/hills.png");
    expect(await res.json()).toEqual({ path: "photos/2026/hills.png", updated: ["Welcome"] });
    expect(await note("Welcome")).toContain("![Hills at sunset](photos/2026/hills.png)");
    expect(await exists("attachments")).toBe(false);
  });

  test("a change of case only", async () => {
    const res = await move("projects/attachments/seedlings.png", "projects/attachments/Seedlings.png");
    expect(res.status).toBe(200);
    expect(await note("projects/Garden plan")).toContain("(attachments/Seedlings.png)");
  });

  test("refused: a name taken, a note's name, unsafe names, missing files and notes", async () => {
    expect((await move("projects/attachments/seedlings.png", "projects/attachments/seed-list.txt")).status).toBe(409);
    expect(await (await move("projects/attachments/seedlings.png", "projects/Seedlings.md")).json()).toEqual({ error: "note_file" });
    for (const to of ["", "/a.png", "a/../b.png", ".hidden.png", "a/.git/b.png", "what?.png", " a.png", "a\\b.png"]) {
      expect((await move("projects/attachments/seedlings.png", to)).status).toBe(400);
    }
    expect((await move("nowhere.png", "somewhere.png")).status).toBe(404);
    expect((await move("Welcome.md", "Welcome.txt")).status).toBe(404);
    expect(await exists("projects/attachments/seedlings.png")).toBe(true);
    expect(await exists("Welcome.md")).toBe(true);
  });
});

describe("deleting attachments", () => {
  test("the file goes, links to it stay, and the folders left empty go", async () => {
    const res = await call("DELETE", "/api/attachment?path=" + encodeURIComponent("attachments/hills-at-sunset.png"));
    expect(res.status).toBe(200);
    expect(await exists("attachments")).toBe(false);
    expect(await note("Welcome")).toContain("(attachments/hills-at-sunset.png)");
    expect((await list()).map((f) => f.path)).not.toContain("attachments/hills-at-sunset.png");
  });

  test("never a note, nor anything outside the notes folder", async () => {
    expect((await call("DELETE", "/api/attachment?path=Welcome.md")).status).toBe(404);
    expect((await call("DELETE", "/api/attachment?path=../config.yaml")).status).toBe(404);
    expect((await call("DELETE", "/api/attachment?path=nowhere.png")).status).toBe(404);
    expect(await exists("Welcome.md")).toBe(true);
  });
});

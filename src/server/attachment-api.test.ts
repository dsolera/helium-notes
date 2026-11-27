import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseQuery } from "../shared/query";
import { createApi } from "./api";
import { attachmentName, isNoteName, MAX_ATTACHMENT_BYTES, numberedName } from "./attachments";
import { Auth } from "./auth/auth";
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
  auth = await Auth.open({ dataDir, log: () => {} });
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

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DEFAULT_MAPS_URL, DEFAULT_TILES_CREDIT, DEFAULT_TILES_URL } from "../shared/location";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { NoteIndex } from "./search-index";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { moveTarget, noteVersion } from "./note-files";
import { BLANK_TEMPLATE, journalTemplate } from "./templates";
import { localDate } from "../shared/values";
import { copySamples } from "./test-samples";

const OUTSIDE = "HELIUM-OUTSIDE-NOTES-41c2";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;
let cookie: string;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-notes-"));
  const notes = join(dataDir, "notes");
  await copySamples(notes);
  // Things that exist in the data folder but must never be reachable as notes or files.
  await writeFile(join(dataDir, "config.yaml"), `# ${OUTSIDE}\n`);
  await mkdir(join(notes, ".git"));
  await writeFile(join(notes, ".git", "config"), `${OUTSIDE}\n`);
  await writeFile(join(notes, ".hidden.md"), `${OUTSIDE}\n`);
  await symlink(join(dataDir, "config.yaml"), join(notes, "escape.md"));
  // Ignored by default (config.yaml has no ignore option): Synology's thumbnail folders.
  await mkdir(join(notes, "Projects", "@eaDir", "Ideas.md"), { recursive: true });
  await writeFile(join(notes, "Projects", "@eaDir", "Ideas.md", "SYNOFILE_THUMB_M.jpg"), `${OUTSIDE}\n`);
  await writeFile(join(notes, "Projects", "@eaDir", "Thumbs.md"), `${OUTSIDE}\n`);
  await mkdir(join(notes, "#recycle"));
  await writeFile(join(notes, "#recycle", "Deleted.md"), `${OUTSIDE}\n`);
  await symlink(dataDir, join(notes, "escape-dir"));
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  cookie = `${SESSION_COOKIE}=${auth.sessions.create("test", false).token}`;
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
  api = createApi(config, auth, index);
});

afterAll(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

function get(path: string, withSession = true): Promise<Response> {
  return Promise.resolve(
    api.fetch(new Request(`http://helium.test${path}`, { headers: withSession ? { Cookie: cookie } : {} }), {}),
  );
}

function put(path: string, body: unknown, withSession = true): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (withSession) headers.Cookie = cookie;
  return Promise.resolve(
    api.fetch(
      new Request(`http://helium.test/api/note?path=${encodeURIComponent(path)}`, {
        method: "PUT",
        headers,
        body: JSON.stringify(body),
      }),
      {},
    ),
  );
}

async function read(path: string): Promise<{ content: string; version: string }> {
  return (await (await get(`/api/note?path=${encodeURIComponent(path)}`)).json()) as { content: string; version: string };
}

const q = (path: string) => encodeURIComponent(path);

describe("notes", () => {
  test("lists every note in every folder, without hidden files, attachments or links outside", async () => {
    const res = await get("/api/notes");
    expect(res.status).toBe(200);
    const { notes } = (await res.json()) as { notes: { path: string; modified: number }[] };
    expect(notes.map((n) => n.path)).toEqual([
      "Dashboard",
      "Home",
      "Journal/2026-11-24",
      "Journal/2026-11-25",
      "Markdown showcase",
      "Projects/Garden plan",
      "Projects/Ideas",
      "Recipes/Pasta al pomodoro",
      "Welcome",
      "Work/Ideas",
    ]);
    expect(notes.every((n) => n.modified > 0)).toBe(true);
  });

  test("reads a note in a subfolder", async () => {
    const res = await get(`/api/note?path=${q("Projects/Garden plan")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const note = (await res.json()) as { path: string; content: string; modified: number };
    expect(note.path).toBe("Projects/Garden plan");
    expect(note.content).toStartWith("# Garden plan\n");
    // When the file last changed, for "Last changed" under the note.
    expect(note.modified).toBe((await stat(join(dataDir, "notes", "Projects", "Garden plan.md"))).mtimeMs);
  });

  test("reads several notes at once, leaving out those not there and paths outside", async () => {
    const post = (body: unknown) =>
      api.fetch(
        new Request("http://helium.test/api/notes/contents", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        {},
      );
    const res = await post({ paths: ["Projects/Garden plan", "Missing", "escape", "../config", ".hidden"] });
    expect(res.status).toBe(200);
    const { notes } = (await res.json()) as { notes: { path: string; content: string; version: string; modified: number }[] };
    expect(notes.map((n) => n.path)).toEqual(["Projects/Garden plan"]);
    expect(notes[0]!.content).toStartWith("# Garden plan\n");
    expect(notes[0]!.version).toBe(noteVersion(notes[0]!.content));
    expect(notes[0]!.modified).toBe((await stat(join(dataDir, "notes", "Projects", "Garden plan.md"))).mtimeMs);
    expect(JSON.stringify(notes)).not.toContain(OUTSIDE);
    expect((await post({ paths: "Home" })).status).toBe(400);
    expect((await post({ paths: [1] })).status).toBe(400);
    expect((await post({ paths: Array.from({ length: 201 }, () => "Home") })).status).toBe(400);
  });

  test("a missing note is 404", async () => {
    expect((await get(`/api/note?path=${q("Reading list")}`)).status).toBe(404);
    expect((await get("/api/note")).status).toBe(404);
  });
});

describe("saving", () => {
  test("a new note may be given a modification time (a dropped file's); a save over one may not", async () => {
    const when = Date.UTC(2021, 4, 6, 7, 8, 9, 500);
    const res = await put("Dropped/From file", { content: "# From a file\n", base: null, modified: when });
    expect(res.status).toBe(200);
    const file = join(dataDir, "notes", "Dropped", "From file.md");
    expect((await stat(file)).mtimeMs).toBe(when);
    expect(((await res.json()) as { modified: number }).modified).toBe(when);
    const { version } = await read("Dropped/From file");
    await put("Dropped/From file", { content: "# Changed\n", base: version, modified: when });
    expect((await stat(file)).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
    // A time no file system should get: ignored, the note dated now.
    await put("Dropped/Future", { content: "x", base: null, modified: Date.now() + 10 * 86_400_000 });
    expect((await stat(join(dataDir, "notes", "Dropped", "Future.md"))).mtimeMs).toBeLessThanOrEqual(Date.now());
  });

  test("saves a note when it has not changed since it was read", async () => {
    const before = await read("Projects/Ideas");
    expect(before.version).toBe(noteVersion(before.content));
    const content = before.content + "- Compost bin\n";
    const res = await put("Projects/Ideas", { content, base: before.version });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { version: string; modified: number };
    expect(saved.version).toBe(noteVersion(content));
    expect(await readFile(join(dataDir, "notes", "Projects", "Ideas.md"), "utf8")).toBe(content);
    expect(saved.modified).toBe((await stat(join(dataDir, "notes", "Projects", "Ideas.md"))).mtimeMs);
  });

  test("refuses to overwrite a note changed elsewhere, and returns the current version", async () => {
    const before = await read("Work/Ideas");
    const file = join(dataDir, "notes", "Work", "Ideas.md");
    await writeFile(file, "changed in another editor\n");
    const res = await put("Work/Ideas", { content: "mine\n", base: before.version });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { version: string; content: string };
    expect(body.content).toBe("changed in another editor\n");
    expect(body.version).toBe(noteVersion(body.content));
    expect(await readFile(file, "utf8")).toBe("changed in another editor\n");
    // Saving again from the version just seen goes through.
    expect((await put("Work/Ideas", { content: "mine\n", base: body.version })).status).toBe(200);
  });

  test("keeps CRLF line endings and the file's permissions", async () => {
    const file = join(dataDir, "notes", "Recipes", "Pasta al pomodoro.md");
    const { chmod } = await import("node:fs/promises");
    await chmod(file, 0o640);
    const before = await read("Recipes/Pasta al pomodoro");
    const content = "# Pasta\r\n\r\nWith CRLF.\r\n";
    expect((await put("Recipes/Pasta al pomodoro", { content, base: before.version })).status).toBe(200);
    expect(await readFile(file, "utf8")).toBe(content);
    expect((await stat(file)).mode & 0o777).toBe(0o640);
  });

  test("creates a new note, in new folders too, but not over an existing one", async () => {
    expect((await put("books/fiction/Reading list", { content: "# Reading list\n", base: null })).status).toBe(200);
    expect(await readFile(join(dataDir, "notes", "books", "fiction", "Reading list.md"), "utf8")).toBe("# Reading list\n");
    const res = await put("Welcome", { content: "replaced\n", base: null });
    expect(res.status).toBe(409);
    expect(await readFile(join(dataDir, "notes", "Welcome.md"), "utf8")).toStartWith("# Welcome");
  });

  test("a note deleted elsewhere is a conflict, with no current version", async () => {
    await writeFile(join(dataDir, "notes", "Temp.md"), "temp\n");
    const before = await read("Temp");
    await rm(join(dataDir, "notes", "Temp.md"));
    const res = await put("Temp", { content: "mine\n", base: before.version });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { version: string | null }).version).toBeNull();
  });

  test("parallel saves from the same version: one wins, the other is a conflict", async () => {
    const before = await read("Markdown showcase");
    const results = await Promise.all(
      ["a\n", "b\n", "c\n"].map((content) => put("Markdown showcase", { content, base: before.version })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  test("leaves no temporary files behind", async () => {
    // Not recursive: the test data has a symbolic link loop on purpose.
    for (const dir of ["", "Projects", "Work", "Recipes", "books/fiction"]) {
      const names = await readdir(join(dataDir, "notes", dir));
      expect(names.filter((f) => f.includes(".helium-"))).toEqual([]);
    }
  });

  test.each(["../outside", ".hidden-new", "escape-dir/new", "a//b", "Projects/.git/x", ""])("refuses to write %p", async (path) => {
    const res = await put(path, { content: "x\n", base: null });
    expect(res.status).toBe(400);
    expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toContain(OUTSIDE);
    expect(await stat(join(dataDir, "outside.md")).catch(() => null)).toBeNull();
    expect(await stat(join(dataDir, "new.md")).catch(() => null)).toBeNull();
  });

  test("refuses bad bodies and notes that are too large", async () => {
    expect((await put("New", { content: 1, base: null })).status).toBe(400);
    expect((await put("New", { content: "x" })).status).toBe(400);
    expect((await put("New", { content: "x".repeat(5 * 1024 * 1024 + 1), base: null })).status).toBe(413);
  });

  test("refuses to save without a session", async () => {
    expect((await put("Welcome", { content: "x", base: null }, false)).status).toBe(401);
  });
});

describe("checklists (POST /api/note/list)", () => {
  function post(path: string, body: unknown, withSession = true): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (withSession) headers.Cookie = cookie;
    return Promise.resolve(api.fetch(new Request(`http://helium.test/api/note/list?path=${q(path)}`, { method: "POST", headers, body: JSON.stringify(body) }), {}));
  }
  const LIST = "# Groceries\n\n## Food [list: checklist]\n\n- [ ] Milk\n- [x] Bread\n";

  test("ticks, adds and removes items on the note as it is, without a version", async () => {
    await writeFile(join(dataDir, "notes", "Groceries.md"), LIST);
    let res = await post("Groceries", { block: 0, op: "check", item: 0, text: "Milk" });
    expect(res.status).toBe(200);
    let body = (await res.json()) as { content: string; version: string };
    expect(body.content).toBe(LIST.replace("- [ ] Milk", "- [x] Milk"));
    expect(body.version).toBe(noteVersion(body.content));
    expect(await readFile(join(dataDir, "notes", "Groceries.md"), "utf8")).toBe(body.content);
    // Changed elsewhere meanwhile: the change is still made, on the file as it is.
    await writeFile(join(dataDir, "notes", "Groceries.md"), `Shopping on Saturday\n${body.content}`);
    res = await post("groceries", { block: 0, op: "add", text: "Eggs" });
    body = (await res.json()) as { content: string; version: string };
    expect(body.content).toBe(`Shopping on Saturday\n${LIST.replace("- [ ] Milk", "- [x] Milk").replace("- [x] Bread\n", "- [x] Bread\n- [ ] Eggs\n")}`);
    res = await post("Groceries", { block: 0, op: "clear" });
    expect(((await res.json()) as { removed: unknown }).removed).toEqual([{ at: 0, line: "- [x] Milk" }, { at: 1, line: "- [x] Bread", joined: true }]);
    expect(await readFile(join(dataDir, "notes", "Groceries.md"), "utf8")).toBe("Shopping on Saturday\n# Groceries\n\n## Food [list: checklist]\n\n- [ ] Eggs\n");
    // Its words are found; it has no tasks.
    const found = (await (await get("/api/search?q=eggs")).json()) as { results: { path: string; line: number }[]; tasks: unknown[] };
    expect(found.results.map((n) => [n.path, n.line])).toEqual([["Groceries", 5]]);
    expect(found.tasks).toEqual([]);
  });

  test("changes several at once, each with an id made once; an item gone changes nothing", async () => {
    await writeFile(join(dataDir, "notes", "Groceries.md"), LIST);
    const ops = [
      { id: "aaaaaaaa-1", block: 0, head: "## Food [list: checklist]", op: "add", text: "Eggs" },
      { id: "aaaaaaaa-2", block: 0, head: "## Food [list: checklist]", op: "check", item: 0, text: "Milk" },
      { id: "aaaaaaaa-3", block: 0, head: "## Food [list: checklist]", op: "check", item: 0, text: "Cheese" },
      { id: "aaaaaaaa-4", block: 0, head: "## Food [list: checklist]", op: "remove", item: 1, text: "Bread" },
    ];
    let res = await post("Groceries", { edit: "list-test", ops });
    expect(res.status).toBe(200);
    let body = (await res.json()) as { content: string; results: { id: string; status: string }[] };
    const after = "# Groceries\n\n## Food [list: checklist]\n\n- [x] Milk\n- [ ] Eggs\n";
    expect(body.content).toBe(after);
    expect(body.results.map((r) => r.status)).toEqual(["applied", "applied", "gone", "applied"]);
    // Sent again (the answer lost): made once. Another Bread added meanwhile is not removed.
    await writeFile(join(dataDir, "notes", "Groceries.md"), after.replace("- [ ] Eggs", "- [ ] Eggs\n- [ ] Bread"));
    res = await post("Groceries", { edit: "list-test", ops });
    body = (await res.json()) as typeof body;
    expect(body.results.map((r) => r.status)).toEqual(["duplicate", "duplicate", "duplicate", "duplicate"]);
    expect(body.content).toBe(after.replace("- [ ] Eggs", "- [ ] Eggs\n- [ ] Bread"));
    // One change with an id answers as made the second time too.
    const one = { id: "bbbbbbbb-1", block: 0, op: "uncheck", item: 0, text: "Milk" };
    expect(((await (await post("Groceries", one)).json()) as { duplicate?: boolean }).duplicate).toBeUndefined();
    expect(((await (await post("Groceries", one)).json()) as { duplicate?: boolean }).duplicate).toBe(true);
    // Remembered in the data folder, not in the index.
    expect(Object.keys(JSON.parse(await readFile(join(dataDir, ".list-ops.json"), "utf8")))).toContain("aaaaaaaa-4");
    // Several need an id each, and at least one change.
    expect((await post("Groceries", { ops: [{ block: 0, op: "clear" }] })).status).toBe(400);
    expect((await post("Groceries", { ops: [] })).status).toBe(400);
    expect((await post("Groceries", { ops: [{ id: "x", block: 0, op: "clear" }] })).status).toBe(400);
    expect((await post("Nowhere", { ops })).status).toBe(404);
  });

  test("an item gone changes nothing; refuses a block or note not there, bad bodies, and no session", async () => {
    await writeFile(join(dataDir, "notes", "Groceries.md"), LIST);
    const gone = await post("Groceries", { block: 0, op: "check", item: 0, text: "Cheese" });
    expect(gone.status).toBe(200);
    expect(await gone.json()).toMatchObject({ content: LIST, gone: true });
    expect((await post("Groceries", { block: 1, op: "clear" })).status).toBe(404);
    expect((await post("Nowhere", { block: 0, op: "clear" })).status).toBe(404);
    expect((await post("Groceries", { block: 0, op: "add", text: " " })).status).toBe(400);
    expect((await post("Groceries", { block: -1, op: "clear" })).status).toBe(400);
    expect((await post("Groceries", { op: "clear" })).status).toBe(400);
    expect((await post("Groceries", { block: 0, op: "clear" }, false)).status).toBe(401);
    expect((await post("../outside", { block: 0, op: "clear" })).status).toBe(404);
    expect(await readFile(join(dataDir, "notes", "Groceries.md"), "utf8")).toBe(LIST);
  });
});

describe("files", () => {
  test("serves an attachment with its type and protective headers", async () => {
    const res = await get(`/api/file?path=${q("Projects/Attachments/seedlings.png")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toStartWith("sandbox;");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  test("an SVG cannot run scripts when opened on its own", async () => {
    const res = await get(`/api/file?path=${q("Projects/Attachments/garden-layout.svg")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toStartWith("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});

describe("ignored files (ignore in config.yaml, @eaDir and #recycle by default)", () => {
  test("are not listed, indexed or found by search", async () => {
    const { notes, files } = (await (await get("/api/notes")).json()) as { notes: { path: string }[]; files: string[] };
    expect([...notes.map((n) => n.path), ...files].filter((p) => /@eaDir|#recycle/.test(p))).toEqual([]);
    expect(index.allPaths().filter((p) => /@eaDir|#recycle/.test(p))).toEqual([]);
  });

  test("a note cannot be created in an ignored folder", async () => {
    const res = await put("Projects/@eaDir/New", { content: "x", base: null });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_path" });
  });
});

describe("paths outside the notes folder or hidden", () => {
  const attempts = [
    "../config.yaml",
    "Projects/../../config.yaml",
    "./Welcome.md",
    "/etc/passwd",
    "//etc/passwd",
    "Projects//Ideas.md",
    "Projects\\..\\..\\config.yaml",
    ".git/config",
    ".hidden.md",
    "Projects/@eaDir/Ideas.md/SYNOFILE_THUMB_M.jpg",
    "Projects/@eaDir/Thumbs.md",
    "#recycle/Deleted.md",
    "escape.md",
    "escape-dir/config.yaml",
    "Welcome.md\0.png",
    "Projects",
    "",
  ];

  test.each(attempts)("file %p is refused", async (path) => {
    const res = await get(`/api/file?path=${q(path)}`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(OUTSIDE);
  });

  test.each(["../config", ".hidden", "Projects/@eaDir/Thumbs", "#recycle/Deleted", "escape", "escape-dir/config", "../../etc/passwd"])("note %p is refused", async (path) => {
    const res = await get(`/api/note?path=${q(path)}`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(OUTSIDE);
  });
});

describe("templates", () => {
  test("listed by name; a filled template, the default one (Default.md when there is one), or the blank one", async () => {
    const list = async () => ((await (await get("/api/templates")).json()) as { templates: string[] }).templates;
    const content = async (query: string) => {
      const res = await get(`/api/template?${query}`);
      expect(res.status).toBe(200);
      return ((await res.json()) as { content: string }).content;
    };
    expect(await list()).toEqual([]);
    expect(await content(`title=${q("Plan")}`)).toBe("## Plan\n\n");
    const dir = join(dataDir, "templates");
    await mkdir(dir, { recursive: true });
    try {
      await writeFile(join(dir, "Meeting.md"), "# {{title}}\n\n#meeting\n");
      // Their text unfilled, kept by the app to create notes offline.
      const kept = (await (await get("/api/templates?content=1")).json()) as { contents: { templates: Record<string, string>; default: string; journal: string; blank: string } };
      expect(kept.contents.templates).toEqual({ Meeting: "# {{title}}\n\n#meeting\n" });
      expect(kept.contents.default).toBe(BLANK_TEMPLATE);
      expect(kept.contents.blank).toBe(BLANK_TEMPLATE);
      expect(kept.contents.journal).toBe(journalTemplate());
      expect(await (await get("/api/templates")).json()).not.toHaveProperty("contents");
      await writeFile(join(dir, "Default.md"), "# {{title}}\n\n#inbox\n");
      expect(await list()).toEqual(["Default", "Meeting"]);
      expect(await content(`name=Meeting&title=${q("Team sync")}`)).toBe("# Team sync\n\n#meeting\n");
      expect(await content(`title=${q("Plan")}`)).toBe("# Plan\n\n#inbox\n");
      expect(await content(`name=Default&title=${q("Plan")}`)).toBe("# Plan\n\n#inbox\n");
      expect(await content(`blank=1&title=${q("Plan")}`)).toBe("## Plan\n\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    for (const name of ["Nowhere", "../config", ".hidden"]) expect((await get(`/api/template?name=${q(name)}`)).status).toBe(404);
  });
});

describe("managing templates", () => {
  const dir = () => join(dataDir, "templates");
  const send = (method: string, path: string, body: unknown) =>
    Promise.resolve(
      api.fetch(
        new Request(`http://helium.test${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) }),
        {},
      ),
    );
  const source = async (name: string) =>
    (await (await get(`/api/template/source?name=${q(name)}`)).json()) as { content: string; version: string | null; builtIn: string | null };
  const save = (name: string, content: string, base: string | null) => send("PUT", `/api/template/source?name=${q(name)}`, { content, base });
  const items = async () =>
    ((await (await get("/api/templates")).json()) as { items: { name: string; fixed: boolean; exists: boolean; firstLine: string }[] }).items;
  const files = async () => (await readdir(dir()).catch(() => [])).sort();
  const withTemplates = async (body: () => Promise<void>) => {
    await mkdir(dir(), { recursive: true });
    try {
      await body();
    } finally {
      await rm(dir(), { recursive: true, force: true });
    }
  };

  test("Default and Journal are always listed first, built-in without their file", () =>
    withTemplates(async () => {
      await writeFile(join(dir(), "Meeting.md"), "\n# {{title}}\n");
      await writeFile(join(dir(), "Agenda.md"), "{{folder: Work}}\n");
      expect(await items()).toEqual([
        { name: "Default", fixed: true, exists: false, firstLine: "## {{title}}" },
        { name: "Journal", fixed: true, exists: false, firstLine: "## {{weekday}} {{date}}" },
        { name: "Agenda", fixed: false, exists: true, firstLine: "" },
        { name: "Meeting", fixed: false, exists: true, firstLine: "# {{title}}" },
      ]);
      expect(await source("Default")).toEqual({ content: BLANK_TEMPLATE, version: null, builtIn: BLANK_TEMPLATE });
      expect(await source("Meeting")).toEqual({ content: "\n# {{title}}\n", version: noteVersion("\n# {{title}}\n"), builtIn: null });
      expect((await get(`/api/template/source?name=Nowhere`)).status).toBe(404);
    }));

  test("saved as notes are: created with no base, refused when changed since", () =>
    withTemplates(async () => {
      let res = await save("Meeting", "# {{title}}\n", null);
      expect(res.status).toBe(200);
      const { version } = (await res.json()) as { version: string };
      expect(await readFile(join(dir(), "Meeting.md"), "utf8")).toBe("# {{title}}\n");
      // A new one with a name taken, in any case.
      expect((await save("Meeting", "x", null)).status).toBe(409);
      expect((await save("meeting", "x", null)).status).toBe(409);
      expect((await save("Meeting", "# {{title}}\n\n#meeting\n", version)).status).toBe(200);
      res = await save("Meeting", "lost", version);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "conflict", version: noteVersion("# {{title}}\n\n#meeting\n"), content: "# {{title}}\n\n#meeting\n" });
      // Default without its file: written by a save with no base.
      expect((await save("Default", "# {{title}}\n\n#inbox\n", null)).status).toBe(200);
      expect(await files()).toEqual(["Default.md", "Meeting.md"]);
      expect((await save("default", "x", null)).status).toBe(400);
      expect((await save("JOURNAL", "x", null)).status).toBe(400);
      for (const name of ["../config", ".hidden", "a/b", " Lead"]) expect((await save(name, "x", null)).status).toBe(400);
      expect((await save("Big", "x".repeat(256 * 1024 + 1), null)).status).toBe(413);
    }));

  test("other templates are renamed, also in case only; never onto another or a fixed name", () =>
    withTemplates(async () => {
      for (const n of ["Default", "Meeting", "Plan"]) await writeFile(join(dir(), `${n}.md`), n);
      const rename = (from: string, to: string) => send("POST", "/api/template/rename", { from, to });
      expect((await rename("Default", "Main")).status).toBe(403);
      expect((await rename("Journal", "Diary")).status).toBe(403);
      expect((await rename("Meeting", "plan")).status).toBe(409);
      expect((await rename("Meeting", "journal")).status).toBe(400);
      expect((await rename("Meeting", "../Out")).status).toBe(400);
      expect((await rename("Nowhere", "Other")).status).toBe(404);
      expect((await rename("Meeting", "Team meeting")).status).toBe(200);
      expect((await rename("Plan", "PLAN")).status).toBe(200);
      expect(await files()).toEqual(["Default.md", "PLAN.md", "Team meeting.md"]);
      expect(await readFile(join(dir(), "Team meeting.md"), "utf8")).toBe("Meeting");
    }));

  test("deleted with the version seen; never Default or Journal, nor the file a link points to", () =>
    withTemplates(async () => {
      for (const n of ["Default", "Meeting"]) await writeFile(join(dir(), `${n}.md`), n);
      await writeFile(join(dataDir, "outside.md"), "outside");
      await symlink(join(dataDir, "outside.md"), join(dir(), "Linked.md"));
      const remove = (name: string, base: string) => send("DELETE", `/api/template?name=${q(name)}`, { base });
      expect((await remove("Default", noteVersion("Default"))).status).toBe(403);
      expect((await remove("Meeting", noteVersion("old"))).status).toBe(409);
      expect((await remove("Meeting", noteVersion("Meeting"))).status).toBe(200);
      // A link out of the folder is no template: not found, and the file stays.
      expect((await remove("Linked", noteVersion("outside"))).status).toBe(404);
      expect(await readFile(join(dataDir, "outside.md"), "utf8")).toBe("outside");
      expect(await files()).toEqual(["Default.md", "Linked.md"]);
      await rm(join(dataDir, "outside.md"));
    }));
});

describe("note version", () => {
  test("the version alone, the same as with the content; 404 for no note, hidden or outside", async () => {
    const full = await read("Welcome");
    const res = await get(`/api/note/version?path=${q("Welcome")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ version: full.version });
    for (const path of ["Nowhere", ".hidden", "escape", "../config"]) {
      expect((await get(`/api/note/version?path=${q(path)}`)).status).toBe(404);
    }
    expect((await get(`/api/note/version?path=${q("Welcome")}`, false)).status).toBe(401);
  });
});

describe("journal", () => {
  const journal = async () => (await (await get("/api/journal")).json()) as { folder: string | null; today: string; maps: string; mapWidget: unknown; externalImages: string; mermaid: boolean; math: boolean; palette: string; font: string; language: string; dates: string; numbers: string };
  const content = async (path: string) => {
    const res = await get(`/api/template?path=${q(path)}&title=${q(path.slice(path.lastIndexOf("/") + 1))}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { content: string }).content;
  };

  /** Runs `body` with config.yaml holding `text`, then puts back what was there. */
  const withConfig = async (text: string, body: () => Promise<void>) => {
    const config = join(dataDir, "config.yaml");
    const before = await readFile(config, "utf8").catch(() => null);
    try {
      await writeFile(config, text);
      await body();
    } finally {
      if (before === null) await rm(config, { force: true });
      else await writeFile(config, before);
    }
  };

  test("the journal is off unless config.yaml names a valid folder; today is the server's", async () => {
    await withConfig("# nothing\n", async () => {
      expect(await journal()).toEqual({ folder: null, today: localDate(new Date()), maps: DEFAULT_MAPS_URL, mapWidget: null, externalImages: "show", mermaid: false, math: false, palette: "slate", font: "argon", language: "en", dates: "iso", numbers: "plain" });
    });
    // Whether diagrams are drawn comes with it too (config.yaml's mermaid.enabled).
    await withConfig("mermaid:\n  enabled: true\n", async () => {
      expect((await journal()).mermaid).toBe(true);
    });
    // The palette (appearance.palette), any case; one that does not exist is the default.
    await withConfig("appearance:\n  palette: Paper\n", async () => {
      expect((await journal()).palette).toBe("paper");
    });
    await withConfig("appearance:\n  palette: plaid\n", async () => {
      expect((await journal()).palette).toBe("slate");
    });
    // The font (appearance.font), short or in full; one not bundled is the default.
    await withConfig("appearance:\n  font: Monaspace Neon\n", async () => {
      expect((await journal()).font).toBe("neon");
    });
    await withConfig("appearance:\n  font: Fantasque Sans Mono\n", async () => {
      expect((await journal()).font).toBe("fantasque");
    });
    await withConfig("appearance:\n  font: maple\n", async () => {
      expect((await journal()).font).toBe("maple");
    });
    await withConfig("appearance:\n  font: xenon\n", async () => {
      expect((await journal()).font).toBe("argon");
    });
    await withConfig("appearance:\n  font: radon\n", async () => {
      expect((await journal()).font).toBe("argon");
    });
    // How dates and numbers are shown (appearance.dates, appearance.numbers), any case; others the default.
    await withConfig("appearance:\n  dates: Local\n  numbers: local\n", async () => {
      expect(await journal()).toMatchObject({ dates: "local", numbers: "local" });
    });
    await withConfig("appearance:\n  dates: european\n  numbers: 1\n", async () => {
      expect(await journal()).toMatchObject({ dates: "iso", numbers: "plain" });
    });
    // And whether math is typeset (math.enabled).
    await withConfig("math:\n  enabled: true\n", async () => {
      expect((await journal()).math).toBe(true);
    });
    // When images of other sites are loaded (external-images), any case; others the default.
    const external = async () => (await journal()).externalImages;
    await withConfig("external-images: Tap\n", async () => expect(await external()).toBe("tap"));
    await withConfig("external-images: never\n", async () => expect(await external()).toBe("show"));
    // The address locations open in comes with it (config.yaml's maps).
    await withConfig('maps: "https://maps.apple.com/?ll={lat},{lon}"\n', async () => {
      expect((await journal()).maps).toBe("https://maps.apple.com/?ll={lat},{lon}");
    });
    // Where a map's images come from (map-widget), while maps are on; the default ones keep their credit.
    const mapWidget = async () => (await journal()).mapWidget;
    await withConfig("map-widget:\n  enabled: true\n  attribution: Mine\n", async () => {
      expect(await mapWidget()).toEqual({ tiles: DEFAULT_TILES_URL, attribution: DEFAULT_TILES_CREDIT });
    });
    await withConfig('map-widget:\n  enabled: true\n  tiles: "https://{s}.example.com/{z}/{x}/{y}{r}.png?key=1"\n  attribution: Mine\n', async () => {
      expect(await mapWidget()).toEqual({ tiles: "https://{s}.example.com/{z}/{x}/{y}{r}.png?key=1", attribution: "Mine" });
    });
    await withConfig('map-widget:\n  tiles: "https://example.com/{z}/{x}/{y}.png"\n', async () => {
      expect(await mapWidget()).toBeNull();
    });
    await withConfig("journal:\n  folder: /Diary/Daily/\n", async () => {
      expect((await journal()).folder).toBe("Diary/Daily");
    });
    await withConfig("journal:\n  folder: ../outside\n", async () => {
      expect((await journal()).folder).toBeNull();
    });
  });

  test("with the journal off, a dated note starts as the default template", async () => {
    await withConfig("# nothing\n", async () => {
      expect(await content("Journal/2026-11-20")).toBe("## 2026-11-20\n\n");
    });
  });

  test("an entry starts as the journal template, with its own day; other notes as the default", () =>
    withConfig("journal:\n  folder: Journal\n", async () => {
    expect(await content("Journal/2026-11-20")).toBe(
      journalTemplate().replaceAll("{{weekday}}", "Friday").replaceAll("{{date}}", "2026-11-20"),
    );
    // Not entries: another folder, not a date, a date that does not exist, a subfolder.
    for (const path of ["2026-11-20", "Work/2026-11-20", "Journal/Ideas", "Journal/2026-02-30", "Journal/x/2026-11-20"]) {
      expect(await content(path)).toBe(`## ${path.slice(path.lastIndexOf("/") + 1)}\n\n`);
    }
    const dir = join(dataDir, "templates");
    await mkdir(dir, { recursive: true });
    try {
      await writeFile(join(dir, "Journal.md"), "# {{date}}\n\nYesterday: [[{{date-1}}]] at {{time}}\n");
      expect(await content("Journal/2026-03-01")).toMatch(/^# 2026-03-01\n\nYesterday: \[\[2026-02-28\]\] at \d\d:\d\d\n$/);
      await writeFile(join(dir, "Journal.md"), "# {{date}}\n\n* {{|}}\n");
      const res = await get(`/api/template?path=${q("Journal/2026-03-01")}&title=2026-03-01`);
      expect(await res.json()).toEqual({ content: "# 2026-03-01\n\n* \n", cursor: { line: 2, column: 2 } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    }));
});

describe("without a session", () => {
  test.each([
    "/api/notes",
    "/api/notes/contents",
    `/api/note?path=${q("Welcome")}`,
    `/api/file?path=${q("Attachments/hills-at-sunset.png")}`,
    "/api/templates",
    "/api/template?title=x",
    "/api/template/source?name=Default",
    "/api/journal",
  ])("%s is refused", async (path) => {
    const res = await get(path, false);
    expect(res.status).toBe(401);
  });
});

describe("moveTarget, an attachment moved with its note", () => {
  test("to the attachments folder of the new folder, keeping its subfolder in the old one's", () => {
    expect(moveTarget("Projects/Attachments/2026/a.png", "Projects", "Archive")).toBe("Archive/Attachments/2026/a.png");
    expect(moveTarget("Attachments/a.png", "", "Archive", "attachments")).toBe("Archive/attachments/a.png");
    expect(moveTarget("photos/a.png", "Projects", "")).toBe("Attachments/a.png");
  });

  test("an old folder named attachments, lowercase, counts as the old one's", () => {
    expect(moveTarget("Projects/attachments/2026/a.png", "Projects", "Archive")).toBe("Archive/Attachments/2026/a.png");
    expect(moveTarget("Projects/attachments.png", "Projects", "Archive")).toBe("Archive/Attachments/attachments.png");
  });
});

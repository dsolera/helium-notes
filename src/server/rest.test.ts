import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import type { TokenInterface, TokenScope } from "./auth/tokens";
import type { Config } from "./config";
import { NoteIndex } from "./search-index";

const config: Config = { port: 0, host: "127.0.0.1", dataDir: "", dev: true, version: "1.2.3", trustedProxies: [] };
const MARKER = "HELIUM-OUTSIDE-93c1";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let app: ReturnType<typeof createApi>;
let writer: string;

const note = (path: string) => join(dataDir, "notes", path);
const read = (path: string) => Bun.file(note(path)).text();

async function write(path: string, text: string) {
  await mkdir(join(note(path), ".."), { recursive: true });
  await writeFile(note(path), text);
}

const makeToken = (scope: TokenScope = "write", interfaces: TokenInterface[] = ["rest"]) =>
  auth.tokens.create({ name: "test", scope, interfaces, expiresInDays: null }).token;

/** A request to the API, with the writer token unless `token` says otherwise (null: none). */
async function call(
  method: string,
  path: string,
  options: { token?: string | null; json?: unknown; text?: string; type?: string; headers?: Record<string, string>; body?: BodyInit } = {},
) {
  const headers: Record<string, string> = { ...options.headers };
  const token = options.token === undefined ? writer : options.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined = options.body;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.text !== undefined) {
    headers["Content-Type"] = options.type ?? "text/markdown";
    body = options.text;
  }
  const res = await app.fetch(new Request(`http://helium.test${path}`, { method, headers, body }), { ip: "192.0.2.7" });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: a note's Markdown, a file's bytes, or nothing.
  }
  return { status: res.status, headers: res.headers, text, json };
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-rest-"));
  await write("Home.md", "# Home\n\nSee [[Garden plan]].\n");
  await write("Projects/Garden plan.md", "# Garden plan\n\nRaised beds. #garden #Garden/Veg\n\n![[seedlings.png]]\n\n- [ ] Dig the beds\n");
  await write("Projects/attachments/seedlings.png", "png");
  await write("Projects/attachments/unused.txt", "nobody");
  await writeFile(join(dataDir, "outside.md"), `${MARKER}\n`);
  await writeFile(join(dataDir, "config.yaml"), "rest:\n  enabled: true\n");
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  app = createApi({ ...config, dataDir }, auth, index);
  writer = makeToken();
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("access", () => {
  test("a token made for the REST API is needed; a cookie, an MCP-only token or none is refused", async () => {
    const none = await call("GET", "/api/v1/notes", { token: null });
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toBe("Bearer");
    expect((await call("GET", "/api/v1/notes", { token: makeToken("write", ["mcp"]) })).status).toBe(401);
    const login = await app.fetch(
      new Request("http://helium.test/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "correct horse" }) }),
      { ip: "192.0.2.8" },
    );
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await call("GET", "/api/v1/notes", { token: null, headers: { Cookie: cookie } })).status).toBe(401);
    expect((await call("GET", "/api/v1/notes")).status).toBe(200);
    // And a REST token does not open the app's own API.
    expect((await call("GET", "/api/notes")).status).toBe(401);
  });

  test("everything answers 404 while rest.enabled is off, a token or not", async () => {
    await writeFile(join(dataDir, "config.yaml"), "# off\n");
    for (const path of ["/api/v1/notes", "/api/v1/notes/Home", "/api/v1/nothing", "/api/v1"]) {
      expect((await call("GET", path)).status).toBe(404);
      expect((await call("GET", path, { token: null })).status).toBe(404);
    }
  });

  test("a read-only token reads, and cannot write", async () => {
    const reader = makeToken("read");
    expect((await call("GET", "/api/v1/notes/Home", { token: reader })).status).toBe(200);
    const put = await call("PUT", "/api/v1/notes/New", { token: reader, text: "x", headers: { "If-None-Match": "*" } });
    expect(put.status).toBe(403);
    expect(put.json.error).toBe("forbidden_scope");
    expect((await call("POST", "/api/v1/notes", { token: reader, json: { content: "x" } })).status).toBe(403);
    expect((await call("DELETE", "/api/v1/files/Projects/attachments/unused.txt", { token: reader })).status).toBe(403);
  });

  test("an unknown path is 404 with a token, 401 without", async () => {
    expect((await call("GET", "/api/v1/nothing")).json).toEqual({ error: "not_found" });
    expect((await call("GET", "/api/v1/nothing", { token: null })).status).toBe(401);
  });
});

describe("paths", () => {
  test("refuses encoded slashes, dot names, ignored names and NUL in a segment", async () => {
    for (const path of ["Projects%2FGarden plan", "Projects/%2e%2e%2F..%2Foutside", ".auth/password", "Projects/.hidden", "@eaDir/x", "Home%00", "a%5Cb", "Projects//Garden plan"]) {
      const res = await call("GET", `/api/v1/notes/${path}`);
      expect({ path, status: res.status }).toEqual({ path, status: 400 });
      expect(res.text).not.toContain(MARKER);
    }
  });

  test("never reaches out of the notes folder, by .. or by a symbolic link", async () => {
    await symlink(join(dataDir, "outside.md"), note("Link.md"));
    for (const path of ["/api/v1/notes/../../outside", "/api/v1/notes/%2e%2e/%2e%2e/outside", "/api/v1/notes/Link", "/api/v1/files/Link.md", "/api/v1/files/../outside.md"]) {
      const res = await call("GET", path);
      expect(res.text).not.toContain(MARKER);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    expect((await call("PUT", "/api/v1/notes/Link", { text: "x", headers: { "If-Match": "x" } })).text).not.toContain(MARKER);
    expect(await Bun.file(join(dataDir, "outside.md")).text()).toBe(`${MARKER}\n`);
  });
});

describe("notes", () => {
  test("GET lists notes, or a folder's, and one note as JSON with its ETag, or as Markdown", async () => {
    expect((await call("GET", "/api/v1/notes")).json.notes.map((n: { path: string }) => n.path)).toEqual(["Home", "Projects/Garden plan"]);
    expect((await call("GET", "/api/v1/notes?folder=projects")).json.notes).toEqual([
      { path: "Projects/Garden plan", name: "Garden plan", folder: "Projects", modified: expect.stringMatching(/Z$/) },
    ]);
    const one = await call("GET", "/api/v1/notes/projects/garden%20plan");
    expect(one.json).toMatchObject({ path: "Projects/Garden plan", name: "Garden plan", folder: "Projects", tags: ["garden", "garden/veg"] });
    expect(one.headers.get("etag")).toBe(`"${one.json.version}"`);
    const markdown = await call("GET", "/api/v1/notes/Projects/Garden%20plan", { headers: { Accept: "text/markdown" } });
    expect(markdown.headers.get("content-type")).toStartWith("text/markdown");
    expect(markdown.text).toBe(await read("Projects/Garden plan.md"));
    expect((await call("GET", "/api/v1/notes/Nothing")).status).toBe(404);
  });

  test("PUT creates with If-None-Match: *, replaces with If-Match, and never overwrites", async () => {
    const made = await call("PUT", "/api/v1/notes/Ideas/Compost%20bins", { text: "# Compost bins\n", headers: { "If-None-Match": "*" } });
    expect(made.status).toBe(201);
    expect(made.headers.get("location")).toBe("/api/v1/notes/Ideas/Compost%20bins");
    expect(await read("Ideas/Compost bins.md")).toBe("# Compost bins\n");
    const again = await call("PUT", "/api/v1/notes/ideas/compost%20bins", { text: "x", headers: { "If-None-Match": "*" } });
    expect(again.status).toBe(409);
    expect(again.json).toEqual({ error: "exists", path: "Ideas/Compost bins" });

    const replaced = await call("PUT", "/api/v1/notes/Ideas/Compost%20bins", { json: { content: "# Compost bins\n\nThree bays.\n" }, headers: { "If-Match": made.headers.get("etag")! } });
    expect(replaced.status).toBe(200);
    const stale = await call("PUT", "/api/v1/notes/Ideas/Compost%20bins", { text: "# Lost\n", headers: { "If-Match": made.json.version } });
    expect(stale.status).toBe(409);
    expect(stale.json).toEqual({ error: "conflict", version: replaced.json.version, content: "# Compost bins\n\nThree bays.\n" });
    expect((await call("PUT", "/api/v1/notes/Ideas/Compost%20bins", { text: "x" })).status).toBe(428);
    expect((await call("PUT", "/api/v1/notes/Nothing", { text: "x", headers: { "If-Match": "abc" } })).status).toBe(404);
    expect(await read("Ideas/Compost bins.md")).toBe("# Compost bins\n\nThree bays.\n");
  });

  test("POST /notes captures a note named by the date and time, from the Default template, numbered when taken", async () => {
    const first = await call("POST", "/api/v1/notes", { json: { content: "Call the plumber." } });
    expect(first.status).toBe(201);
    expect(first.json.path).toMatch(/^\d{4}-\d\d-\d\d \d\d\.\d\d$/);
    expect(await read(`${first.json.path}.md`)).toBe(`## ${first.json.path}\n\nCall the plumber.\n`);

    await write("../templates/Default.md", "# {{title}}\n\n");
    const named = await call("POST", "/api/v1/notes", { json: { name: "Plumber", folder: "Inbox", content: "Call." } });
    const twice = await call("POST", "/api/v1/notes", { json: { name: "Plumber", folder: "Inbox" } });
    expect([named.json.path, twice.json.path]).toEqual(["Inbox/Plumber", "Inbox/Plumber 2"]);
    expect(await read("Inbox/Plumber.md")).toBe("# Plumber\n\nCall.\n");
    expect(named.headers.get("location")).toBe("/api/v1/notes/Inbox/Plumber");
    expect((await call("POST", "/api/v1/notes", { text: "Plain text body" })).status).toBe(201);
    expect((await call("POST", "/api/v1/notes", { json: { template: "Nothing" } })).status).toBe(404);
    expect((await call("POST", "/api/v1/notes", { json: { name: "a/b" } })).status).toBe(400);
  });

  test("POST /notes without a folder goes in the one its template names", async () => {
    await write("../templates/Meeting.md", "{{folder: Work/{{date}} {{time}}}}\n# {{title}}\n");
    await write("../templates/Bad.md", "{{folder: .hidden}}\n");
    const post = (json: object) => call("POST", "/api/v1/notes", { json: { name: "Sync", template: "Meeting", ...json } });
    const own = await post({});
    expect(own.json.path).toMatch(/^Work\/\d{4}-\d\d-\d\d \d\d\.\d\d\/Sync$/);
    expect(await read(`${own.json.path}.md`)).toBe("# Sync\n");
    expect((await post({ folder: "Inbox" })).json.path).toBe("Inbox/Sync");
    expect((await post({ folder: "" })).json.path).toBe("Sync");
    expect((await post({ template: "Bad" })).status).toBe(400);
    expect((await post({ folder: null })).status).toBe(400);
  });

  test("PATCH renames with If-Match, rewriting links; never Home", async () => {
    const { json } = await call("GET", "/api/v1/notes/Projects/Garden%20plan");
    const moved = await call("PATCH", "/api/v1/notes/Projects/Garden%20plan", { json: { path: "Archive/Vegetable plan", moveAttachments: true }, headers: { "If-Match": `"${json.version}"` } });
    expect(moved.status).toBe(200);
    expect(moved.json).toMatchObject({ path: "Archive/Vegetable plan", linksUpdatedIn: ["Home"] });
    expect(moved.json.attachmentsMoved.map((m: { from: string }) => m.from)).toEqual(["Projects/attachments/seedlings.png"]);
    expect(moved.headers.get("location")).toBe("/api/v1/notes/Archive/Vegetable%20plan");
    expect(await read("Home.md")).toContain("[[Vegetable plan]]");

    expect((await call("PATCH", "/api/v1/notes/Archive/Vegetable%20plan", { json: { path: "X" } })).status).toBe(428);
    expect((await call("PATCH", "/api/v1/notes/Archive/Vegetable%20plan", { json: { path: "X" }, headers: { "If-Match": "0".repeat(32) } })).json.error).toBe("conflict");
    const home = await call("GET", "/api/v1/notes/Home");
    const refused = await call("PATCH", "/api/v1/notes/Home", { json: { path: "Start" }, headers: { "If-Match": home.json.version } });
    expect(refused.status).toBe(403);
    expect(refused.json.error).toBe("home");
  });

  test("DELETE with If-Match, optionally with the files only it used; never Home", async () => {
    const { json } = await call("GET", "/api/v1/notes/Projects/Garden%20plan");
    expect((await call("DELETE", "/api/v1/notes/Projects/Garden%20plan")).status).toBe(428);
    expect((await call("DELETE", "/api/v1/notes/Projects/Garden%20plan", { headers: { "If-Match": "0".repeat(32) } })).status).toBe(409);
    const gone = await call("DELETE", "/api/v1/notes/Projects/Garden%20plan?attachments=delete-unused", { headers: { "If-Match": json.version } });
    expect(gone.status).toBe(204);
    expect(await Bun.file(note("Projects/Garden plan.md")).exists()).toBe(false);
    expect(await Bun.file(note("Projects/attachments/seedlings.png")).exists()).toBe(false);
    expect(await Bun.file(note("Projects/attachments/unused.txt")).exists()).toBe(true);
    const home = await call("GET", "/api/v1/notes/Home");
    expect((await call("DELETE", "/api/v1/notes/Home", { headers: { "If-Match": home.json.version } })).status).toBe(403);
  });

  test("an app save and a REST PUT from the same version: one goes through, the other is refused", async () => {
    const login = await app.fetch(
      new Request("http://helium.test/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "correct horse" }) }),
      { ip: "192.0.2.8" },
    );
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const { json } = await call("GET", "/api/v1/notes/Home");
    const [fromApp, fromRest] = await Promise.all([
      app.fetch(
        new Request("http://helium.test/api/note?path=Home", {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ content: "# Home\n\nApp.\n", base: json.version }),
        }),
        { ip: "192.0.2.8" },
      ),
      call("PUT", "/api/v1/notes/Home", { text: "# Home\n\nScript.\n", headers: { "If-Match": json.version } }),
    ]);
    expect([fromApp.status, fromRest.status].sort()).toEqual([200, 409]);
    expect(await read("Home.md")).toBe(fromApp.status === 200 ? "# Home\n\nApp.\n" : "# Home\n\nScript.\n");
  });
});

describe("appending", () => {
  test("POST /append adds a line to a note, creating it when missing", async () => {
    await write("Inbox.md", "# Inbox\n\nNo newline");
    const added = await call("POST", "/api/v1/append/Inbox", { text: "- [ ] Buy compost" });
    expect(added.status).toBe(200);
    expect(await read("Inbox.md")).toBe("# Inbox\n\nNo newline\n- [ ] Buy compost\n");
    const created = await call("POST", "/api/v1/append/Lists/Shopping", { json: { content: "- Eggs" } });
    expect(created.status).toBe(201);
    expect(await read("Lists/Shopping.md")).toBe("- Eggs\n");
    expect((await call("POST", "/api/v1/append/Inbox", { text: "" })).status).toBe(400);
  });

  test("PATCH refuses to rename or move a journal entry while the journal is on", async () => {
    await writeFile(join(dataDir, "config.yaml"), "rest:\n  enabled: true\njournal:\n  folder: Journal\n");
    const { path } = (await call("POST", "/api/v1/journal/today", { text: "Snow." })).json;
    const { version } = (await call("GET", `/api/v1/notes/${path}`)).json;
    for (const to of ["Journal/Snow", "Archive/Snow"]) {
      const refused = await call("PATCH", `/api/v1/notes/${path}`, { json: { path: to }, headers: { "If-Match": version } });
      expect(refused.status).toBe(403);
      expect(refused.json.error).toBe("journal_entry");
    }
    expect(await read(`${path}.md`)).toContain("Snow.");
  });

  test("POST /journal/today adds to today's entry, from the journal template; 409 while the journal is off", async () => {
    expect((await call("POST", "/api/v1/journal/today", { text: "Planted garlic." })).json.error).toBe("journal_off");
    expect((await call("GET", "/api/v1/journal")).json.folder).toBeNull();
    await writeFile(join(dataDir, "config.yaml"), "rest:\n  enabled: true\njournal:\n  folder: Journal\n");
    const { json: journal } = await call("GET", "/api/v1/journal");
    expect(journal.folder).toBe("Journal");
    const first = await call("POST", "/api/v1/journal/today", { text: "Planted garlic." });
    expect(first.status).toBe(201);
    expect(first.json.path).toBe(`Journal/${journal.today}`);
    expect((await call("POST", "/api/v1/journal/today", { text: "Watered." })).status).toBe(200);
    expect(await read(`Journal/${journal.today}.md`)).toEndWith("Planted garlic.\nWatered.\n");
  });
});

describe("search, tags, backlinks", () => {
  test("search with kinds, sort and the query's refusal", async () => {
    const all = await call("GET", "/api/v1/search?q=beds");
    expect(all.json.notes.map((n: { path: string }) => n.path)).toEqual(["Projects/Garden plan"]);
    expect(all.json.notes[0].snippet).not.toMatch(/[-]/);
    const tasks = await call("GET", "/api/v1/search?q=is:open&kind=tasks");
    expect(Object.keys(tasks.json).sort()).toEqual(["indexing", "more", "tasks"]);
    expect(tasks.json.tasks[0]).toMatchObject({ path: "Projects/Garden plan", text: "Dig the beds", state: "open", line: 7 });
    expect((await call("GET", "/api/v1/search?q=seedlings&kind=files")).json.files[0].path).toBe("Projects/attachments/seedlings.png");
    expect((await call("GET", "/api/v1/search?q=")).status).toBe(400);
    expect((await call("GET", "/api/v1/search?q=x&kind=people")).status).toBe(400);
    expect((await call("GET", "/api/v1/search?q=x&sort=size")).status).toBe(400);
    expect((await call("GET", "/api/v1/search?q=is:note%20OR%20is:open")).status).toBe(400);
  });

  test("tags and backlinks", async () => {
    expect((await call("GET", "/api/v1/tags")).json.tags).toEqual([
      { tag: "garden", notes: 1 },
      { tag: "garden/veg", notes: 1 },
    ]);
    const links = await call("GET", "/api/v1/backlinks/Projects/Garden%20plan");
    expect(links.json.backlinks).toEqual([{ path: "Home", name: "Home", folder: "", line: 3, text: "See Garden plan." }]);
    expect((await call("GET", "/api/v1/backlinks/Nothing")).status).toBe(404);
  });
});

describe("files", () => {
  test("lists them, unused ones apart, and serves one sandboxed", async () => {
    const all = await call("GET", "/api/v1/files");
    expect(all.json.files).toEqual([
      { path: "Projects/attachments/seedlings.png", name: "seedlings.png", folder: "Projects/attachments", size: 3, modified: expect.any(String), usedIn: ["Projects/Garden plan"] },
      { path: "Projects/attachments/unused.txt", name: "unused.txt", folder: "Projects/attachments", size: 6, modified: expect.any(String), usedIn: [] },
    ]);
    expect((await call("GET", "/api/v1/files?unused=1")).json.files.map((f: { path: string }) => f.path)).toEqual(["Projects/attachments/unused.txt"]);
    const one = await call("GET", "/api/v1/files/Projects/attachments/unused.txt");
    expect(one.text).toBe("nobody");
    expect(one.headers.get("x-content-type-options")).toBe("nosniff");
    expect(one.headers.get("content-security-policy")).toStartWith("sandbox");
    expect((await call("GET", "/api/v1/files/Home.md")).status).toBe(404);
  });

  test("PUT uploads under exactly that name, never over a file, never a note", async () => {
    const up = await call("PUT", "/api/v1/files/Inbox/receipt.pdf", { body: "%PDF-1", headers: { "Content-Type": "application/pdf" } });
    expect(up.status).toBe(201);
    expect(up.headers.get("location")).toBe("/api/v1/files/Inbox/receipt.pdf");
    expect(await read("Inbox/receipt.pdf")).toBe("%PDF-1");
    const again = await call("PUT", "/api/v1/files/Inbox/receipt.pdf", { body: "other" });
    expect(again.status).toBe(409);
    expect(await read("Inbox/receipt.pdf")).toBe("%PDF-1");
    expect((await call("PUT", "/api/v1/files/Inbox/note.md", { body: "# x" })).json.error).toBe("note_file");
  });

  test("PATCH renames, rewriting links; DELETE refuses a used file with ifUnused", async () => {
    const renamed = await call("PATCH", "/api/v1/files/Projects/attachments/seedlings.png", { json: { path: "Projects/attachments/seedlings-2026.png" } });
    expect(renamed.json).toEqual({ path: "Projects/attachments/seedlings-2026.png", linksUpdatedIn: ["Projects/Garden plan"] });
    expect(await read("Projects/Garden plan.md")).toContain("seedlings-2026.png");
    const inUse = await call("DELETE", "/api/v1/files/Projects/attachments/seedlings-2026.png?ifUnused=1");
    expect(inUse.status).toBe(409);
    expect(inUse.json).toEqual({ error: "in_use", usedIn: ["Projects/Garden plan"] });
    expect((await call("DELETE", "/api/v1/files/Projects/attachments/unused.txt?ifUnused=1")).status).toBe(204);
    expect((await call("DELETE", "/api/v1/files/Projects/attachments/seedlings-2026.png")).status).toBe(204);
    expect(await Bun.file(note("Projects/attachments/seedlings-2026.png")).exists()).toBe(false);
    expect((await call("DELETE", "/api/v1/files/Projects/attachments/nothing.png")).status).toBe(404);
  });
});

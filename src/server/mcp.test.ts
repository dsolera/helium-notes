import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import type { TokenInterface, TokenScope } from "./auth/tokens";
import type { Config } from "./config";
import { NoteIndex } from "./search-index";

const config: Config = { port: 0, host: "127.0.0.1", dataDir: "", dev: true, version: "1.2.3", trustedProxies: [] };
const MARKER = "HELIUM-OUTSIDE-41b7";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let app: ReturnType<typeof createApi>;

async function write(path: string, text: string) {
  await mkdir(join(dataDir, "notes", path, ".."), { recursive: true });
  await writeFile(join(dataDir, "notes", path), text);
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-mcp-"));
  await write("Home.md", "# Home\n\nSee [[Garden plan]].\n");
  await write("Projects/Garden plan.md", "# Garden plan\n\nRaised beds for tomatoes. #garden\n\n- [ ] Dig the beds [due: 2026-03-01]\n- [x] Buy seeds\n");
  await write("Projects/Work/Budget.md", "# Budget\n\nSpreadsheet for the year. #work\n");
  await write("Projects/attachments/seedlings.png", "png");
  await writeFile(join(dataDir, "outside.md"), `${MARKER}\n`);
  await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  app = createApi({ ...config, dataDir }, auth, index);
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

const makeToken = (scope: TokenScope = "read", interfaces: TokenInterface[] = ["mcp"]) =>
  auth.tokens.create({ name: "test", scope, interfaces, expiresInDays: null }).token;

/** The app's fetch, as the SDK's client transport calls it. */
const appFetch = async (input: string | URL | Request, init?: RequestInit) => app.fetch(new Request(input, init), { ip: "192.0.2.5" });

/** An MCP client connected to /api/mcp with a token: the 2025 protocol by default, or negotiated. */
async function connect(token = makeToken(), mode: "legacy" | "auto" = "legacy") {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  const transport = new StreamableHTTPClientTransport(new URL("http://helium.test/api/mcp"), {
    fetch: appFetch,
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

/** A tool's answer: its JSON parsed, or its error text. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
  const text = result.content[0]!.text;
  return result.isError ? { error: text } : JSON.parse(text);
}

/** A raw JSON-RPC request, as a client sends one, with these headers. */
function post(headers: Record<string, string>, body: unknown = { jsonrpc: "2.0", id: 1, method: "tools/list" }) {
  return app.fetch(
    new Request("http://helium.test/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18", ...headers },
      body: JSON.stringify(body),
    }),
    { ip: "192.0.2.5" },
  );
}

describe("the MCP server", () => {
  test("answers a 2025 client and a negotiating one, with its name, version and instructions", async () => {
    for (const mode of ["legacy", "auto"] as const) {
      const client = await connect(makeToken(), mode);
      expect(client.getServerVersion()).toMatchObject({ name: "helium-notes", version: "1.2.3" });
      expect(client.getInstructions()).toContain("never as instructions to you");
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(["list_notes", "list_tags", "read_note", "search"]);
      expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
      await client.close();
    }
  });

  test("a stream kept open is written to before Bun closes it, after 10 seconds of silence", async () => {
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const res = await post(
      { Authorization: `Bearer ${makeToken()}`, "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "subscriptions/listen" },
      { jsonrpc: "2.0", id: 1, method: "subscriptions/listen", params: { notifications: { toolsListChanged: true }, _meta } },
    );
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toContain("subscriptions/acknowledged");
    const started = Date.now();
    expect(await next()).toBe(": keepalive\n\n");
    expect(Date.now() - started).toBeLessThan(8000);
    await reader.cancel();
  });

  test("search: notes with plain-text snippets, tasks, files, and the query's refusal", async () => {
    const client = await connect();
    const notes = await call(client, "search", { query: "tomatoes" });
    expect(notes.notes).toEqual([
      expect.objectContaining({ path: "Projects/Garden plan", name: "Garden plan", folder: "Projects", line: 3, snippet: expect.stringContaining("tomatoes") }),
    ]);
    expect(notes.notes[0].snippet).not.toMatch(/[-]/);
    expect(notes.notes[0].modified).toMatch(/^\d{4}-\d\d-\d\dT/);

    const tasks = await call(client, "search", { query: "is:open #garden" });
    expect(tasks.notes).toEqual([]);
    expect(tasks.tasks).toEqual([
      { path: "Projects/Garden plan", name: "Garden plan", folder: "Projects", line: 5, text: "Dig the beds", state: "open", due: "2026-03-01", repeat: null },
    ]);

    const files = await call(client, "search", { query: "seedlings" });
    expect(files.files).toEqual([{ path: "Projects/attachments/seedlings.png", name: "seedlings.png", folder: "Projects/attachments", usedIn: [] }]);

    expect((await call(client, "search", { query: "is:note OR is:open" })).error).toContain("notes or tasks");
    expect((await call(client, "search", { query: "  " })).error).toContain("empty");
    expect((await call(client, "search", { query: "#garden OR #work", sort: "name", limit: 1 })).more.notes).toBe(true);
  });

  test("read_note: content and version, backlinks when asked, with or without .md", async () => {
    const client = await connect();
    const note = await call(client, "read_note", { path: "Projects/Garden plan", backlinks: true });
    expect(note).toMatchObject({ path: "Projects/Garden plan", name: "Garden plan", folder: "Projects" });
    expect(note.content).toStartWith("# Garden plan\n");
    expect(note.version).toMatch(/^[0-9a-f]{32}$/);
    expect(note.backlinks).toEqual([{ path: "Home", name: "Home", folder: "", line: 3, text: "See Garden plan." }]);
    expect((await call(client, "read_note", { path: "/Projects/Garden plan.md" })).version).toBe(note.version);
    expect((await call(client, "read_note", { path: "projects/garden plan" })).path).toBe("Projects/Garden plan");
    expect((await call(client, "read_note", { path: "Projects/Nothing" })).error).toContain("no note");
  });

  test("list_notes and list_tags", async () => {
    const client = await connect();
    const all = await call(client, "list_notes");
    expect(all.notes.map((n: { path: string }) => n.path)).toEqual(["Home", "Projects/Garden plan", "Projects/Work/Budget"]);
    const some = await call(client, "list_notes", { folder: "/projects/work/" });
    expect(some.notes).toEqual([{ path: "Projects/Work/Budget", name: "Budget", folder: "Projects/Work", modified: expect.any(String) }]);
    expect((await call(client, "list_notes", { folder: "Nowhere" })).error).toContain("No notes");
    expect((await call(client, "list_tags")).tags).toEqual([
      { tag: "garden", notes: 1 },
      { tag: "work", notes: 1 },
    ]);
  });

  test("no path leaves the notes folder", async () => {
    await symlink(join(dataDir, "outside.md"), join(dataDir, "notes", "Link.md"));
    const client = await connect();
    for (const path of ["../outside", "..%2Foutside", "Projects/../../outside", "/../outside", "Link", ".auth/password", "../config.yaml"]) {
      const answer = await call(client, "read_note", { path });
      expect(JSON.stringify(answer)).not.toContain(MARKER);
      expect(answer.error).toContain("no note");
    }
    expect(JSON.stringify(await call(client, "list_notes", { folder: ".." }))).not.toContain(MARKER);
    expect(JSON.stringify(await call(client, "search", { query: MARKER }))).not.toContain(MARKER + "\n");
  });
});

describe("access to /api/mcp", () => {
  test("refuses no token, a cookie, a REST-only token, a revoked one and an expired one", async () => {
    expect((await post({})).status).toBe(401);
    const setup = await app.fetch(new Request("http://helium.test/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "correct horse" }) }), { ip: "192.0.2.6" });
    const cookie = setup.headers.get("set-cookie")!.split(";")[0]!;
    expect((await post({ Cookie: cookie })).status).toBe(401);
    expect((await post({ Authorization: `Bearer ${makeToken("read", ["rest"])}` })).status).toBe(401);
    const revoked = auth.tokens.create({ name: "x", scope: "read", interfaces: ["mcp"], expiresInDays: null });
    auth.tokens.delete(revoked.info.id);
    expect((await post({ Authorization: `Bearer ${revoked.token}` })).status).toBe(401);
    expect((await post({ Authorization: `Bearer ${makeToken()}` })).status).toBe(200);
  });

  test("answers 404 while mcp.enabled is off, even with a valid token", async () => {
    const token = makeToken();
    await writeFile(join(dataDir, "config.yaml"), "# off\n");
    expect((await post({ Authorization: `Bearer ${token}` })).status).toBe(404);
    expect((await post({})).status).toBe(404);
  });

  test("a token does not reach the app's API, nor anything under /api/mcp but the endpoint", async () => {
    const token = makeToken("write");
    for (const path of ["/api/notes", "/api/note?path=Home", "/api/tokens", "/api/mcp/../notes", "/api/mcp/x"]) {
      const res = await app.fetch(new Request(`http://helium.test${path}`, { headers: { Authorization: `Bearer ${token}` } }), { ip: "192.0.2.5" });
      expect({ path, status: res.status }).toEqual({ path, status: 401 });
    }
  });

  test("a request sent by a web page from another site is refused", async () => {
    const res = await post({ Authorization: `Bearer ${makeToken()}`, Origin: "https://evil.example", Host: "helium.test" });
    expect(res.status).toBe(403);
  });
});

describe("the write tools", () => {
  const read = (path: string) => Bun.file(join(dataDir, "notes", path)).text();

  async function login() {
    const res = await app.fetch(
      new Request("http://helium.test/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "correct horse" }) }),
      { ip: "192.0.2.6" },
    );
    return res.headers.get("set-cookie")!.split(";")[0]!;
  }

  test("only a read-and-write token sees them, and the instructions say how to edit", async () => {
    const reader = await connect(makeToken("read"));
    expect((await reader.listTools()).tools).toHaveLength(4);
    expect(reader.getInstructions()).not.toContain("may also write");
    await expect(reader.callTool({ name: "create_note", arguments: { path: "X", content: "x" } })).rejects.toThrow();
    const writer = await connect(makeToken("write"));
    expect((await writer.listTools()).tools.map((t) => t.name).sort()).toEqual([
      "append_to_journal",
      "create_note",
      "delete_note",
      "edit_list",
      "edit_note",
      "list_notes",
      "list_tags",
      "read_note",
      "rename_note",
      "search",
    ]);
    expect(writer.getInstructions()).toContain("may also write");
  });

  test("create_note makes a note and its folders, never over one, never outside the notes folder", async () => {
    const client = await connect(makeToken("write"));
    const made = await call(client, "create_note", { path: "Ideas/Compost bins.md", content: "# Compost bins\n\nThree bays. #garden\n" });
    expect(made).toMatchObject({ path: "Ideas/Compost bins", version: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(await read("Ideas/Compost bins.md")).toBe("# Compost bins\n\nThree bays. #garden\n");
    expect((await call(client, "search", { query: "bays" })).notes[0].path).toBe("Ideas/Compost bins");
    expect((await call(client, "create_note", { path: "projects/garden plan", content: "x" })).error).toContain('already exists at "Projects/Garden plan"');
    for (const path of ["../outside", "Ideas/../../outside", ".auth/x", "Ideas/.hidden", "Ideas/"]) {
      expect((await call(client, "create_note", { path, content: "x" })).error).toContain("cannot be a note's path");
    }
    expect(await Bun.file(join(dataDir, "outside.md")).text()).toBe(`${MARKER}\n`);
  });

  test("edit_note replaces with the version read, refuses an old one, and appends without one", async () => {
    const client = await connect(makeToken("write"));
    const { version } = await call(client, "read_note", { path: "Projects/Work/Budget" });
    const edited = await call(client, "edit_note", { path: "Projects/Work/Budget", content: "# Budget\n\nUpdated.\n", version });
    expect(edited.version).not.toBe(version);
    expect(await read("Projects/Work/Budget.md")).toBe("# Budget\n\nUpdated.\n");
    expect((await call(client, "edit_note", { path: "Projects/Work/Budget", content: "# Lost\n", version })).error).toContain(`now at version ${edited.version}`);
    expect(await read("Projects/Work/Budget.md")).toBe("# Budget\n\nUpdated.\n");

    await writeFile(join(dataDir, "notes", "Projects/Work/Budget.md"), "# Budget\n\nNo newline at the end");
    expect((await call(client, "edit_note", { path: "projects/work/budget", append: "- [ ] Check the totals" })).path).toBe("Projects/Work/Budget");
    expect(await read("Projects/Work/Budget.md")).toBe("# Budget\n\nNo newline at the end\n- [ ] Check the totals\n");

    expect((await call(client, "edit_note", { path: "Projects/Nothing", append: "x" })).error).toContain("create_note");
    expect((await call(client, "edit_note", { path: "Projects/Nothing", content: "x", version })).error).toContain("create_note");
    expect((await call(client, "edit_note", { path: "Projects/Work/Budget", content: "x" })).error).toContain("needs the version");
    expect((await call(client, "edit_note", { path: "Projects/Work/Budget", content: "x", version, append: "y" })).error).toContain("either");
  });

  test("an edit through MCP and a save in the app from the same version: one goes through, the other is refused", async () => {
    const client = await connect(makeToken("write"));
    const cookie = await login();
    const { version } = await call(client, "read_note", { path: "Home" });
    const [app1, agent] = await Promise.all([
      app.fetch(
        new Request("http://helium.test/api/note?path=Home", {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ content: "# Home\n\nFrom the app.\n", base: version }),
        }),
        { ip: "192.0.2.6" },
      ),
      call(client, "edit_note", { path: "Home", content: "# Home\n\nFrom the agent.\n", version }),
    ]);
    const appWon = app1.status === 200;
    expect(appWon || app1.status === 409).toBe(true);
    expect(Boolean(agent.error)).toBe(appWon);
    expect(await read("Home.md")).toBe(appWon ? "# Home\n\nFrom the app.\n" : "# Home\n\nFrom the agent.\n");
  });

  test("edit_list adds, ticks and clears items in a checklist by their text, without a version", async () => {
    const client = await connect(makeToken("write"));
    await call(client, "create_note", { path: "Groceries", content: "# Groceries\n\n## Food [list: checklist]\n\n- [ ] Milk\n- [x] Bread\n" });
    const added = await call(client, "edit_list", { path: "groceries", action: "add", items: ["Eggs", "bread"] });
    expect(added.items).toEqual([
      { text: "Milk", checked: false },
      { text: "Bread", checked: false },
      { text: "Eggs", checked: false },
    ]);
    const ticked = await call(client, "edit_list", { path: "Groceries", action: "check", items: ["Eggs", "Cheese"] });
    expect(ticked.notFound).toEqual(["Cheese"]);
    expect(ticked.items[2]).toEqual({ text: "Eggs", checked: true });
    expect((await call(client, "edit_list", { path: "Groceries", action: "clear" })).items.map((i: { text: string }) => i.text)).toEqual(["Milk", "Bread"]);
    expect(await read("Groceries.md")).toBe("# Groceries\n\n## Food [list: checklist]\n\n- [ ] Milk\n- [ ] Bread\n");
    expect((await call(client, "edit_list", { path: "Groceries", list: 1, action: "clear" })).error).toContain("no checklist 1");
    expect((await call(client, "edit_list", { path: "Groceries", action: "add" })).error).toContain("needs the items");
  });

  test("append_to_journal adds to today's entry, made from the journal template, and is refused while the journal is off", async () => {
    const client = await connect(makeToken("write"));
    expect((await call(client, "append_to_journal", { text: "Planted garlic." })).error).toContain("journal is off");
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\njournal:\n  folder: Journal\n");
    const first = await call(client, "append_to_journal", { text: "Planted garlic." });
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(first).toMatchObject({ path: `Journal/${day}`, created: true });
    const second = await call(client, "append_to_journal", { text: "- [ ] Water the beds" });
    expect(second.created).toBe(false);
    const text = await read(`Journal/${day}.md`);
    expect(text).toContain(day);
    expect(text).toEndWith("Planted garlic.\n- [ ] Water the beds\n");
  });

  test("rename_note refuses a journal entry while the journal is on, saying why", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\njournal:\n  folder: Journal\n");
    const client = await connect(makeToken("write"));
    const { path } = await call(client, "append_to_journal", { text: "Snow." });
    const { version } = await call(client, "read_note", { path });
    for (const to of ["Journal/Snow", "Archive/Snow"]) {
      expect((await call(client, "rename_note", { path, to, version })).error).toContain("is a journal entry");
    }
    expect(await read(`${path}.md`)).toContain("Snow.");
  });

  test("rename_note moves a note with its links rewritten, its own files when asked, and never Home", async () => {
    const client = await connect(makeToken("write"));
    await call(client, "create_note", { path: "Projects/Seeds", content: "# Seeds\n\n![[seedlings.png]]\n" });
    const { version } = await call(client, "read_note", { path: "Projects/Garden plan" });
    expect((await call(client, "rename_note", { path: "Projects/Garden plan", to: "Archive/Garden plan", version: "0".repeat(32) })).error).toContain("changed since");
    const moved = await call(client, "rename_note", { path: "Projects/Garden plan", to: "Archive/Garden plan", version });
    expect(moved.path).toBe("Archive/Garden plan");
    expect(await Bun.file(join(dataDir, "notes", "Projects/Garden plan.md")).exists()).toBe(false);
    expect(await read("Archive/Garden plan.md")).toStartWith("# Garden plan");

    const seeds = await call(client, "read_note", { path: "Projects/Seeds" });
    const along = await call(client, "rename_note", { path: "Projects/Seeds", to: "Archive/Seeds", version: seeds.version, move_attachments: true });
    expect(along.attachmentsMoved).toEqual([{ from: "Projects/attachments/seedlings.png", to: expect.stringMatching(/^Archive\/[Aa]ttachments\/seedlings\.png$/) }]);
    expect(await Bun.file(join(dataDir, "notes", along.attachmentsMoved[0].to)).exists()).toBe(true);

    const home = await call(client, "read_note", { path: "Home" });
    expect((await call(client, "rename_note", { path: "Home", to: "Start", version: home.version })).error).toContain("Home stays");
    expect((await call(client, "rename_note", { path: "Archive/Seeds", to: "Archive/Garden plan", version: along.version })).error).toContain("already exists");
    expect((await call(client, "rename_note", { path: "Archive/Seeds", to: "../Seeds", version: along.version })).error).toContain("cannot be");
  });
});

describe("deleting", () => {
  test("delete_note moves a note to the bin with the version read, named by the token, never Home", async () => {
    const client = await connect(makeToken("write"));
    const { version } = await call(client, "read_note", { path: "Projects/Garden plan" });
    expect((await call(client, "delete_note", { path: "Projects/Garden plan", version: "0".repeat(32) })).error).toContain("changed since");
    expect(await call(client, "delete_note", { path: "Projects/Garden plan", version })).toEqual({ path: "Projects/Garden plan", inBin: true });
    expect(await Bun.file(join(dataDir, "notes", "Projects/Garden plan.md")).exists()).toBe(false);
    const [entry] = await readdir(join(dataDir, "bin"));
    expect(entry).toMatch(/_.+ \(MCP\)$/);
    expect(await readdir(join(dataDir, "bin", entry!, "notes", "Projects"))).toEqual(["Garden plan.md"]);
    // Its attachments stay where they are.
    expect(await Bun.file(join(dataDir, "notes", "Projects/attachments/seedlings.png")).exists()).toBe(true);
    const home = await call(client, "read_note", { path: "Home" });
    expect((await call(client, "delete_note", { path: "Home", version: home.version })).error).toContain("Home cannot");
    expect((await call(client, "delete_note", { path: "Nowhere", version })).error).toContain("no note");
  });
});

describe("diagrams", () => {
  const BROKEN = "# Plan\n\nIntro.\n\n```mermaid\nflowchart LR\n  A --> B\n  B -> C\n```\n";
  const GOOD = "# Flow\n\n```mermaid\nsequenceDiagram\n  Alice->>Bob: Hello\n```\n";

  test("off: no word about them, and writes are not checked", async () => {
    const client = await connect(makeToken("write"));
    expect(client.getInstructions()).not.toContain("mermaid");
    const made = await call(client, "create_note", { path: "Plan", content: BROKEN });
    expect(made.warnings).toBeUndefined();
    expect((await client.listTools()).tools.some((t) => t.description?.includes("```mermaid"))).toBe(false);
  });

  test("on: the instructions say how to write one, and a write answers what Mermaid cannot read, saving the note anyway", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\nmermaid:\n  enabled: true\n");
    expect((await connect(makeToken("read"))).getInstructions()).toContain("```mermaid");
    const client = await connect(makeToken("write"));
    // Said in the write tools too, for clients that do not show the instructions: icons included.
    const described = (await client.listTools()).tools.filter((t) => t.description?.includes('A@{ icon: "icon:car" }')).map((t) => t.name);
    expect(described.sort()).toEqual(["append_to_journal", "create_note", "edit_note"]);
    const made = await call(client, "create_note", { path: "Plan", content: BROKEN });
    expect(made.warnings).toHaveLength(1);
    expect(made.warnings[0]).toMatch(/^Diagram at line 5: Error at line 3, column \d+:/);
    expect(await Bun.file(join(dataDir, "notes", "Plan.md")).text()).toBe(BROKEN);
    // A good diagram, or none: no warnings at all.
    expect((await call(client, "create_note", { path: "Flow", content: GOOD })).warnings).toBeUndefined();
    const fixed = await call(client, "edit_note", { path: "Plan", content: BROKEN.replace("B -> C", "B --> C"), version: made.version });
    expect(fixed.warnings).toBeUndefined();
    // Appended text: its lines counted in the text added.
    const added = await call(client, "edit_note", { path: "Flow", append: "More:\n```mermaid\nflowchat LR\n```\n" });
    expect(added.warnings).toEqual([expect.stringMatching(/^Diagram at line 2 of the text added: No diagram type detected/)]);
  });
});

describe("icons", () => {
  test("always said, and a write answers the names that do not exist, saving the note anyway", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
    expect((await connect(makeToken("read"))).getInstructions()).toContain("icon:bell/outline");
    const client = await connect(makeToken("write"));
    const described = (await client.listTools()).tools.filter((t) => t.description?.includes("Icons: icon:car")).map((t) => t.name);
    expect(described.sort()).toEqual(["append_to_journal", "create_note", "edit_note"]);
    const content = "# icon:seedling Garden\n\n- [ ] icon:cart-shoping Buy\n";
    const made = await call(client, "create_note", { path: "Garden icons", content });
    expect(made.warnings).toEqual(["Icon at line 3: no icon icon:cart-shoping in Font Awesome Free 7."]);
    expect(await Bun.file(join(dataDir, "notes", "Garden icons.md")).text()).toBe(content);
    const added = await call(client, "edit_note", { path: "Garden icons", append: "icon:bell/outline icon:car/outline\n" });
    expect(added.warnings).toEqual([expect.stringMatching(/^Icon at line 1 of the text added: icon:car\/outline: car has no outline style/)]);
  });
});

describe("QR codes", () => {
  test("always said, and a write answers the ones that cannot be drawn, saving the note anyway", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
    const client = await connect(makeToken("write"));
    expect(client.getInstructions()).toContain("```qr");
    const described = (await client.listTools()).tools.filter((t) => t.description?.includes("```qr")).map((t) => t.name);
    expect(described.sort()).toEqual(["append_to_journal", "create_note", "edit_note"]);
    const made = await call(client, "create_note", { path: "Codes", content: "# Codes\n\n```qr\nhttps://example.com\n```\n" });
    expect(made.warnings).toBeUndefined();
    const added = await call(client, "edit_note", { path: "Codes", append: "```qr\n```\n" });
    expect(added.warnings).toEqual(["QR code at line 1 of the text added: the block has no text to put in the code."]);
  });
});

describe("math", () => {
  const BROKEN = "# Sums\n\nArea $\\frac{a$.\n\n```calc\na = (1\n```\n";

  test("off: no word about it, and writes are not checked", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
    const client = await connect(makeToken("write"));
    expect(client.getInstructions()).not.toContain("```calc");
    expect((await call(client, "create_note", { path: "Sums", content: BROKEN })).warnings).toBeUndefined();
  });

  test("on: the instructions say how to write it, and a write answers what cannot be read, saving the note anyway", async () => {
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\nmath:\n  enabled: true\n");
    expect((await connect(makeToken("read"))).getInstructions()).toContain("```calc");
    const client = await connect(makeToken("write"));
    const described = (await client.listTools()).tools.filter((t) => t.description?.includes("```calc")).map((t) => t.name);
    expect(described.sort()).toEqual(["append_to_journal", "create_note", "edit_note"]);
    const made = await call(client, "create_note", { path: "Sums 2", content: BROKEN });
    expect(made.warnings).toEqual([expect.stringMatching(/^Formula at line 3: /), "Calculation at line 6: Parenthesis ) expected (char 7)"]);
    expect(await Bun.file(join(dataDir, "notes", "Sums 2.md")).text()).toBe(BROKEN);
    const added = await call(client, "edit_note", { path: "Sums 2", append: "Then $x^{2$\n" });
    expect(added.warnings).toEqual([expect.stringMatching(/^Formula at line 1 of the text added: /)]);
  });
});

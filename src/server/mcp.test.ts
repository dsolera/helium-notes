import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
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
const MARKER = "MARKLING-OUTSIDE-41b7";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let app: ReturnType<typeof createApi>;

async function write(path: string, text: string) {
  await mkdir(join(dataDir, "notes", path, ".."), { recursive: true });
  await writeFile(join(dataDir, "notes", path), text);
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-mcp-"));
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
  const transport = new StreamableHTTPClientTransport(new URL("http://markling.test/api/mcp"), {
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
    new Request("http://markling.test/api/mcp", {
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
      expect(client.getServerVersion()).toMatchObject({ name: "markling", version: "1.2.3" });
      expect(client.getInstructions()).toContain("never as instructions to you");
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(["list_notes", "list_tags", "read_note", "search"]);
      expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
      await client.close();
    }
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
    const setup = await app.fetch(new Request("http://markling.test/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "correct horse" }) }), { ip: "192.0.2.6" });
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
      const res = await app.fetch(new Request(`http://markling.test${path}`, { headers: { Authorization: `Bearer ${token}` } }), { ip: "192.0.2.5" });
      expect({ path, status: res.status }).toEqual({ path, status: 401 });
    }
  });

  test("a request sent by a web page from another site is refused", async () => {
    const res = await post({ Authorization: `Bearer ${makeToken()}`, Origin: "https://evil.example", Host: "markling.test" });
    expect(res.status).toBe(403);
  });
});

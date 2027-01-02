import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { NoteIndex, type Backlink, type SearchResults } from "./search-index";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { copySamples } from "./test-samples";

const OUTSIDE = "HELIUM-OUTSIDE-SEARCH-9d1e";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;
let cookie: string;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-search-"));
  const notes = join(dataDir, "notes");
  await copySamples(notes);
  await writeFile(join(dataDir, "config.yaml"), `# ${OUTSIDE}\n`);
  await writeFile(join(notes, ".hidden.md"), `${OUTSIDE}\n`);
  await symlink(join(dataDir, "config.yaml"), join(notes, "escape.md"));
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

async function search(query: string, extra = ""): Promise<SearchResults & { indexing: boolean }> {
  const res = await get(`/api/search?q=${encodeURIComponent(query)}${extra}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return (await res.json()) as SearchResults & { indexing: boolean };
}

async function backlinks(path: string): Promise<Backlink[]> {
  const res = await get(`/api/backlinks?path=${encodeURIComponent(path)}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { backlinks: Backlink[] }).backlinks;
}

describe("search", () => {
  test("needs a session", async () => {
    expect((await get("/api/search?q=basil", false)).status).toBe(401);
    expect((await get("/api/backlinks?path=Welcome", false)).status).toBe(401);
    expect((await get("/api/tags", false)).status).toBe(401);
    expect((await get("/api/changes", false)).status).toBe(401);
    expect((await get("/api/counts?today=2026-12-02", false)).status).toBe(401);
  });

  test("the menu's counts: due tasks at the time the device gives, missing files; anything but a date, with a time or not, is refused", async () => {
    const res = await get("/api/counts?now=2026-12-02%2010:00");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ due: index.dueCounts("2026-12-02 10:00"), next: index.nextOverdue("2026-12-02 10:00"), missingFiles: index.missingFiles().length, indexing: false });
    for (const bad of ["", "today", "2026/12/02", "2026-12-02 9:00", "2026-02-30"]) {
      expect((await get(`/api/counts?now=${encodeURIComponent(bad)}`)).status).toBe(400);
    }
    // A page from before the update.
    expect((await get("/api/counts?today=2026-12-02")).status).toBe(200);
  });

  test("returns name, folder and a snippet, best match first", async () => {
    const body = await search("garden");
    expect(body.indexing).toBe(false);
    expect(body.results[0]).toMatchObject({ path: "Projects/Garden plan", name: "Garden plan", folder: "Projects" });
    expect(body.results.every((r) => typeof r.snippet === "string")).toBe(true);
  });

  test("sorted as asked: by name, by modification time; an unknown sort is relevance", async () => {
    const names = (r: SearchResults) => r.results.map((n) => n.name);
    const byName = names(await search("garden", "&sort=name"));
    expect(byName).toEqual([...byName].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    const modified = (await search("garden", "&sort=modified")).results.map((n) => n.modified);
    expect(modified).toEqual([...modified].sort((a, b) => b - a));
    expect(names(await search("garden", "&sort=nonsense"))).toEqual(names(await search("garden")));
  });

  test("tags with their number of notes", async () => {
    const res = await get("/api/tags");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { tags } = (await res.json()) as { tags: { tag: string; notes: number }[] };
    expect(tags).toContainEqual({ tag: "garden", notes: 2 });
  });

  test("words, phrases and tags", async () => {
    expect((await search(`"clear sky"`)).results.map((r) => r.path)).toEqual(["Journal/2026-11-25"]);
    expect((await search("#recipe")).results.map((r) => r.path)).toEqual(["Recipes/Pasta al pomodoro"]);
  });

  test("attachments by name, after the notes, with the notes that use them", async () => {
    const body = await search("hills");
    expect(body.results.map((r) => r.path)).toEqual(["Welcome"]);
    expect(body.files.map((f) => [f.path, f.usedIn.map((n) => n.path)])).toEqual([["Attachments/hills-at-sunset.png", ["Welcome"]]]);
    expect(body.moreFiles).toBe(false);
    expect((await search("#samples hills")).files).toEqual([]);
  });

  test("attributes and tasks", async () => {
    expect((await search("status:active")).results.map((r) => r.path)).toEqual(["Projects/Garden plan"]);
    const body = await search("is:open #journal");
    expect(body.results).toEqual([]);
    expect(body.files).toEqual([]);
    expect(body.tasks.map((t) => [t.path, t.line, t.text.replace(/[\uE000\uE001]/g, ""), t.state])).toEqual([
      ["Journal/2026-11-24", 4, "Call the hardware shop about timber", "open"],
      ["Journal/2026-11-25", 5, "Write the seed list into Garden plan", "open"],
    ]);
    expect(body.tasks[0]!.due).toBe("2026-11-26");
    expect(body.moreTasks).toBe(false);
  });

  test("an empty query finds nothing", async () => {
    expect((await search("")).results).toEqual([]);
    expect((await search("   ")).results).toEqual([]);
  });

  test("limit is honoured and capped", async () => {
    const body = await search("the", "&limit=1");
    expect(body.results.length).toBe(1);
    expect(body.more).toBe(true);
    expect((await search("the", "&limit=-5")).results.length).toBeGreaterThan(0);
    // Up to 1,000 of each kind, for "Show more".
    expect((await search("is:task", "&limit=1000")).tasks.length).toBe(16);
    expect((await search("is:task", "&limit=5000")).moreTasks).toBe(false);
  });

  test("never returns hidden files or files outside the notes folder", async () => {
    expect((await search(OUTSIDE)).results).toEqual([]);
    expect((await search("outside search")).results).toEqual([]);
  });

  test("a note saved through the API is found at once", async () => {
    const res = await api.fetch(
      new Request(`http://helium.test/api/note?path=${encodeURIComponent("Fresh note")}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ content: "# Fresh note\n\nloquat and [[Garden plan]]\n", base: null }),
      }),
      {},
    );
    expect(res.status).toBe(200);
    expect((await search("loquat")).results.map((r) => r.path)).toEqual(["Fresh note"]);
    expect((await backlinks("Projects/Garden plan")).map((b) => b.path)).toContain("Fresh note");
  });
});

describe("backlinks", () => {
  test("lists the linking notes with the line holding the link", async () => {
    const links = await backlinks("Work/Ideas");
    expect(links).toEqual([
      {
        path: "Welcome",
        name: "Welcome",
        folder: "",
        line: 11,
        context: 'Two notes are both called "Ideas": Work/Ideas and the garden ideas.',
      },
    ]);
  });

  test("a note nobody links to, or a missing one, has none; no path is refused", async () => {
    expect(await backlinks("Journal/2026-11-25")).toEqual([
      expect.objectContaining({ path: "Welcome" }),
    ]);
    expect(await backlinks("Nowhere")).toEqual([]);
    expect((await get("/api/backlinks")).status).toBe(400);
  });

  test("lists the notes and files the note links to", async () => {
    const res = await get(`/api/backlinks?path=${encodeURIComponent("Work/Ideas")}`);
    expect(((await res.json()) as { linksTo: unknown }).linksTo).toEqual({ notes: ["Markdown showcase"], files: [] });
    const garden = await get(`/api/backlinks?path=${encodeURIComponent("Projects/Garden plan")}`);
    const { linksTo } = (await garden.json()) as { linksTo: { notes: string[]; files: string[] } };
    expect(linksTo.notes).toEqual(["Projects/Ideas"]);
    expect(linksTo.files).toHaveLength(3);
    const none = await get("/api/backlinks?path=Nowhere");
    expect(((await none.json()) as { linksTo: unknown }).linksTo).toEqual({ notes: [], files: [] });
  });
});

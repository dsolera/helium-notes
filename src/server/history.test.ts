import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { parseVersionName, safeSourceName, stamp, thinned, tokenSource, type Source, type Version } from "./history";
import { noteVersion } from "./note-files";
import { NoteStore } from "./note-store";
import { NoteIndex } from "./search-index";
import { copySamples } from "./test-samples";

const PHONE: Source = { name: "Chrome on Android", key: "app:1:edit-a" };
const LAPTOP: Source = { name: "Firefox on Linux", key: "app:2:edit-b" };
const START = Date.parse("2026-12-12T10:00:00Z");
const MINUTE = 60_000;
const DAY = 86_400_000;

let dataDir: string;
let notes: string;
let index: NoteIndex;
let store: NoteStore;
let clock: number;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-history-"));
  notes = join(dataDir, "notes");
  await copySamples(notes);
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  clock = START;
  store = new NoteStore(dataDir, index, undefined, { now: () => clock, log: () => {} });
});

afterEach(async () => {
  index.close();
  await rm(dataDir, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(notes, path + ".md"), "utf8");
const exists = (path: string) => stat(join(notes, path)).then(() => true, () => false);

async function save(path: string, content: string, source = PHONE) {
  const base = await read(path).then(noteVersion, () => null);
  const saved = await store.save(path, content, base, undefined, source);
  if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
  return saved;
}

/** The versions' sources and contents, newest first. */
async function versions(path: string): Promise<{ source: string; content: string }[]> {
  const list = await store.versions(path);
  return Promise.all(list.map(async (v) => ({ source: v.source, content: (await store.readVersion(path, v.id))! })));
}

describe("names", () => {
  test("times are UTC to the second, with - for colons; sources are made safe for SMB", () => {
    expect(stamp(Date.parse("2026-12-12T10:30:05.900Z"))).toBe("2026-12-12T10-30-05Z");
    expect(parseVersionName("2026-12-12T10-30-05Z_Chrome on Android.md")).toEqual({ time: Date.parse("2026-12-12T10:30:05Z"), n: 1, source: "Chrome on Android" });
    expect(parseVersionName("2026-12-12T10-30-05Z-3_outside.md")?.n).toBe(3);
    expect(parseVersionName("../x.md")).toBeNull();
    expect(safeSourceName('Claude: "laptop"/work (MCP)')).toBe("Claude- -laptop--work (MCP)");
    expect(safeSourceName("...")).toBe("unknown");
    expect(tokenSource({ id: "t1", name: "Claude Code" }, "MCP")).toEqual({ name: "Claude Code (MCP)", key: "MCP:t1" });
  });
});

describe("versions", () => {
  test("a note's first save in Helium Notes keeps what was on disk, as already there, then the new content", async () => {
    const before = await read("Projects/Ideas");
    await save("Projects/Ideas", "# Ideas\n\nOne.\n");
    expect(await versions("Projects/Ideas")).toEqual([
      { source: "Chrome on Android", content: "# Ideas\n\nOne.\n" },
      { source: "existing", content: before },
    ]);
    const folder = join(dataDir, "history", "Projects", "Ideas.md");
    expect((await readdir(folder)).every((n) => n.endsWith(".md"))).toBe(true);
  });

  test("a new note's first save is its first version", async () => {
    await save("Projects/New one", "# New one\n");
    expect(await versions("Projects/New one")).toEqual([{ source: "Chrome on Android", content: "# New one\n" }]);
  });

  test("saves from one editor within the interval replace its version; after it, or from another source, a new one", async () => {
    await save("Projects/New one", "a\n");
    clock += 3 * MINUTE;
    await save("Projects/New one", "ab\n");
    clock += 3 * MINUTE;
    await save("Projects/New one", "abc\n");
    expect((await versions("Projects/New one")).map((v) => v.content)).toEqual(["abc\n"]);
    // Ten minutes after the version started: a new one.
    clock += 5 * MINUTE;
    await save("Projects/New one", "abcd\n");
    expect((await versions("Projects/New one")).map((v) => v.content)).toEqual(["abcd\n", "abc\n"]);
    // Another device: never merged.
    clock += MINUTE;
    await save("Projects/New one", "abcde\n", LAPTOP);
    clock += MINUTE;
    await save("Projects/New one", "abcdef\n");
    expect((await versions("Projects/New one")).map((v) => v.source)).toEqual(["Chrome on Android", "Firefox on Linux", "Chrome on Android", "Chrome on Android"]);
  });

  test("another editor on the same device starts a new version; saving the same content adds none", async () => {
    await save("Projects/New one", "a\n");
    clock += MINUTE;
    await save("Projects/New one", "b\n", { ...PHONE, key: "app:1:edit-c" });
    clock += MINUTE;
    await save("Projects/New one", "b\n", { ...PHONE, key: "app:1:edit-d" });
    expect((await versions("Projects/New one")).map((v) => v.content)).toEqual(["b\n", "a\n"]);
  });

  test("a change made outside Helium Notes between saves is kept before the next save, and ends the version open", async () => {
    await save("Projects/New one", "mine\n");
    clock += MINUTE;
    await writeFile(join(notes, "Projects", "New one.md"), "theirs\n");
    await save("Projects/New one", "mine again\n");
    expect(await versions("Projects/New one")).toEqual([
      { source: "Chrome on Android", content: "mine again\n" },
      { source: "outside", content: "theirs\n" },
      { source: "Chrome on Android", content: "mine\n" },
    ]);
  });

  test("two versions in the same second get numbered names, in order", async () => {
    await save("Projects/New one", "a\n");
    await save("Projects/New one", "b\n", LAPTOP);
    const list = await store.versions("Projects/New one");
    expect(list.map((v) => v.id)).toEqual([`${stamp(START)}-2_Firefox on Linux.md`, `${stamp(START)}_Chrome on Android.md`]);
  });

  test("appending keeps versions too", async () => {
    await store.append("Projects/Ideas", "- one more", undefined, PHONE);
    const list = await versions("Projects/Ideas");
    expect(list.map((v) => v.source)).toEqual(["Chrome on Android", "existing"]);
    expect(list[0]!.content).toEndWith("- one more\n");
  });

  describe("a note that is not UTF-8 (written elsewhere in Latin-1)", () => {
    // "Café menu" in Latin-1: é is the single byte 0xE9, which UTF-8 cannot read.
    const LATIN1 = new Uint8Array([...Buffer.from("# Caf"), 0xe9, ...Buffer.from(" menu\n")]);
    /** The bytes of the note's versions, newest first. */
    const versionBytes = async (path: string) => {
      const list = await store.versions(path);
      return Promise.all(list.map((v) => readFile(join(dataDir, "history", path + ".md", v.id))));
    };

    test("its bytes are kept as they were before a save writes it as UTF-8, and the log says so", async () => {
      const logged: string[] = [];
      store = new NoteStore(dataDir, index, undefined, { now: () => clock, log: (m) => logged.push(m) });
      await writeFile(join(notes, "Menu.md"), LATIN1);
      const shown = await read("Menu");
      expect(shown).toBe("# Caf� menu\n");
      await save("Menu", "# Café menu\n");
      expect(await read("Menu")).toBe("# Café menu\n");
      const [saved, existing] = await versionBytes("Menu");
      expect(new Uint8Array(existing!)).toEqual(LATIN1);
      expect(saved!.toString("utf8")).toBe("# Café menu\n");
      expect(logged.some((m) => m.includes("Menu is not UTF-8"))).toBe(true);
      // Once there, not kept again: the next save adds its own version only.
      clock += DAY;
      await save("Menu", "# Café menu\n\nSoup\n");
      expect((await store.versions("Menu")).map((v) => v.source)).toEqual(["Chrome on Android", "Chrome on Android", "existing"]);
    });

    test("ticking a list and deleting it keep the bytes too", async () => {
      await writeFile(join(notes, "Menu.md"), Buffer.concat([Buffer.from(LATIN1), Buffer.from("\n[list: checklist]\n\n- [ ] soup\n")]));
      const ticked = await store.editList("Menu", 0, { op: "check", item: 0, text: "soup" }, PHONE);
      expect(ticked.ok).toBe(true);
      expect(new Uint8Array((await versionBytes("Menu")).at(-1)!).slice(0, LATIN1.length)).toEqual(LATIN1);

      await writeFile(join(notes, "Other.md"), LATIN1);
      const deleted = await store.delete("Other", noteVersion(await read("Other")), [], PHONE);
      expect(deleted.ok).toBe(true);
      const entry = (deleted as { bin: string }).bin;
      const kept = await readdir(join(dataDir, "bin", entry, "notes", "Other.md"));
      expect(new Uint8Array(await readFile(join(dataDir, "bin", entry, "notes", "Other.md", kept[0]!)))).toEqual(LATIN1);
    });

    test("a note in UTF-8 is kept as text, as before", async () => {
      await save("Projects/Ideas", "changed\n");
      const [, existing] = await versionBytes("Projects/Ideas");
      expect(existing!.toString("utf8")).toBe(await Bun.file(join(dataDir, "history", "Projects/Ideas.md", (await store.versions("Projects/Ideas"))[1]!.id)).text());
    });
  });

  test("one version can be deleted; the folder goes with the last", async () => {
    await save("Projects/New one", "a\n");
    const [v] = await store.versions("Projects/New one");
    expect(await store.deleteVersion("Projects/New one", v!.id)).toEqual({ ok: true });
    expect(await store.versions("Projects/New one")).toEqual([]);
    expect(await exists("../history/Projects")).toBe(false);
    expect(await store.deleteVersion("Projects/New one", "../../config.yaml")).toEqual({ ok: false, error: "not_found" });
  });
});

describe("renaming", () => {
  test("the history moves with the note, and the notes whose links change get versions of their own", async () => {
    await save("Projects/Ideas", (await read("Projects/Ideas")) + "\nFirst.\n");
    const welcome = await read("Welcome");
    const renamed = await store.rename("Projects/Garden plan", "Projects/Vegetable garden", noteVersion(await read("Projects/Garden plan")), [], LAPTOP);
    expect(renamed.ok).toBe(true);
    expect(await store.versions("Projects/Garden plan")).toEqual([]);
    expect((await versions("Projects/Vegetable garden")).map((v) => v.source)).toEqual(["existing"]);
    // Welcome links to it: what it was, then the rewritten link, from the device that renamed.
    if (renamed.ok && renamed.updated.includes("Welcome")) {
      const list = await versions("Welcome");
      expect(list.map((v) => v.source)).toEqual(["Firefox on Linux", "existing"]);
      expect(list[1]!.content).toBe(welcome);
      expect(list[0]!.content).toContain("Vegetable garden");
    }
    // The link rewrite in Ideas is a version of its own, not merged into the edit before it.
    expect((await versions("Projects/Ideas")).length).toBe(3);
  });

  test("a history already at the new path is merged with the note's", async () => {
    await save("Projects/Old", "old\n");
    await rm(join(notes, "Projects", "Old.md")); // Deleted outside Helium Notes: its history stays.
    clock += MINUTE;
    await save("Projects/Other", "other\n");
    const done = await store.rename("Projects/Other", "Projects/Old", noteVersion("other\n"), [], PHONE);
    expect(done.ok).toBe(true);
    expect((await versions("Projects/Old")).map((v) => v.content)).toEqual(["other\n", "old\n"]);
  });
});

describe("the bin", () => {
  const GARDEN_FILES = ["Projects/Attachments/garden-layout.svg", "Projects/Attachments/seedlings.png"];

  test("a deleted note goes there with its history and the attachments deleted with it", async () => {
    const content = await read("Projects/Garden plan");
    const deleted = await store.delete("Projects/Garden plan", noteVersion(content), GARDEN_FILES, PHONE);
    if (!deleted.ok) throw new Error(deleted.error);
    expect(deleted.bin).toBe(`${stamp(START)}_Chrome on Android`);
    expect(await exists("Projects/Garden plan.md")).toBe(false);
    expect(await exists("../history/Projects/Garden plan.md")).toBe(false);
    const { entries, orphans } = await store.binList();
    expect(orphans).toEqual([]);
    expect(entries).toEqual([
      {
        id: deleted.bin!,
        time: START,
        source: "Chrome on Android",
        // Kept from disk, with the file's own time.
        notes: [{ path: "Projects/Garden plan", modified: expect.any(Number), versions: 1 }],
        files: deleted.deleted.map((path) => ({ path, size: expect.any(Number) })),
      },
    ]);
    const [v] = await store.binVersions(deleted.bin!, "Projects/Garden plan");
    expect(await store.binReadVersion(deleted.bin!, "Projects/Garden plan", v!.id)).toBe(content);
    expect(await store.binFilePath(deleted.bin!, "../../config.yaml")).toBeNull();
  });

  test("restoring puts the note, its history and its files back, and empties the entry", async () => {
    const content = await read("Projects/Garden plan");
    await save("Projects/Garden plan", content + "\nMore.\n");
    const deleted = await store.delete("Projects/Garden plan", noteVersion(content + "\nMore.\n"), GARDEN_FILES, PHONE);
    if (!deleted.ok) throw new Error(deleted.error);
    const restored = await store.restore(deleted.bin!, {}, undefined, LAPTOP);
    expect(restored).toEqual({
      ok: true,
      notes: [{ from: "Projects/Garden plan", to: "Projects/Garden plan" }],
      files: GARDEN_FILES.map((f) => ({ from: f, to: f })),
      warnings: [],
    });
    expect(await read("Projects/Garden plan")).toBe(content + "\nMore.\n");
    expect((await versions("Projects/Garden plan")).map((v) => v.source)).toEqual(["Chrome on Android", "existing"]);
    for (const f of GARDEN_FILES) expect(await exists(f)).toBe(true);
    expect((await store.binList()).entries).toEqual([]);
  });

  test("a taken path needs a choice: Keep both numbers the restored note, Replace puts the current one in the bin", async () => {
    const content = await read("Projects/Garden plan");
    const deleted = await store.delete("Projects/Garden plan", noteVersion(content), [], PHONE);
    if (!deleted.ok) throw new Error(deleted.error);
    await save("Projects/Garden plan", "# A new plan\n");
    const clash = await store.restore(deleted.bin!, {}, undefined, PHONE);
    expect(clash).toEqual({ ok: false, error: "clash", clashes: [{ path: "Projects/Garden plan", kind: "note", links: expect.any(Number) }] });
    expect(await read("Projects/Garden plan")).toBe("# A new plan\n");

    const kept = await store.restore(deleted.bin!, { "Projects/Garden plan": "keep" }, undefined, PHONE);
    expect(kept.ok && kept.notes).toEqual([{ from: "Projects/Garden plan", to: "Projects/Garden plan 2" }]);
    expect(await read("Projects/Garden plan 2")).toBe(content);
    expect(await read("Projects/Garden plan")).toBe("# A new plan\n");

    // Deleted again, and restored over the new one this time.
    const again = await store.delete("Projects/Garden plan 2", noteVersion(content), [], PHONE);
    if (!again.ok) throw new Error(again.error);
    await rm(join(dataDir, "bin", again.bin!, "notes", "Projects", "Garden plan 2.md"), { recursive: true });
    const second = await store.delete("Projects/Garden plan", noteVersion("# A new plan\n"), [], PHONE);
    if (!second.ok) throw new Error(second.error);
    await save("Projects/Garden plan", "# Third\n");
    clock += 1000;
    const replaced = await store.restore(second.bin!, { "Projects/Garden plan": "replace" }, undefined, PHONE);
    expect(replaced.ok).toBe(true);
    expect(await read("Projects/Garden plan")).toBe("# A new plan\n");
    const binned = (await store.binList()).entries.find((e) => e.notes.some((n) => n.path === "Projects/Garden plan"));
    expect(binned).toBeDefined();
  });

  test("the same content there needs no choice", async () => {
    const content = await read("Projects/Garden plan");
    const deleted = await store.delete("Projects/Garden plan", noteVersion(content), [], PHONE);
    if (!deleted.ok) throw new Error(deleted.error);
    await writeFile(join(notes, "Projects", "Garden plan.md"), content);
    const restored = await store.restore(deleted.bin!, {}, undefined, PHONE);
    expect(restored.ok).toBe(true);
    expect((await store.binList()).entries).toEqual([]);
    expect((await versions("Projects/Garden plan")).length).toBeGreaterThan(0);
  });

  test("a file kept both ways is numbered, and the restored note's link follows it", async () => {
    const content = await read("Projects/Garden plan");
    const deleted = await store.delete("Projects/Garden plan", noteVersion(content), ["Projects/Attachments/seedlings.png"], PHONE);
    if (!deleted.ok) throw new Error(deleted.error);
    await writeFile(join(notes, "Projects", "Attachments", "seedlings.png"), "another picture");
    const clash = await store.restore(deleted.bin!, {}, undefined, PHONE);
    expect(clash.ok === false && clash.error === "clash" && clash.clashes).toEqual([{ path: "Projects/Attachments/seedlings.png", kind: "file", links: 0 }]);
    const restored = await store.restore(deleted.bin!, { "Projects/Attachments/seedlings.png": "keep" }, undefined, PHONE);
    expect(restored.ok && restored.files).toEqual([{ from: "Projects/Attachments/seedlings.png", to: "Projects/Attachments/seedlings 2.png" }]);
    expect(await read("Projects/Garden plan")).toContain("](Attachments/seedlings%202.png)");
    expect(await readFile(join(notes, "Projects", "Attachments", "seedlings.png"), "utf8")).toBe("another picture");
  });

  test("an attachment deleted alone gets an entry of its own, restored on its own", async () => {
    const deleted = await store.deleteAttachment("Projects/Attachments/seedlings.png", LAPTOP);
    if (!deleted.ok) throw new Error(deleted.error);
    const [entry] = (await store.binList()).entries;
    expect(entry).toEqual({ id: deleted.bin, time: START, source: "Firefox on Linux", notes: [], files: [{ path: "Projects/Attachments/seedlings.png", size: expect.any(Number) }] });
    expect((await store.restore(deleted.bin, {}, undefined, LAPTOP)).ok).toBe(true);
    expect(await exists("Projects/Attachments/seedlings.png")).toBe(true);
  });

  test("a new note discarded skips the bin, its history with it", async () => {
    await save("Journal/2026-12-12", "# 2026-12-12\n");
    const discarded = await store.delete("Journal/2026-12-12", noteVersion("# 2026-12-12\n"), [], PHONE, true);
    expect(discarded).toEqual({ ok: true, path: "Journal/2026-12-12", deleted: [], kept: [], bin: null });
    expect(await store.binList()).toEqual({ entries: [], orphans: [], keepMs: 30 * DAY });
  });

  test("a note removed outside Helium Notes is listed from its history, restored or deleted for good", async () => {
    await save("Projects/Ideas", "# Ideas\n\nKept.\n");
    await rm(join(notes, "Projects", "Ideas.md"));
    expect((await store.binList()).orphans).toEqual([{ path: "Projects/Ideas", modified: START, versions: 2 }]);
    expect(await store.restoreOrphan("Projects/Ideas", PHONE)).toEqual({ ok: true, path: "Projects/Ideas", version: noteVersion("# Ideas\n\nKept.\n") });
    expect(await read("Projects/Ideas")).toBe("# Ideas\n\nKept.\n");
    expect((await store.binList()).orphans).toEqual([]);
    expect(await store.deleteOrphan("Projects/Ideas")).toEqual({ ok: false, error: "exists" });
    await rm(join(notes, "Projects", "Ideas.md"));
    expect(await store.deleteOrphan("Projects/Ideas")).toEqual({ ok: true });
    expect(await store.versions("Projects/Ideas")).toEqual([]);
  });

  test("upkeep empties entries past their days and thins the history out", async () => {
    const deleted = await store.deleteAttachment("Projects/Attachments/seedlings.png", PHONE);
    await save("Projects/New one", "a\n");
    clock += 11 * MINUTE;
    await save("Projects/New one", "b\n");
    clock += 31 * DAY;
    const lines: string[] = [];
    store = new NoteStore(dataDir, index, undefined, { now: () => clock, log: (m) => lines.push(m) });
    await store.maintain();
    expect(deleted.ok && (await store.binList()).entries).toEqual([]);
    // Both older than a day, in different hours of the same day: the later one kept.
    expect((await versions("Projects/New one")).map((v) => v.content)).toEqual(["b\n"]);
    // The log names the notes thinned, with how many versions each lost.
    expect(lines).toContain("History: 1 earlier version thinned out: Projects/New one (1)");
  });
});

describe("thinning", () => {
  const H = 3_600_000;
  const v = (id: string, ago: number): Version => ({ id, time: START - ago, source: "x", size: 1 });

  test("all for a day, then one an hour for a week, one a day for a month, one a week, nothing past the maximum age", () => {
    const versions = [
      v("now", 0),
      v("2h", 2 * H),
      v("2d-a", 2 * DAY + 5 * MINUTE),
      v("2d-b", 2 * DAY + 10 * MINUTE),
      v("2d-c", 2 * DAY + 2 * H),
      v("10d-a", 10 * DAY),
      v("10d-b", 10 * DAY + 3 * H),
      v("old", 400 * DAY),
    ];
    expect([...thinned(versions, START, 365 * DAY, true)]).toEqual(["now", "2h", "2d-a", "2d-c", "10d-a"]);
  });

  test("a live note's latest version stays past the maximum age; an orphan's does not", () => {
    expect([...thinned([v("old", 400 * DAY)], START, 365 * DAY, true)]).toEqual(["old"]);
    expect([...thinned([v("old", 400 * DAY)], START, 365 * DAY, false)]).toEqual([]);
  });
});

describe("routes", () => {
  let auth: Auth;
  let api: ReturnType<typeof createApi>;
  let cookie: string;

  beforeEach(async () => {
    auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
    await auth.passwords.set("correct horse");
    cookie = `${SESSION_COOKIE}=${auth.sessions.create("Mozilla/5.0 (Linux; Android 14) Chrome/130.0", false).token}`;
    const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
    api = createApi(config, auth, index);
  });

  afterEach(() => auth.close());

  const call = (method: string, path: string, body?: unknown) =>
    api.request(path, { method, headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }, {});

  test("a save names the device; the history lists it and reads each version", async () => {
    const res = await call("PUT", "/api/note?path=Projects/New%20one", { content: "a\n", base: null, edit: "e1" });
    expect(res.status).toBe(200);
    const { versions, maxAgeMs } = (await (await call("GET", "/api/history?path=Projects/New%20one")).json()) as { versions: Version[]; maxAgeMs: number };
    expect(maxAgeMs).toBe(365 * DAY);
    expect(versions.map((v) => v.source)).toEqual(["Chrome on Android"]);
    const one = await call("GET", `/api/history/version?path=Projects/New%20one&id=${encodeURIComponent(versions[0]!.id)}`);
    expect(await one.json()).toEqual({ content: "a\n" });
    expect((await call("GET", "/api/history/version?path=Projects/New%20one&id=..%2F..%2Fconfig.yaml")).status).toBe(404);
  });

  test("delete, list, a clash, then restore", async () => {
    const base = noteVersion(await read("Projects/Ideas"));
    const deleted = (await (await call("DELETE", "/api/note?path=Projects/Ideas", { base })).json()) as { bin: string };
    await call("PUT", "/api/note?path=Projects/Ideas", { content: "new\n", base: null });
    const list = (await (await call("GET", "/api/bin")).json()) as { entries: { id: string }[] };
    expect(list.entries.map((e) => e.id)).toEqual([deleted.bin]);
    const clash = await call("POST", "/api/bin/restore", { id: deleted.bin });
    expect(clash.status).toBe(409);
    expect(((await clash.json()) as { clashes: unknown[] }).clashes).toHaveLength(1);
    expect((await call("POST", "/api/bin/restore", { id: deleted.bin, choices: { "Projects/Ideas": "maybe" } })).status).toBe(400);
    const restored = await call("POST", "/api/bin/restore", { id: deleted.bin, choices: { "Projects/Ideas": "keep" } });
    expect(await restored.json()).toEqual({ notes: [{ from: "Projects/Ideas", to: "Projects/Ideas 2" }], files: [], warnings: [] });
    expect((await call("DELETE", `/api/bin?id=${encodeURIComponent(deleted.bin)}`)).status).toBe(404);
  });

  test("without a session, nothing", async () => {
    for (const path of ["/api/history?path=Projects/Ideas", "/api/bin", "/api/bin/file?id=x&path=y"]) {
      expect((await api.request(path, {}, {})).status).toBe(401);
    }
  });
});

describe("paths from outside", () => {
  test("a path leading out of the history folder reaches nothing there: no listing, reading, deleting or restoring", async () => {
    // A folder outside the history folder that looks like a note's history.
    const outside = join(dataDir, "outside", "Secret.md");
    const id = "2026-12-12T10-00-00Z_outside.md";
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, id), "secret\n");
    for (const path of ["../outside/Secret", "Projects/../../outside/Secret", "./x", "a//b", "a\\b", ""]) {
      expect(await store.versions(path)).toEqual([]);
      expect(await store.readVersion(path, id)).toBeNull();
      expect(await store.deleteVersion(path, id)).toEqual({ ok: false, error: "not_found" });
      expect(await store.binFind(path)).toBeNull();
      expect(await store.deleteOrphan(path)).toEqual({ ok: false, error: "not_found" });
      expect(await store.restoreOrphan(path)).toEqual({ ok: false, error: "invalid_path" });
    }
    expect(await readFile(join(outside, id), "utf8")).toBe("secret\n");
  });
});

test("restoring a file or note named as a member of every object asks before replacing one there", async () => {
  await writeFile(join(notes, "constructor"), "old");
  await save("toString", "old\n");
  await index.rescan();
  const file = await store.deleteAttachment("constructor");
  const note = await store.delete("toString", noteVersion("old\n"));
  if (!file.ok || !note.ok) throw new Error("not deleted");
  await writeFile(join(notes, "constructor"), "new");
  await save("toString", "new\n");
  expect(await store.restore(file.bin)).toMatchObject({ ok: false, error: "clash" });
  expect(await store.restore(note.bin!)).toMatchObject({ ok: false, error: "clash" });
  expect(await readFile(join(notes, "constructor"), "utf8")).toBe("new");
  expect(await store.restore(file.bin, { constructor: "keep" } as never)).toMatchObject({ ok: true, files: [{ to: "constructor 2" }] });
});

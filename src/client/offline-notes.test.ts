/** Notes kept for reading offline (Requirements: 34). */
import { describe, expect, test } from "bun:test";
import { forgetNote, keepIndex, keepNote, keptIndex, keptNote, keptNotes, memoryStore, moveNote, syncKeptNotes, syncPlan, type ServerNote } from "./offline-notes";

const note = (content: string, version = "v1") => ({ content, version, modified: 1000 });

describe("keeping notes", () => {
  test("a note is kept as the server has it; the list is by path", async () => {
    const store = memoryStore();
    await keepNote("b", note("B"), store, 1);
    await keepNote("a", note("A"), store, 2);
    expect((await keptNotes(store)).map((n) => n.path)).toEqual(["a", "b"]);
    expect(await keptNote("a", store)).toEqual({ path: "a", content: "A", version: "v1", modified: 1000, kept: 2 });
    await keepNote("a", note("A2", "v2"), store, 3);
    expect(await keptNote("a", store)).toMatchObject({ content: "A2", version: "v2", kept: 3 });
  });

  test("no limit: every note stays", async () => {
    const store = memoryStore();
    for (let i = 0; i < 120; i++) await keepNote(`n${i}`, note("x".repeat(100_000)), store, i);
    expect(await keptNotes(store)).toHaveLength(120);
  });

  test("a renamed note moves; a deleted one is forgotten", async () => {
    const store = memoryStore();
    await keepNote("a", note("A"), store, 1);
    await moveNote("a", "x/a", store);
    expect(await keptNote("a", store)).toBeNull();
    expect(await keptNote("x/a", store)).toMatchObject({ path: "x/a", content: "A" });
    await forgetNote("x/a", store);
    expect(await keptNotes(store)).toEqual([]);
    await moveNote("missing", "y", store);
    expect(await keptNotes(store)).toEqual([]);
  });

  test("links resolve against the last list of notes, or the kept notes without one", async () => {
    const store = memoryStore();
    await keepNote("a", note("A"), store, 1);
    expect(await keptIndex(store)).toEqual({ notes: ["a"], files: [], kept: 0 });
    await keepIndex(["a", "b"], ["attachments/p.png"], store, 5);
    expect(await keptIndex(store)).toEqual({ notes: ["a", "b"], files: ["attachments/p.png"], kept: 5 });
  });
});

describe("notes in memory during a visit", () => {
  test("a note kept or read is there at once, and goes when forgotten", async () => {
    const { clearRecentNotes, keptNoteNow, keptIndexNow } = await import("./offline-notes");
    clearRecentNotes();
    const store = memoryStore();
    expect(keptNoteNow("Home")).toBeNull();
    await keepNote("Home", { content: "# Home", version: "1" }, store, 1);
    expect(keptNoteNow("Home")?.content).toBe("# Home");
    await keepNote("Other", { content: "x", version: "1" }, store, 2);
    expect(keptNoteNow("Other")?.content).toBe("x");
    await forgetNote("Other", store);
    expect(keptNoteNow("Other")).toBeNull();
    await keepIndex(["Home"], [], store, 3);
    expect(keptIndexNow()?.notes).toEqual(["Home"]);
    clearRecentNotes();
    expect(keptNoteNow("Home")).toBeNull();
    expect((await keptNote("Home", store))?.version).toBe("1");
    await keepNote("Home", { content: "# Home", version: "2" }, store);
    clearRecentNotes();
    await keptNote("Home", store);
    expect(keptNoteNow("Home")?.version).toBe("2");
  });

  test("a rename moves it", async () => {
    const { clearRecentNotes, keptNoteNow } = await import("./offline-notes");
    clearRecentNotes();
    const store = memoryStore();
    await keepNote("Old", { content: "x", version: "1" }, store);
    await moveNote("Old", "New", store);
    expect(keptNoteNow("Old")).toBeNull();
    expect(keptNoteNow("New")?.content).toBe("x");
  });
});

describe("syncing every note", () => {
  const server = (path: string, content: string, modified: number): ServerNote => ({ path, content, version: `v-${content}`, modified });

  test("the plan fetches notes not kept or changed since, and forgets those gone", () => {
    const listed = [
      { path: "Same", modified: 1 },
      { path: "Changed", modified: 3 },
      { path: "New", modified: 1 },
    ];
    const kept = [
      { path: "Same", modified: 1 },
      { path: "Changed", modified: 2 },
      { path: "Gone", modified: 1 },
      { path: "Unknown", modified: undefined },
    ];
    expect(syncPlan(listed, kept)).toEqual({ fetch: ["Changed", "New"], forget: ["Gone", "Unknown"] });
  });

  test("keeps the list, fetches in batches, and forgets the notes gone", async () => {
    const store = memoryStore();
    await keepNote("Gone", note("old"), store, 1);
    await keepNote("Same", { content: "same", version: "v-same", modified: 5 }, store, 1);
    const listed = [{ path: "Same", modified: 5 }, ...Array.from({ length: 150 }, (_, i) => ({ path: `N${i}`, modified: 7 }))];
    const asked: string[][] = [];
    const fetched = await syncKeptNotes(listed, ["Attachments/a.png"], async (paths) => (asked.push(paths), paths.map((p) => server(p, p, 7))), store, () => 10);
    expect(fetched).toBe(150);
    expect(asked.map((a) => a.length)).toEqual([100, 50]);
    expect(await keptNote("Gone", store)).toBeNull();
    expect(await keptNote("N3", store)).toEqual({ path: "N3", content: "N3", version: "v-N3", modified: 7, kept: 10 });
    expect(await keptNotes(store)).toHaveLength(151);
    expect(await keptIndex(store)).toMatchObject({ files: ["Attachments/a.png"], kept: 10 });
    // Nothing changed since: nothing fetched.
    expect(await syncKeptNotes(listed, [], async () => { throw new Error("asked"); }, store, () => 11)).toBe(0);
  });

  test("a copy kept meanwhile (opened or saved during the sync) is not replaced by an older answer", async () => {
    const store = memoryStore();
    let clock = 10;
    const fetched = await syncKeptNotes(
      [{ path: "A", modified: 2 }],
      [],
      async (paths) => {
        await keepNote("A", { content: "saved", version: "v-saved", modified: 3 }, store, 12);
        return paths.map((p) => server(p, "older", 2));
      },
      store,
      () => clock++,
    );
    expect(fetched).toBe(0);
    expect((await keptNote("A", store))?.content).toBe("saved");
  });
});

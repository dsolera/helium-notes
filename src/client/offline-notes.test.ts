/** Notes kept for reading offline (Requirements: 34). */
import { describe, expect, test } from "bun:test";
import { forgetNote, keepIndex, keepNote, keptIndex, keptNote, keptNotes, memoryStore, moveNote, toDrop } from "./offline-notes";

const note = (content: string, version = "v1") => ({ content, version, modified: 1000 });

describe("toDrop", () => {
  const notes = [
    { path: "a", content: "aaaa", opened: 1 },
    { path: "b", content: "bb", opened: 3 },
    { path: "c", content: "cc", opened: 2 },
  ];

  test("keeps the most recently opened notes up to the count", () => {
    expect(toDrop(notes, { maxNotes: 2, maxSize: null })).toEqual(["a"]);
  });

  test("keeps them up to the size, dropping the oldest first", () => {
    expect(toDrop(notes, { maxNotes: null, maxSize: 4 })).toEqual(["a"]);
    expect(toDrop(notes, { maxNotes: null, maxSize: 3 })).toEqual(["c", "a"]);
  });

  test("never drops the note just kept, even over the limit", () => {
    expect(toDrop(notes, { maxNotes: 0, maxSize: null }, "a")).toEqual(["b", "c"]);
  });

  test("no limits keeps everything (full offline reading)", () => {
    expect(toDrop(notes, { maxNotes: null, maxSize: null })).toEqual([]);
  });
});

describe("keeping notes", () => {
  test("an opened note is kept, first in the list", async () => {
    const store = memoryStore();
    await keepNote("a", note("A"), true, store, undefined, 1);
    await keepNote("b", note("B"), true, store, undefined, 2);
    expect((await keptNotes(store)).map((n) => n.path)).toEqual(["b", "a"]);
    expect(await keptNote("a", store)).toEqual({ path: "a", content: "A", version: "v1", modified: 1000, kept: 1, opened: 1 });
  });

  test("a save refreshes the copy but keeps when it was opened", async () => {
    const store = memoryStore();
    await keepNote("a", note("A"), true, store, undefined, 1);
    await keepNote("b", note("B"), true, store, undefined, 2);
    await keepNote("a", note("A2", "v2"), false, store, undefined, 3);
    const a = await keptNote("a", store);
    expect(a).toMatchObject({ content: "A2", version: "v2", kept: 3, opened: 1 });
    expect((await keptNotes(store)).map((n) => n.path)).toEqual(["b", "a"]);
  });

  test("the least recently opened notes are dropped over the limit", async () => {
    const store = memoryStore();
    const limits = { maxNotes: 2, maxSize: null };
    await keepNote("a", note("A"), true, store, limits, 1);
    await keepNote("b", note("B"), true, store, limits, 2);
    await keepNote("a", note("A"), true, store, limits, 3);
    await keepNote("c", note("C"), true, store, limits, 4);
    expect((await keptNotes(store)).map((n) => n.path)).toEqual(["c", "a"]);
  });

  test("a renamed note moves; a deleted one is forgotten", async () => {
    const store = memoryStore();
    await keepNote("a", note("A"), true, store, undefined, 1);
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
    await keepNote("a", note("A"), true, store, undefined, 1);
    expect(await keptIndex(store)).toEqual({ notes: ["a"], files: [], kept: 0 });
    await keepIndex(["a", "b"], ["attachments/p.png"], store, 5);
    expect(await keptIndex(store)).toEqual({ notes: ["a", "b"], files: ["attachments/p.png"], kept: 5 });
  });
});

describe("notes in memory during a visit", () => {
  test("a note kept or read is there at once, and goes when forgotten or dropped", async () => {
    const { clearRecentNotes, keptNoteNow, keptIndexNow } = await import("./offline-notes");
    clearRecentNotes();
    const store = memoryStore();
    expect(keptNoteNow("Home")).toBeNull();
    await keepNote("Home", { content: "# Home", version: "1" }, true, store, { maxNotes: 1, maxSize: null }, 1);
    expect(keptNoteNow("Home")?.content).toBe("# Home");
    await keepNote("Other", { content: "x", version: "1" }, true, store, { maxNotes: 1, maxSize: null }, 2);
    expect(keptNoteNow("Home")).toBeNull();
    await forgetNote("Other", store);
    expect(keptNoteNow("Other")).toBeNull();
    await keepIndex(["Home"], [], store, 3);
    expect(keptIndexNow()?.notes).toEqual(["Home"]);
    clearRecentNotes();
    expect(await keptNote("Home", store)).toBeNull();
    await keepNote("Home", { content: "# Home", version: "2" }, true, store);
    clearRecentNotes();
    await keptNote("Home", store);
    expect(keptNoteNow("Home")?.version).toBe("2");
  });

  test("a rename moves it", async () => {
    const { clearRecentNotes, keptNoteNow } = await import("./offline-notes");
    clearRecentNotes();
    const store = memoryStore();
    await keepNote("Old", { content: "x", version: "1" }, true, store);
    await moveNote("Old", "New", store);
    expect(keptNoteNow("Old")).toBeNull();
    expect(keptNoteNow("New")?.content).toBe("x");
  });
});

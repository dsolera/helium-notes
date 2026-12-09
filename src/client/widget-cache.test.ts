import { beforeEach, describe, expect, test } from "bun:test";
import { forgetNote, keepNote, keptWidgets, memoryStore } from "./offline-notes";
import { clearWidgetMemory, keepWidget, keptWidget, loadKeptWidgets, retainWidgets } from "./widget-cache";

beforeEach(clearWidgetMemory);

describe("widgets' last results", () => {
  test("kept in memory and on the device, read back after a reload", async () => {
    const store = memoryStore();
    await loadKeptWidgets("Home", store);
    expect(keptWidget("Home", "query\n\nis:open")).toBeNull();
    keepWidget("Home", "query\n\nis:open", { results: [1] }, store, 1000);
    expect(keptWidget("Home", "query\n\nis:open")).toEqual({ body: { results: [1] }, kept: 1000 });
    clearWidgetMemory();
    await loadKeptWidgets("Home", store);
    expect(keptWidget("Home", "query\n\nis:open")).toEqual({ body: { results: [1] }, kept: 1000 });
  });

  test("each widget of a note on its own", async () => {
    const store = memoryStore();
    keepWidget("Home", "a", 1, store, 1);
    keepWidget("Home", "b", 2, store, 2);
    expect((await keptWidgets("Home", store))?.widgets).toEqual({ a: { body: 1, kept: 1 }, b: { body: 2, kept: 2 } });
  });

  test("dropped with their note", async () => {
    const store = memoryStore();
    await keepNote("Home", { content: "x", version: "1" }, true, store);
    keepWidget("Home", "a", 1, store);
    await forgetNote("Home", store);
    expect(await keptWidgets("Home", store)).toBeNull();
  });

  test("dropped with a note the limits drop", async () => {
    const store = memoryStore();
    await keepNote("Old", { content: "x", version: "1" }, true, store, { maxNotes: 1, maxSize: null }, 1);
    keepWidget("Old", "a", 1, store);
    await keepNote("New", { content: "y", version: "1" }, true, store, { maxNotes: 1, maxSize: null }, 2);
    expect(await keptWidgets("Old", store)).toBeNull();
  });

  test("widgets no longer in the note are forgotten with the next results kept", async () => {
    const store = memoryStore();
    keepWidget("Home", "old", 1, store);
    keepWidget("Home", "kept", 2, store);
    retainWidgets("Home", new Set(["kept", "new"]));
    expect(keptWidget("Home", "old")).toBeNull();
    keepWidget("Home", "new", 3, store, 5);
    expect(Object.keys((await keptWidgets("Home", store))!.widgets).sort()).toEqual(["kept", "new"]);
  });
});

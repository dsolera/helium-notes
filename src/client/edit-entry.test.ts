/** The editor's step in the browser's history (Requirements: 5), on a history of its own. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { EditEntry, onEditEntry } from "./edit-entry";

const kept = { document: globalThis.document, history: globalThis.history, location: globalThis.location };
let entries: { state: unknown; url: string }[];
let at: number;
let touch: (key?: string) => void;
let entry: EditEntry;
let pops: unknown[];

/** The browser's Back and Forward: the step, then popstate, later. */
function go(by: number): Promise<void> {
  at += by;
  return Promise.resolve().then(() => void pops.push(entry.pop()));
}

beforeEach(() => {
  entries = [{ state: null, url: "/" }, { state: { inApp: true }, url: "/Plan" }];
  at = 1;
  pops = [];
  const listeners = new Set<(e: unknown) => void>();
  touch = (key) => listeners.forEach((l) => l({ key }));
  Object.assign(globalThis, {
    document: { addEventListener: (_: string, l: () => void) => listeners.add(l), removeEventListener: (_: string, l: () => void) => listeners.delete(l) },
    location: { get pathname() { return entries[at]!.url; }, search: "", get href() { return entries[at]!.url; } },
    history: {
      scrollRestoration: "auto",
      get state() { return entries[at]!.state; },
      pushState(state: unknown, _: string, url: string) { entries = [...entries.slice(0, ++at), { state, url }]; },
      back: () => void go(-1),
    },
  });
  entry = new EditEntry();
});
afterEach(() => void Object.assign(globalThis, kept));

test("Edit adds a step, and Back leaves the editor on the note's own", async () => {
  touch();
  entry.open();
  expect([at, onEditEntry()]).toEqual([2, true]);
  await go(-1);
  expect(pops).toEqual(["left"]);
  // Back once more is the page before: not this page's.
  await go(-1);
  expect(pops).toEqual(["left", null]);
});

test("Done takes the step back, before the address is changed", async () => {
  touch();
  entry.open();
  await entry.close();
  expect([at, onEditEntry()]).toEqual([1, false]);
  expect(pops).toEqual(["own"]);
  await entry.close();
  expect(at).toBe(1);
});

test("an editor opened by itself waits for a tap or key; Escape is none", async () => {
  entry.open();
  touch("Escape");
  expect(at).toBe(1);
  touch("a");
  expect(at).toBe(2);
  touch("b");
  expect(entries).toHaveLength(3);
});

test("Forward goes into the editor again, without another step", async () => {
  touch();
  entry.open();
  await go(-1);
  await go(1);
  expect(pops).toEqual(["left", "forward"]);
  entry.open();
  expect([at, entries.length]).toEqual([2, 3]);
});

test("after Back could not close it, the editor has its step again at the next tap", async () => {
  touch();
  entry.open();
  await go(-1);
  entry.open();
  expect(at).toBe(1);
  touch();
  expect([at, onEditEntry()]).toEqual([2, true]);
});

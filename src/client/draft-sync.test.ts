/** Edits left offline, sent once the server is back (draft-sync.ts, Requirements: 34). */
import { describe, expect, test } from "bun:test";
import { ApiError, NetworkError } from "./api";
import { adoptQuickNotes, editingNotes, sendDrafts, type PutNote } from "./draft-sync";
import type { Draft, DraftBase, DraftStore } from "./drafts";

function store(): DraftStore & { map: Map<string, Draft>; bases: Map<string, DraftBase> } {
  const map = new Map<string, Draft>();
  const bases = new Map<string, DraftBase>();
  return {
    map,
    bases,
    get: (p) => map.get(p) ?? null,
    set: (p, d) => void map.set(p, d),
    remove: (p) => void (map.delete(p), bases.delete(p)),
    getBase: (p) => bases.get(p) ?? null,
    setBase: (p, b) => void bases.set(p, b),
    paths: () => [...map.keys()],
  };
}

/** A server holding notes by path, each with a version, refusing a save over an older one. */
function server(notes: Record<string, [string, string]>, reachable = true) {
  const srv = { notes: new Map(Object.entries(notes)), reachable, n: 0 };
  const put: PutNote = async (path, content, base) => {
    if (!srv.reachable) throw new NetworkError("offline");
    const there = srv.notes.get(path);
    if (!there && base !== null) throw new ApiError(409, "conflict", { version: null, content: null });
    if (there && base !== there[1]) throw new ApiError(409, "conflict", { version: there[1], content: there[0], path });
    const next = `v${++srv.n}`;
    srv.notes.set(path, [content, next]);
    return { version: next };
  };
  return { srv, put };
}

const BASE = "# Plan\n\n- Beans\n- Peas\n";
const draft = (content: string, base: string | null): Draft => ({ content, base, updated: 0 });

describe("drafts sent once back online", () => {
  test("saved over their version, or merged with a change made elsewhere; overlapping ones stay", async () => {
    const drafts = store();
    const { srv, put } = server({
      Same: [BASE, "a1"],
      Changed: [BASE + "Water daily\n", "b2"],
      Clash: [BASE.replace("Beans", "French beans"), "c2"],
    });
    drafts.set("Same", draft(BASE + "Mine\n", "a1"));
    drafts.set("Changed", draft(BASE.replace("Peas", "Sweet peas"), "b1"));
    drafts.setBase("Changed", { version: "b1", content: BASE });
    drafts.set("Clash", draft(BASE.replace("Beans", "Runner beans"), "c1"));
    drafts.setBase("Clash", { version: "c1", content: BASE });
    // A note created offline: created. One open in an editor here: left to its saver.
    drafts.set("New", draft("New note", null));
    drafts.set("Open", draft("x", "o1"));
    editingNotes.add("Open");
    const sent = await sendDrafts(drafts, put);
    editingNotes.delete("Open");
    expect(sent).toEqual({ saved: ["Same", "New"], merged: ["Changed"], overlapping: ["Clash"], renamed: [] });
    expect(srv.notes.get("New")![0]).toBe("New note");
    expect(srv.notes.get("Same")![0]).toBe(BASE + "Mine\n");
    expect(srv.notes.get("Changed")![0]).toBe(BASE.replace("Peas", "Sweet peas") + "Water daily\n");
    expect(srv.notes.get("Clash")![0]).toBe(BASE.replace("Beans", "French beans"));
    expect(drafts.paths().sort()).toEqual(["Clash", "Open"]);
  });

  test("a note created offline whose name was taken meanwhile: created under the first free number", async () => {
    const drafts = store();
    const { srv, put } = server({ "Projects/Plan": ["Theirs", "a1"], "Projects/Plan 2": ["Also theirs", "b1"] });
    drafts.set("Projects/Plan", draft("Mine", null));
    expect((await sendDrafts(drafts, put)).renamed).toEqual([{ from: "Projects/Plan", to: "Projects/Plan 3" }]);
    expect(srv.notes.get("Projects/Plan 3")![0]).toBe("Mine");
    expect(srv.notes.get("Projects/Plan")![0]).toBe("Theirs");
    expect(drafts.paths()).toEqual([]);
    // Created already by a try whose answer was lost: that one.
    drafts.set("Projects/Plan", draft("Mine", null));
    expect((await sendDrafts(drafts, put)).renamed).toEqual([{ from: "Projects/Plan", to: "Projects/Plan 3" }]);
    expect(srv.notes.has("Projects/Plan 4")).toBe(false);
  });

  test("a save that reached the server already counts as saved", async () => {
    const drafts = store();
    const { put } = server({ Note: [BASE + "Mine\n", "v2"] });
    drafts.set("Note", draft(BASE + "Mine\n", "v1"));
    expect((await sendDrafts(drafts, put)).saved).toEqual(["Note"]);
    expect(drafts.paths()).toEqual([]);
  });

  test("a note open in an editor in another tab is left to that editor", async () => {
    const drafts = store();
    const { srv, put } = server({ Note: [BASE, "v1"], Other: [BASE, "w1"] });
    drafts.set("Note", draft(BASE + "Typing in the other tab\n", "v1"));
    drafts.set("Other", draft(BASE + "Left behind\n", "w1"));
    const sent = await sendDrafts(drafts, put, async () => new Set(["Note"]));
    expect(sent.saved).toEqual(["Other"]);
    expect(srv.notes.get("Note")![0]).toBe(BASE);
    expect(drafts.paths()).toEqual(["Note"]);
  });

  test("still offline: everything stays", async () => {
    const drafts = store();
    const { put } = server({ Note: [BASE, "v1"] }, false);
    drafts.set("Note", draft(BASE + "Mine\n", "v1"));
    expect(await sendDrafts(drafts, put)).toEqual({ saved: [], merged: [], overlapping: [], renamed: [] });
    expect(drafts.paths()).toEqual(["Note"]);
  });
});

test("quick notes left by an earlier version become notes created offline, then the old keys go", () => {
  const drafts = store();
  const at = new Date(2026, 11, 1, 14, 5).getTime();
  const old = new Map<string, string>([
    ["markling:quick-notes", JSON.stringify([{ id: "a", text: "First", written: at }, { id: "b", text: "Second\n", written: at }])],
    ["markling:quick-draft", JSON.stringify({ text: "  ", written: at })],
  ]);
  adoptQuickNotes(drafts, { getItem: (k) => old.get(k) ?? null, removeItem: (k) => void old.delete(k) });
  expect(drafts.paths()).toEqual(["2026-12-01 14.05", "2026-12-01 14.05 2"]);
  expect(drafts.get("2026-12-01 14.05")).toEqual({ content: "First\n", base: null, updated: at });
  expect(drafts.get("2026-12-01 14.05 2")?.content).toBe("Second\n");
  expect(old.size).toBe(0);
});

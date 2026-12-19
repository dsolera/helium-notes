/** Edits left offline, sent once the server is back (draft-sync.ts, Requirements: 34). */
import { describe, expect, test } from "bun:test";
import { ApiError, NetworkError } from "./api";
import { editingNotes, sendDrafts, type PutNote } from "./draft-sync";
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
    const [current, version] = srv.notes.get(path)!;
    if (base !== version) throw new ApiError(409, "conflict", { version, content: current });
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
    // A note not created yet, and one open in an editor here: left alone.
    drafts.set("New", draft("New note", null));
    drafts.set("Open", draft("x", "o1"));
    editingNotes.add("Open");
    const sent = await sendDrafts(drafts, put);
    editingNotes.delete("Open");
    expect(sent).toEqual({ saved: ["Same"], merged: ["Changed"], overlapping: ["Clash"] });
    expect(srv.notes.get("Same")![0]).toBe(BASE + "Mine\n");
    expect(srv.notes.get("Changed")![0]).toBe(BASE.replace("Peas", "Sweet peas") + "Water daily\n");
    expect(srv.notes.get("Clash")![0]).toBe(BASE.replace("Beans", "French beans"));
    expect(drafts.paths().sort()).toEqual(["Clash", "New", "Open"]);
  });

  test("a save that reached the server already counts as saved", async () => {
    const drafts = store();
    const { put } = server({ Note: [BASE + "Mine\n", "v2"] });
    drafts.set("Note", draft(BASE + "Mine\n", "v1"));
    expect((await sendDrafts(drafts, put)).saved).toEqual(["Note"]);
    expect(drafts.paths()).toEqual([]);
  });

  test("still offline: everything stays", async () => {
    const drafts = store();
    const { put } = server({ Note: [BASE, "v1"] }, false);
    drafts.set("Note", draft(BASE + "Mine\n", "v1"));
    expect(await sendDrafts(drafts, put)).toEqual({ saved: [], merged: [], overlapping: [] });
    expect(drafts.paths()).toEqual(["Note"]);
  });
});

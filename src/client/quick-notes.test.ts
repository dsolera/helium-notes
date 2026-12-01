/** Quick notes written offline (Requirements: 34): kept on the device, then saved as new notes. */
import { describe, expect, test } from "bun:test";
import {
  keepQuickDraft,
  keepQuickNote,
  pendingQuickNotes,
  quickDraft,
  quickNoteContent,
  sendQuickNote,
  sendQuickNotes,
  setQuickDraft,
  type CreateNote,
  type KeyValue,
} from "./quick-notes";

function memory(): KeyValue {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/** A server holding notes by path; refuses a name that is taken, answering what is there. */
function server(notes = new Map<string, string>()): { notes: Map<string, string>; create: CreateNote } {
  return {
    notes,
    create: async (path, content) => {
      const taken = notes.get(path);
      if (taken !== undefined) return { taken };
      notes.set(path, content);
      return null;
    },
  };
}

const at = (h: number, m: number) => new Date(2026, 11, 1, h, m).getTime();

describe("keeping quick notes", () => {
  test("keeps notes in order and ignores empty ones", () => {
    const store = memory();
    keepQuickNote("first", at(9, 0), store);
    keepQuickNote("  \n ", at(9, 1), store);
    keepQuickNote("second", at(9, 2), store);
    expect(pendingQuickNotes(store).map((n) => n.text)).toEqual(["first", "second"]);
  });

  test("text left in the box is kept as a note, once", () => {
    const store = memory();
    setQuickDraft({ text: "half written", written: at(10, 0) }, store);
    keepQuickDraft(store);
    keepQuickDraft(store);
    expect(quickDraft(store)).toBeNull();
    expect(pendingQuickNotes(store)).toMatchObject([{ text: "half written", written: at(10, 0) }]);
  });

  test("an empty box keeps no draft", () => {
    const store = memory();
    setQuickDraft({ text: "   ", written: at(10, 0) }, store);
    expect(quickDraft(store)).toBeNull();
  });

  test("damaged storage reads as nothing waiting", () => {
    const store = memory();
    store.setItem("markling:quick-notes", "{not json");
    expect(pendingQuickNotes(store)).toEqual([]);
  });
});

describe("sending quick notes", () => {
  test("each becomes a note named by when it was written, ending with a line break", async () => {
    const { notes, create } = server();
    expect(await sendQuickNote({ id: "a", text: "Buy seeds", written: at(14, 5) }, create)).toBe("2026-12-01 14.05");
    expect(notes.get("2026-12-01 14.05")).toBe("Buy seeds\n");
    expect(quickNoteContent("done\n")).toBe("done\n");
  });

  test("a taken name gets a number", async () => {
    const { notes, create } = server(new Map([["2026-12-01 14.05", "other\n"], ["2026-12-01 14.05 2", "other too\n"]]));
    expect(await sendQuickNote({ id: "a", text: "mine", written: at(14, 5) }, create)).toBe("2026-12-01 14.05 3");
    expect(notes.get("2026-12-01 14.05 3")).toBe("mine\n");
  });

  test("a name already holding the same text is this note, saved by an earlier try", async () => {
    const { notes, create } = server(new Map([["2026-12-01 14.05", "mine\n"]]));
    expect(await sendQuickNote({ id: "a", text: "mine", written: at(14, 5) }, create)).toBe("2026-12-01 14.05");
    expect(notes.size).toBe(1);
  });

  test("sends the oldest first and removes each once saved", async () => {
    const store = memory();
    keepQuickNote("later", at(9, 30), store);
    keepQuickNote("earlier", at(9, 0), store);
    const { notes, create } = server();
    expect(await sendQuickNotes(create, store)).toEqual(["2026-12-01 09.00", "2026-12-01 09.30"]);
    expect(pendingQuickNotes(store)).toEqual([]);
    expect([...notes.values()]).toEqual(["earlier\n", "later\n"]);
  });

  test("stops at a failure and keeps the rest for the next try", async () => {
    const store = memory();
    keepQuickNote("one", at(9, 0), store);
    keepQuickNote("two", at(9, 1), store);
    const { create } = server();
    let calls = 0;
    const flaky: CreateNote = async (path, content) => {
      if (++calls === 2) throw new Error("offline");
      return create(path, content);
    };
    expect(await sendQuickNotes(flaky, store)).toEqual(["2026-12-01 09.00"]);
    expect(pendingQuickNotes(store).map((n) => n.text)).toEqual(["two"]);
    expect(await sendQuickNotes(flaky, store)).toEqual(["2026-12-01 09.01"]);
    expect(pendingQuickNotes(store)).toEqual([]);
  });

  test("a call during a run joins it rather than sending twice; nothing waiting sends nothing", async () => {
    const store = memory();
    expect(await sendQuickNotes(server().create, store)).toEqual([]);
    keepQuickNote("once", at(9, 0), store);
    const { notes, create } = server();
    const [a, b] = await Promise.all([sendQuickNotes(create, store), sendQuickNotes(create, store)]);
    expect(a).toEqual(["2026-12-01 09.00"]);
    expect(b).toBe(a);
    expect(notes.size).toBe(1);
  });
});

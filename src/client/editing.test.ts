import { describe, expect, test } from "bun:test";
import type { Draft, DraftBase, DraftStore } from "./drafts";
import { ConflictError, NoteSaver, type SaveFn, type SaveState } from "./saver";
import { setTask } from "../shared/tasks";

describe("tasks", () => {
  const note = "# Tasks\n\n- [ ] one\n* [x] two\n  1. [ ] nested\n> - [ ] quoted\nnot a task [ ]\n";

  test("checks and unchecks only the marker on that line", () => {
    expect(setTask(note, 2, true)).toBe(note.replace("- [ ] one", "- [x] one"));
    expect(setTask(note, 3, false)).toBe(note.replace("* [x] two", "* [ ] two"));
    expect(setTask(note, 4, true)).toBe(note.replace("1. [ ] nested", "1. [x] nested"));
    expect(setTask(note, 5, true)).toBe(note.replace("> - [ ] quoted", "> - [x] quoted"));
  });

  test("ticking an in progress task makes it done; unticking a cancelled one opens it", () => {
    const states = "- [/] half [due: 2026-12-01]\n- [-] dropped\n";
    expect(setTask(states, 0, true, "2026-12-03")).toBe("- [x] half [due: 2026-12-01] [done: 2026-12-03]\n- [-] dropped\n");
    expect(setTask(states, 1, false, "2026-12-03")).toBe("- [/] half [due: 2026-12-01]\n- [ ] dropped\n");
  });

  test("keeps CRLF line endings", () => {
    expect(setTask("a\r\n- [ ] b\r\n", 1, true)).toBe("a\r\n- [x] b\r\n");
  });

  test("refuses lines that are not tasks", () => {
    expect(setTask(note, 0, true)).toBeNull();
    expect(setTask(note, 6, true)).toBeNull();
    expect(setTask(note, 99, true)).toBeNull();
  });

  describe("the done date", () => {
    const day = "2026-12-02";
    const tick = (line: string, checked = true) => setTask(line, 0, checked, day);
    expect(setTask("* [ ] a [due: 2026-12-01 9:00] [repeat: daily]", 0, true, "2026-12-01 09:30")).toBe(
      "* [x] a [due: 2026-12-01 9:00] [repeat: daily] [done: 2026-12-01 09:30]\n* [ ] a [due: 2026-12-02 09:00] [repeat: daily]",
    );

    test("ticking a task with a due date adds [done: …] at the end of its line", () => {
      expect(tick("- [ ] pay [due: 2026-11-28]")).toBe("- [x] pay [due: 2026-11-28] [done: 2026-12-02]");
      expect(tick("- [ ] pay [due: 2026/11/28] #bills  ")).toBe("- [x] pay [due: 2026/11/28] #bills [done: 2026-12-02]");
      expect(tick("1. [ ] pay [Due: 2026-11-28 14:30]")).toBe("1. [x] pay [Due: 2026-11-28 14:30] [done: 2026-12-02]");
    });

    test("with the time when the due date has one", () => {
      const at = (line: string) => setTask(line, 0, true, "2026-12-02 09:05");
      expect(at("- [ ] pay [due: 2026-11-28 14:30]")).toBe("- [x] pay [due: 2026-11-28 14:30] [done: 2026-12-02 09:05]");
      expect(at("- [ ] pay [due: 2026/11/28T14:30]")).toBe("- [x] pay [due: 2026/11/28T14:30] [done: 2026-12-02 09:05]");
      expect(at("- [ ] pay [due: 2026-11-28]")).toBe("- [x] pay [due: 2026-11-28] [done: 2026-12-02]");
      expect(at("- [ ] pay [due: 2026-11-28 25:00]")).toBe("- [x] pay [due: 2026-11-28 25:00]");
      // The next occurrence is after the day it was ticked, whatever the time.
      expect(at("- [ ] water [due: 2026-12-01 16:00] [repeat: daily]")).toBe(
        "- [x] water [due: 2026-12-01 16:00] [repeat: daily] [done: 2026-12-02 09:05]\n- [ ] water [due: 2026-12-03 16:00] [repeat: daily]",
      );
      expect(setTask("- [x] pay [due: 2026-11-28 14:30] [done: 2026-12-02 09:05]", 0, false, "2026-12-03 10:00")).toBe("- [ ] pay [due: 2026-11-28 14:30]");
    });

    test("only for a real due date on the task's own line, and never twice", () => {
      expect(tick("- [ ] no date")).toBe("- [x] no date");
      expect(tick("- [ ] someday [due: later]")).toBe("- [x] someday [due: later]");
      expect(tick("- [ ] code `[due: 2026-11-28]`")).toBe("- [x] code `[due: 2026-11-28]`");
      expect(tick("- [ ] pay [due: 2026-11-28] [done: 2026-11-30]")).toBe("- [x] pay [due: 2026-11-28] [done: 2026-11-30]");
      expect(setTask("- [ ] parent\n  - [ ] child [due: 2026-11-28]\n", 0, true, day)).toBe("- [x] parent\n  - [ ] child [due: 2026-11-28]\n");
    });

    test("unticking removes it, wherever it is on the line, and leaves the rest", () => {
      expect(tick("- [x] pay [due: 2026-11-28] [done: 2026-12-02]", false)).toBe("- [ ] pay [due: 2026-11-28]");
      expect(tick("- [x] pay [done: 2026-12-01] [due: 2026-11-28] #bills", false)).toBe("- [ ] pay [due: 2026-11-28] #bills");
      expect(tick("- [x] no due [done: 2026-12-01]", false)).toBe("- [ ] no due");
      expect(tick("- [x] code `[done: x]`", false)).toBe("- [ ] code `[done: x]`");
    });

    test("keeps the other lines and CRLF line endings", () => {
      expect(setTask("a\r\n- [ ] b [due: 2026-11-28]\r\nc\r\n", 1, true, day)).toBe("a\r\n- [x] b [due: 2026-11-28] [done: 2026-12-02]\r\nc\r\n");
      expect(setTask("a\r\n- [x] b [done: 2026-12-02]\r\n", 1, false, day)).toBe("a\r\n- [ ] b\r\n");
    });

    test("without a date, only the box changes", () => {
      expect(setTask("- [ ] pay [due: 2026-11-28]", 0, true)).toBe("- [x] pay [due: 2026-11-28]");
      expect(setTask("- [x] pay [done: 2026-12-02]", 0, false)).toBe("- [ ] pay [done: 2026-12-02]");
    });
  });

  describe("repeating tasks", () => {
    const day = "2026-12-02";

    test("ticked: done, and the next one, open, right under it", () => {
      expect(setTask("- [ ] Pay the rent [due: 2026-12-01] [repeat: monthly]\n", 0, true, day)).toBe(
        "- [x] Pay the rent [due: 2026-12-01] [repeat: monthly] [done: 2026-12-02]\n- [ ] Pay the rent [due: 2027-01-01] [repeat: monthly]\n",
      );
      // The attributes where they were written, the date in the style it was.
      expect(setTask("- [ ] Report [repeat: weekdays] [due: 2026/12/04 16:00] #work", 0, true, "2026-12-04")).toBe(
        "- [x] Report [repeat: weekdays] [due: 2026/12/04 16:00] #work [done: 2026-12-04]\n- [ ] Report [repeat: weekdays] [due: 2026/12/07 16:00] #work",
      );
    });

    test("ticked late: due after today, not overdue again", () => {
      expect(setTask("- [ ] Water [due: 2026-11-20] [repeat: every 3 days]", 0, true, day)).toBe(
        "- [x] Water [due: 2026-11-20] [repeat: every 3 days] [done: 2026-12-02]\n- [ ] Water [due: 2026-12-05] [repeat: every 3 days]",
      );
    });

    test("after its sub-items and continuation lines, at its own indentation", () => {
      const note = "- [ ] Rent [due: 2026-12-01] [repeat: monthly]\n  transfer from savings\n\n  - [ ] check the receipt\n- [ ] other\n";
      expect(setTask(note, 0, true, day)).toBe(
        "- [x] Rent [due: 2026-12-01] [repeat: monthly] [done: 2026-12-02]\n  transfer from savings\n\n  - [ ] check the receipt\n- [ ] Rent [due: 2027-01-01] [repeat: monthly]\n- [ ] other\n",
      );
      expect(setTask("- parent\n  - [ ] child [due: 2026-12-01] [repeat: daily]\n- next\n", 1, true, day)).toBe(
        "- parent\n  - [x] child [due: 2026-12-01] [repeat: daily] [done: 2026-12-02]\n  - [ ] child [due: 2026-12-03] [repeat: daily]\n- next\n",
      );
    });

    test("ticked again after unticking: no second copy; unticking keeps the copy", () => {
      const once = setTask("- [ ] Rent [due: 2026-12-01] [repeat: monthly]\n", 0, true, day)!;
      const unticked = setTask(once, 0, false, day)!;
      expect(unticked).toBe("- [ ] Rent [due: 2026-12-01] [repeat: monthly]\n- [ ] Rent [due: 2027-01-01] [repeat: monthly]\n");
      expect(setTask(unticked, 0, true, day)).toBe(once);
    });

    test("CRLF notes, and attributes in code left alone", () => {
      expect(setTask("- [ ] a [due: 2026-12-01] [repeat: yearly]\r\nb\r\n", 0, true, day)).toBe(
        "- [x] a [due: 2026-12-01] [repeat: yearly] [done: 2026-12-02]\r\n- [ ] a [due: 2027-12-01] [repeat: yearly]\r\nb\r\n",
      );
      expect(setTask("- [ ] a [due: 2026-12-01] `[repeat: daily]`", 0, true, day)).toBe("- [x] a [due: 2026-12-01] `[repeat: daily]` [done: 2026-12-02]");
    });

    test("no next one without a due date, with a repeat not understood, or from the editor's plain tick", () => {
      expect(setTask("- [ ] a [repeat: daily]", 0, true, day)).toBe("- [x] a [repeat: daily]");
      expect(setTask("- [ ] a [due: 2026-12-01] [repeat: now and then]", 0, true, day)).toBe("- [x] a [due: 2026-12-01] [repeat: now and then] [done: 2026-12-02]");
      expect(setTask("- [ ] a [due: 2026-12-01] [repeat: daily]", 0, true)).toBe("- [x] a [due: 2026-12-01] [repeat: daily]");
    });
  });
});

function memoryDrafts(): DraftStore & { map: Map<string, Draft>; bases: Map<string, DraftBase> } {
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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits until `done()` holds, for what the saver does on its own timers (autosave, retries).
 * A fixed wait failed now and then when the machine was busy and timers fired late; this one
 * gives up only after `limit` ms, and returns as soon as it can.
 */
async function until(done: () => boolean, limit = 2000): Promise<void> {
  const end = Date.now() + limit;
  while (!done()) {
    if (Date.now() > end) throw new Error(`not done after ${limit} ms`);
    await wait(5);
  }
}

/** A fake server holding one note. */
interface FakeServer {
  content: string | null;
  version: string | null;
  n: number;
  online: boolean;
  calls: { content: string; base: string | null }[];
  save: SaveFn;
}

function server(content: string | null): FakeServer {
  const s: FakeServer = {
    content,
    version: content === null ? null : "v0",
    n: 0,
    online: true,
    calls: [],
    save: async (text, base) => {
      s.calls.push({ content: text, base });
      await wait(5);
      if (!s.online) throw new TypeError("Failed to fetch");
      if (base !== s.version) throw new ConflictError({ version: s.version, content: s.content });
      s.content = text;
      s.version = `v${++s.n}`;
      return { version: s.version };
    },
  };
  return s;
}

function saver(srv: FakeServer, drafts = memoryDrafts(), saved: string | null = srv.content, merging = false, base: string | null = srv.version) {
  const states: SaveState[] = [];
  const conflicts: unknown[] = [];
  const merged: string[] = [];
  const s = new NoteSaver({
    path: "Note",
    base,
    saved,
    save: srv.save,
    drafts,
    onState: (st) => states.push(st),
    onConflict: (c, overlaps) => conflicts.push(overlaps === undefined ? c : { ...c, overlaps }),
    ...(merging ? { onMerged: (text: string) => void merged.push(text) } : {}),
    delay: 20,
    retryDelay: 30,
  });
  return { s, states, conflicts, drafts, merged };
}

describe("merging with changes made elsewhere", () => {
  const BASE = "# Plan\n\n- Beans\n- Peas\n";

  test("edits to other lines are merged, shown and saved over the other version", async () => {
    const srv = server(BASE);
    const { s, merged, conflicts, drafts } = saver(srv, memoryDrafts(), BASE, true);
    s.change(BASE.replace("Beans", "Broad beans"));
    // The text it started from is kept beside the draft, once.
    expect(drafts.bases.get("Note")).toEqual({ version: "v0", content: BASE });
    srv.content = BASE + "\nWater daily\n";
    srv.version = "vX";
    await until(() => s.current === "saved" && srv.version !== "vX");
    const both = BASE.replace("Beans", "Broad beans") + "\nWater daily\n";
    expect(merged).toEqual([both]);
    expect(srv.content).toBe(both);
    expect(srv.calls.at(-1)).toEqual({ content: both, base: "vX" });
    expect(conflicts).toEqual([]);
    expect(drafts.map.has("Note")).toBe(false);
    expect(drafts.bases.has("Note")).toBe(false);
  });

  test("the same lines changed on both sides: a conflict with the count; the rest kept whichever side wins there", async () => {
    const srv = server(BASE);
    const { s, conflicts } = saver(srv, memoryDrafts(), BASE, true);
    const mine = BASE.replace("Beans", "Runner beans").replace("# Plan", "# Plan 2027");
    s.change(mine);
    srv.content = BASE.replace("Beans", "French beans");
    srv.version = "vX";
    await until(() => s.current === "conflict");
    expect(conflicts).toEqual([{ version: "vX", content: BASE.replace("Beans", "French beans"), overlaps: 1 }]);
    await s.resolveOverlaps("theirs");
    expect(srv.content).toBe(BASE.replace("Beans", "French beans").replace("# Plan", "# Plan 2027"));
  });

  test("a change noticed before saving is merged at once", async () => {
    const srv = server(BASE);
    const { s, merged } = saver(srv, memoryDrafts(), BASE, true);
    s.change(BASE + "Mine\n");
    srv.content = "Top\n" + BASE;
    srv.version = "vX";
    s.reportConflict({ version: "vX", content: srv.content });
    expect(merged).toEqual(["Top\n" + BASE + "Mine\n"]);
    await until(() => s.current === "saved" && srv.content === "Top\n" + BASE + "Mine\n");
  });

  test("a draft restored from an older version merges with the text kept beside it", async () => {
    const srv = server(BASE.replace("Peas", "Sweet peas"));
    srv.version = "vX";
    const drafts = memoryDrafts();
    drafts.setBase("Note", { version: "v0", content: BASE });
    // As the note view restores it: its base version, its text unknown to the editor.
    const { s, merged } = saver(srv, drafts, null, true, "v0");
    s.change(BASE.replace("Beans", "Broad beans"));
    await until(() => s.current === "saved" && srv.version !== "vX");
    expect(merged[0]).toBe(BASE.replace("Beans", "Broad beans").replace("Peas", "Sweet peas"));
  });

  test("without the text it started from, or with the note deleted: a conflict as before", async () => {
    const srv = server(BASE);
    const { s, conflicts } = saver(srv, memoryDrafts(), null, true, "v0");
    s.change("mine");
    srv.content = "other";
    srv.version = "vX";
    await until(() => s.current === "conflict");
    expect(conflicts).toEqual([{ version: "vX", content: "other" }]);
  });
});

describe("autosave", () => {
  test("keeps a draft at once and saves after a pause, once for many changes", async () => {
    const srv = server("a");
    const { s, drafts } = saver(srv);
    s.change("ab");
    s.change("abc");
    expect(drafts.map.get("Note")?.content).toBe("abc");
    expect(srv.calls).toHaveLength(0);
    await until(() => s.current === "saved");
    expect(srv.calls).toEqual([{ content: "abc", base: "v0" }]);
    expect(srv.content).toBe("abc");
    expect(drafts.map.has("Note")).toBe(false);
    expect(s.current).toBe("saved");
  });

  test("flush saves at once; typing back to the saved text needs no save", async () => {
    const srv = server("a");
    const { s } = saver(srv);
    s.change("ab");
    await s.flush();
    expect(srv.content).toBe("ab");
    s.change("abc");
    s.change("ab");
    await s.flush();
    expect(srv.calls).toHaveLength(1);
  });

  test("changes made while saving are saved next, from the new version", async () => {
    const srv = server("a");
    const { s } = saver(srv);
    s.change("ab");
    const first = s.flush();
    s.change("abc");
    await first;
    await s.flush();
    expect(srv.calls).toEqual([
      { content: "ab", base: "v0" },
      { content: "abc", base: "v1" },
    ]);
    expect(s.isSaved).toBe(true);
  });

  test("never overwrites a note changed elsewhere; keeps the draft and stops", async () => {
    const srv = server("a");
    const { s, conflicts, drafts } = saver(srv);
    srv.content = "other";
    srv.version = "vX";
    s.change("mine");
    await s.flush();
    expect(srv.content).toBe("other");
    expect(s.current).toBe("conflict");
    expect(conflicts).toEqual([{ version: "vX", content: "other" }]);
    expect(drafts.map.get("Note")?.content).toBe("mine");
    s.change("mine!");
    await wait(40);
    expect(srv.calls).toHaveLength(1);

    await s.overwrite("vX");
    expect(srv.content).toBe("mine!");
    expect(drafts.map.has("Note")).toBe(false);
  });

  test("a change noticed before saving: reported at once, and saving pauses", async () => {
    const srv = server("a");
    const { s, conflicts, drafts } = saver(srv);
    s.change("mine");
    srv.content = "other";
    srv.version = "vX";
    s.reportConflict({ version: "vX", content: "other" });
    expect(s.current).toBe("conflict");
    expect(conflicts).toEqual([{ version: "vX", content: "other" }]);
    // Reported once, and the pending save never runs.
    s.reportConflict({ version: "vX", content: "other" });
    expect(conflicts).toHaveLength(1);
    await wait(40);
    expect(srv.calls).toHaveLength(0);
    expect(drafts.map.get("Note")?.content).toBe("mine");
  });

  test("keeping my version of a note deleted elsewhere, with nothing typed, saves what was shown", async () => {
    const srv = server("a");
    const { s } = saver(srv);
    srv.content = null;
    srv.version = null;
    s.reportConflict({ version: null, content: null });
    await s.overwrite(null);
    expect(srv.content as string | null).toBe("a");
  });

  test("busy while a save is on its way", async () => {
    const srv = server("a");
    const { s } = saver(srv);
    expect(s.busy).toBe(false);
    s.change("ab");
    const saving = s.flush();
    expect(s.busy).toBe(true);
    await saving;
    expect(s.busy).toBe(false);
  });

  test("taking the other version drops the edits", async () => {
    const srv = server("a");
    const { s, drafts } = saver(srv);
    srv.version = "vX";
    srv.content = "other";
    s.change("mine");
    await s.flush();
    s.takeOther("vX", "other");
    expect(s.isSaved).toBe(true);
    expect(drafts.map.has("Note")).toBe(false);
    s.change("other, edited");
    await s.flush();
    expect(srv.content).toBe("other, edited");
  });

  test("offline: keeps the draft and retries until the server is back", async () => {
    const srv = server("a");
    const { s, drafts, states } = saver(srv);
    srv.online = false;
    s.change("written offline");
    await s.flush();
    expect(s.current).toBe("offline");
    expect(drafts.map.get("Note")).toMatchObject({ content: "written offline", base: "v0" });
    srv.online = true;
    await until(() => s.current === "saved");
    expect(srv.content).toBe("written offline");
    expect(states.at(-1)).toBe("saved");
    expect(drafts.map.has("Note")).toBe(false);
  });

  test("leaving while offline: the last saved version and the draft are both known", async () => {
    const srv = server("a");
    const { s, drafts } = saver(srv);
    s.change("saved while online");
    await s.flush();
    srv.online = false;
    s.change("written offline");
    await s.flush();
    s.dispose();
    // The editor shows what the server has and offers the draft, based on that same version.
    expect({ version: s.version, content: s.savedContent }).toEqual({ version: srv.version, content: srv.content });
    expect(drafts.map.get("Note")).toMatchObject({ content: "written offline", base: srv.version });
    await wait(60);
    expect(srv.calls.length).toBe(2); // Disposed: no more retries.
  });

  test("a save whose answer was lost is not reported as a conflict on the next try", async () => {
    const srv = server("a");
    // The server writes the content, but the first answer never arrives (timed out).
    const save = srv.save;
    let loseAnswer = true;
    srv.save = async (text, base, keepalive) => {
      const result = await save(text, base, keepalive);
      if (loseAnswer) throw new TypeError("timed out");
      return result;
    };
    const { s, conflicts, drafts } = saver(srv);
    s.change("b");
    await s.flush();
    expect(s.current).toBe("offline");
    expect(srv.content).toBe("b");
    loseAnswer = false;
    // The retry sends the old base and gets a conflict with its own content.
    await until(() => s.current !== "offline" && s.current !== "saving");
    expect(conflicts).toEqual([]);
    expect(s.current).toBe("saved");
    expect(s.version).toBe(srv.version);
    expect(drafts.map.has("Note")).toBe(false);
  });

  describe("a save whose answer was lost, then more typed before the next try", () => {
    /** A server that saves the first text sent but whose answer never arrives (timed out). */
    function losingFirstAnswer(content: string) {
      const srv = server(content);
      const save = srv.save;
      let lose = true;
      srv.save = async (text, base, keepalive) => {
        const result = await save(text, base, keepalive);
        if (lose) {
          lose = false;
          throw new TypeError("timed out");
        }
        return result;
      };
      return srv;
    }

    test("lines added at the end: saved, never a conflict with its own text", async () => {
      const srv = losingFirstAnswer("# Plan\n\nIntro\n");
      const { s, conflicts, drafts } = saver(srv, memoryDrafts(), srv.content, true);
      s.change("# Plan\n\nIntro\nFirst line\n");
      await s.flush();
      expect(s.current).toBe("offline");
      expect(srv.content).toBe("# Plan\n\nIntro\nFirst line\n");
      s.change("# Plan\n\nIntro\nFirst line\nSecond line\n");
      await until(() => s.current === "saved");
      expect(conflicts).toEqual([]);
      expect(srv.content).toBe("# Plan\n\nIntro\nFirst line\nSecond line\n");
      expect(s.version).toBe(srv.version);
      expect(drafts.map.has("Note")).toBe(false);
    });

    test("the same line typed on: saved, never a conflict with its own text", async () => {
      const srv = losingFirstAnswer("Shopping: milk\n");
      const { s, conflicts, merged } = saver(srv, memoryDrafts(), srv.content, true);
      s.change("Shopping: milk, eggs\n");
      await s.flush();
      s.change("Shopping: milk, eggs, bread\n");
      await until(() => s.current === "saved");
      expect(conflicts).toEqual([]);
      expect(merged).toEqual([]); // Nothing to merge: the screen is left alone.
      expect(srv.content).toBe("Shopping: milk, eggs, bread\n");
    });

    test("a change made elsewhere is still one: merged, or a conflict", async () => {
      const srv = server("Shopping: milk\n");
      srv.online = false;
      const { s, conflicts } = saver(srv, memoryDrafts(), srv.content, true);
      s.change("Shopping: milk, eggs\n");
      await s.flush();
      expect(s.current).toBe("offline");
      // Not what this editor sent: someone else's text.
      srv.content = "Shopping: milk, butter\n";
      srv.version = "other";
      srv.online = true;
      await until(() => s.current === "conflict");
      expect(conflicts).toEqual([{ version: "other", content: "Shopping: milk, butter\n", overlaps: 1 }]);
    });
  });

  test("a new note is created by its first save, and not at all when nothing is typed", async () => {
    const srv = server(null);
    const untouched = saver(srv, memoryDrafts(), "# New\n\n");
    await untouched.s.flush();
    expect(srv.calls).toHaveLength(0);

    const { s } = saver(srv, memoryDrafts(), "# New\n\n");
    s.change("# New\n\nText");
    await s.flush();
    expect(srv.calls).toEqual([{ content: "# New\n\nText", base: null }]);
    expect(s.version).toBe("v1");
  });

  test("a new journal entry, opened with its saved content unknown, is created untouched", async () => {
    // As note-view.ts opens one: the editor hands the saver what it opened with.
    const srv = server(null);
    const { s } = saver(srv, memoryDrafts(), null);
    s.change("# 2026-12-04\n\n#journal\n");
    await s.flush();
    expect(srv.calls).toEqual([{ content: "# 2026-12-04\n\n#journal\n", base: null }]);
    expect(s.isSaved).toBe(true);
  });

  test("discarding drops unsaved edits and the draft, and reports what a save already made", async () => {
    const srv = server(null);
    const { s, drafts } = saver(srv, memoryDrafts(), "# New\n\n");
    s.change("# New\n\nText");
    expect(drafts.map.has("Note")).toBe(true);
    expect(await s.discard()).toBeNull(); // Never saved: nothing on the server.
    expect(drafts.map.has("Note")).toBe(false);
    s.change("# New\n\nMore"); // Ignored once discarded.
    await wait(60);
    expect(srv.calls).toHaveLength(0);

    // A save on its way when discarding: its version is reported, nothing more is saved.
    const srv2 = server(null);
    const two = saver(srv2, memoryDrafts(), "# New\n\n");
    two.s.change("# New\n\nText");
    const flushing = two.s.flush();
    two.s.change("# New\n\nText and more");
    expect(await two.s.discard()).toBe("v1");
    await flushing;
    await wait(60);
    expect(srv2.calls).toHaveLength(1);
    expect(two.drafts.map.has("Note")).toBe(false);
  });

  test("a restored draft whose base is unknown is saved, or reported as a conflict", async () => {
    const srv = server("a");
    const { s, conflicts } = saver(srv, memoryDrafts(), null);
    s.change("a");
    await s.flush();
    expect(srv.calls).toHaveLength(1);
    expect(conflicts).toHaveLength(0);
  });
});

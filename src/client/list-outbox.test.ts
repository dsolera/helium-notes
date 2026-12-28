/** List changes kept on the device and sent later (list-outbox.ts, Requirements: 49). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { applyListOp, readListOp } from "../shared/checklist";
import { createParser } from "../shared/markdown-parse";
import {
  listOpsWaiting,
  memoryOutbox,
  onListQueue,
  onListSync,
  queuedListOps,
  queueListOp,
  sendListOps,
  useOutboxStore,
  withQueuedListOps,
  type ListSync,
  type OutboxStore,
} from "./list-outbox";

const md = createParser();
const realFetch = globalThis.fetch;
const NOTE = "# Shop\n\n## Food [list: checklist]\n\n- [ ] Milk\n- [ ] Bread\n";

/** A server making list changes as Helium Notes' does: once per id, on the note as it is. */
function fakeServer(content = NOTE) {
  const server = { content, made: new Set<string>(), down: false, refuse: 0, bodies: [] as { ops: Record<string, unknown>[] }[] };
  globalThis.fetch = (async (_: unknown, init: RequestInit) => {
    if (server.down) throw new TypeError("Failed to fetch");
    const body = JSON.parse(String(init.body)) as { ops: Record<string, unknown>[] };
    server.bodies.push(body);
    if (server.refuse) return new Response(JSON.stringify({ error: "not_found" }), { status: server.refuse });
    const results = body.ops.map((o) => {
      const id = o.id as string;
      if (server.made.has(id)) return { id, status: "duplicate" };
      server.made.add(id);
      const r = applyListOp(md, server.content, o.block as number, readListOp(o)!, o.fence as string);
      if (!r.ok) return { id, status: "not_found" };
      server.content = r.content;
      return { id, status: r.gone ? "gone" : "applied" };
    });
    return new Response(JSON.stringify({ path: "Shop", content: server.content, version: "v", modified: 1, results }));
  }) as typeof fetch;
  return server;
}

let store: OutboxStore;
let syncs: ListSync[];
let stop: () => void;
beforeEach(() => {
  store = memoryOutbox();
  useOutboxStore(store);
  syncs = [];
  stop = onListSync((s) => syncs.push(s));
});
afterEach(() => {
  stop();
  globalThis.fetch = realFetch;
});

describe("the outbox", () => {
  test("a change is kept, sent with its id and the block's opening line, then forgotten", async () => {
    const server = fakeServer();
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "check", item: 0, text: "Milk" });
    await sendListOps();
    expect(server.content).toBe(NOTE.replace("- [ ] Milk", "- [x] Milk"));
    expect(server.bodies[0]!.ops[0]).toMatchObject({ op: "check", block: 0, head: "## Food [list: checklist]", item: 0, text: "Milk" });
    expect(server.bodies[0]!.ops[0]!.id).toMatch(/^[0-9a-f]{32}$/);
    expect(await store.all()).toEqual([]);
    expect(syncs).toEqual([{ path: "Shop", note: { content: server.content, version: "v", modified: 1 }, notMade: [], error: null }]);
  });

  test("offline: the changes wait, drawn over the note, then go together, each once", async () => {
    const server = fakeServer();
    server.down = true;
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "check", item: 0, text: "Milk" });
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "add", text: "Eggs" });
    await sendListOps();
    expect(queuedListOps("Shop")).toBe(2);
    expect(listOpsWaiting("Shop", 0)).toBe(2);
    expect(listOpsWaiting("Shop", 1)).toBe(0);
    const drawn = withQueuedListOps(md, "Shop", NOTE);
    expect(drawn).toBe("# Shop\n\n## Food [list: checklist]\n\n- [x] Milk\n- [ ] Bread\n- [ ] Eggs\n");
    // Over a note that has them already (sent, the answer lost): nothing more.
    expect(withQueuedListOps(md, "Shop", drawn)).toBe(drawn);
    server.down = false;
    await sendListOps();
    expect(server.content).toBe(drawn);
    expect(server.bodies).toHaveLength(1);
    expect(listOpsWaiting("Shop")).toBe(0);
    // The same ids sent again change nothing.
    const again = server.bodies[0]!;
    server.bodies = [];
    await realFetchLike(again);
    expect(server.content).toBe(drawn);
  });

  test("the note view hears of a change at once, and when none is left", async () => {
    const server = fakeServer();
    server.down = true;
    const counts: number[] = [];
    const off = onListQueue(() => counts.push(queuedListOps("Shop")));
    const kept = queueListOp("Shop", 0, "## Food [list: checklist]", { op: "check", item: 0, text: "Milk" });
    expect(counts).toEqual([1]);
    await kept;
    await sendListOps();
    expect(counts).toEqual([1]);
    server.down = false;
    await sendListOps();
    off();
    expect(counts).toEqual([1, 0]);
  });

  test("what could not be made is told, but not a removal of an item already gone", async () => {
    const server = fakeServer();
    server.content = NOTE.replace("- [ ] Bread\n", "");
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "check", item: 1, text: "Bread" });
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "remove", item: 1, text: "Bread" });
    await sendListOps();
    expect(syncs[0]!.notMade.map((e) => e.op.op)).toEqual(["check"]);
  });

  test("refused (the note gone): not sent again, and told", async () => {
    const server = fakeServer();
    server.refuse = 404;
    await queueListOp("Gone", 0, "## Food [list: checklist]", { op: "add", text: "Eggs" });
    await sendListOps();
    expect(queuedListOps("Gone")).toBe(0);
    expect(syncs[0]).toMatchObject({ path: "Gone", note: null });
    expect(syncs[0]!.error).toBeTruthy();
  });

  test("a note's changes go together, in the order made", async () => {
    const server = fakeServer();
    server.down = true;
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "add", text: "Eggs" });
    await queueListOp("Other", 0, "## Food [list: checklist]", { op: "add", text: "Nails" });
    await queueListOp("Shop", 0, "## Food [list: checklist]", { op: "add", text: "Rice" });
    server.down = false;
    await sendListOps();
    expect(server.bodies.map((b) => b.ops.map((o) => o.text))).toEqual([["Eggs"], ["Nails"], ["Rice"]]);
  });
});

/** Sends a body to the fake server again, as a second tab or a lost answer would. */
async function realFetchLike(body: unknown): Promise<void> {
  await globalThis.fetch("/api/note/list?path=Shop", { method: "POST", body: JSON.stringify(body) });
}

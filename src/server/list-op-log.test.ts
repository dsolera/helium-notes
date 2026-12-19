/** The list changes made, by id (list-op-log.ts): remembered a week, then forgotten. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isListOpId, LIST_OP_KEEP_MS, LIST_OPS_FILE, ListOpLog } from "./list-op-log";

let dir: string;
beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), "markling-list-ops-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

test("remembers ids across restarts, and forgets them after a week", async () => {
  let now = 1_000_000;
  const log = new ListOpLog(dir, () => now);
  expect(await log.has("change-1")).toBe(false);
  await log.record(["change-1"]);
  expect(await log.has("change-1")).toBe(true);
  // Read again from the file by a new server.
  expect(await new ListOpLog(dir, () => now).has("change-1")).toBe(true);
  now += LIST_OP_KEEP_MS;
  expect(await log.has("change-1")).toBe(false);
  // Dropped from the file at the next write.
  await log.record(["change-2"]);
  expect(Object.keys(JSON.parse(await readFile(join(dir, LIST_OPS_FILE), "utf8")))).toEqual(["change-2"]);
});

test("an unreadable file is a fresh start", async () => {
  await Bun.write(join(dir, LIST_OPS_FILE), "{not json");
  const log = new ListOpLog(dir);
  expect(await log.has("change-1")).toBe(false);
  await log.record(["change-1"]);
  expect(await log.has("change-1")).toBe(true);
});

test("ids are plain and short", () => {
  expect(isListOpId("0f3c9a1b2d4e5f60718293a4b5c6d7e8")).toBe(true);
  expect(isListOpId("short")).toBe(false);
  expect(isListOpId("../../etc")).toBe(false);
  expect(isListOpId("x".repeat(65))).toBe(false);
  expect(isListOpId(42)).toBe(false);
});

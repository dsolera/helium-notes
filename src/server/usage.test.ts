import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ignoreTest } from "./settings";
import { storageUsage } from "./usage";

let dataDir: string;
beforeEach(async () => (dataDir = await mkdtemp(join(tmpdir(), "helium-usage-"))));
afterEach(() => rm(dataDir, { recursive: true, force: true }));

async function put(path: string, bytes: number): Promise<void> {
  await mkdir(join(dataDir, path, ".."), { recursive: true });
  await writeFile(join(dataDir, path), "x".repeat(bytes));
}

test("notes, attachments and everything else, split as Helium Notes lists them", async () => {
  await put("notes/Home.md", 10);
  await put("notes/projects/Plan.md", 20);
  await put("notes/projects/attachments/photo.jpg", 300);
  await put("notes/.md", 1); // a dot file, skipped by the listing
  await put("notes/.trash/Old.md", 2);
  await put("notes/node_modules/x.js", 4); // ignored by config
  await put("notes/Draft.md~", 8); // ignored by config
  await put("templates/Default.md", 16);
  await put("config.yaml", 32);
  await put(".index.db", 64);
  await put(".auth/sessions.json", 128);
  await put("elsewhere/Note.md", 256); // a note only inside the notes folder
  await put("history/Home.md/2026-12-12T10-00-00Z_outside.md", 512);
  await put("bin/2026-12-12T10-00-00Z_x/files/a.png", 1024);
  await symlink(join(dataDir, "notes/projects/attachments/photo.jpg"), join(dataDir, "notes/link.jpg"));

  const usage = await storageUsage(dataDir, ignoreTest(["node_modules", "*~"]));
  expect(usage).toEqual({
    notes: { bytes: 30, files: 2 },
    attachments: { bytes: 300, files: 1 },
    history: { bytes: 512, files: 1 },
    bin: { bytes: 1024, files: 1 },
    other: { bytes: 1 + 2 + 4 + 8 + 16 + 32 + 64 + 128 + 256, files: 9 },
  });
});

test("an empty or missing data folder uses nothing", async () => {
  const empty = { bytes: 0, files: 0 };
  expect(await storageUsage(join(dataDir, "missing"), ignoreTest([]))).toEqual({ notes: empty, attachments: empty, history: empty, bin: empty, other: empty });
});

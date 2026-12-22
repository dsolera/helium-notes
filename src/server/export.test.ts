import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportFileName, exportFiles, exportRoutes } from "./export";

let dataDir: string;
beforeEach(async () => (dataDir = await mkdtemp(join(tmpdir(), "helium-export-"))));
afterEach(() => rm(dataDir, { recursive: true, force: true }));

async function put(path: string, content = "x"): Promise<void> {
  await mkdir(join(dataDir, path, ".."), { recursive: true });
  await writeFile(join(dataDir, path), content);
}

test("everything but the index, the auth folder (password, sessions, tokens, push keys), the history and the bin, SQLite's -shm files and symbolic links", async () => {
  for (const path of [
    "notes/Home.md",
    "notes/.hidden/x.md",
    "notes/attachments/a.pdf",
    "notes/sessions.db",
    "templates/Default.md",
    "config.yaml",
    ".auth/password",
    ".auth/sessions.db",
    ".auth/sessions.db-wal",
    ".auth/sessions.db-shm",
    ".auth/vapid.json",
    ".index.db",
    ".index.db-wal",
    ".index.db-shm",
    "history/Home.md/2026-12-12T10-00-00Z_outside.md",
    "bin/2026-12-12T10-00-00Z_x/files/a.png",
    "notes/history/Kept.md",
  ])
    await put(path);
  await symlink(join(dataDir, "config.yaml"), join(dataDir, "notes/link.yaml"));
  expect((await exportFiles(dataDir)).map((f) => f.name)).toEqual([
    "config.yaml",
    "notes/.hidden/x.md",
    "notes/Home.md",
    "notes/attachments/a.pdf",
    "notes/history/Kept.md",
    "notes/sessions.db",
    "templates/Default.md",
  ]);
});

test("the history and the bin when asked for, at their paths", async () => {
  for (const path of ["notes/Home.md", "history/Home.md/2026-12-12T10-00-00Z_outside.md", "bin/2026-12-12T10-00-00Z_x/files/a.png"]) await put(path);
  const names = async (options: object) => (await exportFiles(dataDir, options)).map((f) => f.name);
  expect(await names({ history: true })).toEqual(["history/Home.md/2026-12-12T10-00-00Z_outside.md", "notes/Home.md"]);
  expect(await names({ bin: true })).toEqual(["bin/2026-12-12T10-00-00Z_x/files/a.png", "notes/Home.md"]);
  const res = await exportRoutes(dataDir).request("/export?history=1&bin=1");
  expect(res.headers.get("content-disposition")).toMatch(/filename="helium-notes-\d{4}-\d{2}-\d{2}-\d{4}-full\.zip"$/);
  const body = Buffer.from(await res.arrayBuffer());
  expect(body.includes("history/Home.md/")).toBe(true);
  expect(body.includes("bin/2026-12-12T10-00-00Z_x/")).toBe(true);
  expect(exportFileName(new Date(2026, 11, 3, 9, 15), { history: true })).toBe("helium-notes-2026-12-03-0915-history.zip");
  expect(exportFileName(new Date(2026, 11, 3, 9, 15), { bin: true })).toBe("helium-notes-2026-12-03-0915-bin.zip");
});

test("GET /export: a ZIP file to save, named with the date and time", async () => {
  await put("notes/Home.md", "# Home\n");
  const res = await exportRoutes(dataDir).request("/export");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/zip");
  expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="helium-notes-\d{4}-\d{2}-\d{2}-\d{4}\.zip"$/);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = Buffer.from(await res.arrayBuffer());
  expect(body.readUInt32LE(0)).toBe(0x04034b50);
  expect(body.includes("notes/Home.md")).toBe(true);
});

test("the file name has the local date and time, to the minute, without characters Windows refuses", () => {
  expect(exportFileName(new Date(2026, 0, 5, 9, 7, 59))).toBe("helium-notes-2026-01-05-0907.zip");
  expect(exportFileName(new Date(2026, 11, 31, 23, 59))).toBe("helium-notes-2026-12-31-2359.zip");
});

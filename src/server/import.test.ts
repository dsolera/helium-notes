import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi, MAX_BODY_BYTES } from "./api";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { IMPORT_DIR, importRoutes, MAX_IMPORT_BYTES, planImport } from "./import";
import { NoteIndex } from "./search-index";
import { entryStream, readZipEntries, ZipError } from "./unzip";
import { WriteQueue } from "./write-queue";
import { zipStream } from "./zip";
import { History, stamp } from "./history";
import { Bin } from "./bin";

let dataDir: string;
let work: string;
let index: NoteIndex;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-import-"));
  work = await mkdtemp(join(tmpdir(), "helium-import-src-"));
  await mkdir(join(dataDir, "notes"), { recursive: true });
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
});
afterEach(async () => {
  index.close();
  await rm(dataDir, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
});

const OLD = new Date(2020, 4, 6, 7, 8, 10);

/** A ZIP file of these entries (name → content), written by Helium Notes' own writer, its files dated OLD. */
async function makeZip(files: Record<string, string>): Promise<string> {
  const sources = [];
  let n = 0;
  for (const [name, content] of Object.entries(files)) {
    const path = join(work, `f${n++}`);
    await writeFile(path, content);
    await utimes(path, OLD, OLD);
    sources.push({ name, path });
  }
  const parts: Uint8Array[] = [];
  for await (const part of zipStream(sources)) parts.push(part);
  const zip = join(work, `archive-${n}-${Math.random()}.zip`);
  await writeFile(zip, Buffer.concat(parts));
  return zip;
}

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(dataDir, "notes", path, ".."), { recursive: true });
  await writeFile(join(dataDir, "notes", path), content);
}

const read = (path: string) => readFile(join(dataDir, "notes", path), "utf8");

async function text(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

describe("reading a ZIP file", () => {
  test("names, sizes, times and contents, deflated and stored", async () => {
    const zip = await makeZip({ "Work/Ideas.md": "# Ideas\n".repeat(50), "Work/Attachments/photo.png": "not really a png" });
    const entries = await readZipEntries(zip);
    expect(entries.map((e) => [e.name, e.method, e.size])).toEqual([
      ["Work/Ideas.md", 8, 400],
      ["Work/Attachments/photo.png", 0, 16],
    ]);
    expect(Math.abs(entries[0]!.mtime - OLD.getTime())).toBeLessThan(2000);
    expect(await text(await entryStream(zip, entries[0]!))).toBe("# Ideas\n".repeat(50));
    expect(await text(await entryStream(zip, entries[1]!))).toBe("not really a png");
  });

  test("damaged data fails while being read", async () => {
    const zip = await makeZip({ "a.png": "abcdefgh" });
    const bytes = await readFile(zip);
    bytes[bytes.indexOf("abcdefgh")] = "x".charCodeAt(0);
    await writeFile(zip, bytes);
    const [entry] = await readZipEntries(zip);
    expect(text(await entryStream(zip, entry!))).rejects.toBeInstanceOf(ZipError);
  });

  test("a file that is not a ZIP file is refused", async () => {
    await writeFile(join(work, "x.zip"), "hello");
    expect(readZipEntries(join(work, "x.zip"))).rejects.toBeInstanceOf(ZipError);
  });
});

describe("planning", () => {
  test("a single folder at the top is taken away", async () => {
    const plan = await planImport(dataDir, await readZipEntries(await makeZip({ "Vault/Home.md": "x", "Vault/Work/A.md": "y" })));
    expect(plan.root).toBe("Vault");
    expect(plan.items.map((i) => i.path)).toEqual(["Home.md", "Work/A.md"]);
  });

  test("files at the top, or several folders, are taken as they are", async () => {
    const cases: Record<string, string>[] = [{ "A.md": "x", "Work/B.md": "y" }, { "Work/A.md": "x", "Home/B.md": "y" }];
    for (const files of cases) {
      const plan = await planImport(dataDir, await readZipEntries(await makeZip(files)));
      expect(plan.root).toBeNull();
      expect(plan.items.map((i) => i.path)).toEqual(Object.keys(files));
    }
  });

  test("macOS and dot files are left out, and do not count as a second folder at the top", async () => {
    const zip = await makeZip({ "Vault/A.md": "x", "__MACOSX/Vault/._A.md": "junk", ".DS_Store": "junk", "Vault/.obsidian/app.json": "{}" });
    const plan = await planImport(dataDir, await readZipEntries(zip));
    expect(plan.items.map((i) => i.path)).toEqual(["A.md"]);
    expect(plan.skipped).toEqual([]);
  });

  test("new, the same, and conflicts; folders and names already here in another case", async () => {
    await put("Work/Ideas.md", "mine");
    await put("Work/Same.md", "same");
    const zip = await makeZip({ "work/ideas.md": "theirs", "work/Same.md": "same", "work/New.md": "new", "WORK/Other.md": "o" });
    const plan = await planImport(dataDir, await readZipEntries(zip));
    expect(plan.items.map((i) => [i.path, i.state])).toEqual([
      ["Work/Ideas.md", "conflict"],
      ["Work/Same.md", "same"],
      ["Work/New.md", "new"],
      ["Work/Other.md", "new"],
    ]);
  });

  test("unsafe, refused and ignored names are skipped with a reason", async () => {
    await writeFile(join(dataDir, "config.yaml"), "ignore:\n  - Private\n");
    const zip = await makeZip({
      "../Escape.md": "x",
      "Private/A.md": "x",
      "bad?.png": "x",
      "Dup.md": "1",
      "dup.md": "2",
      "Fine.md": "ok",
    });
    const plan = await planImport(dataDir, await readZipEntries(zip));
    expect(plan.items.map((i) => i.path)).toEqual(["Dup.md", "Fine.md"]);
    expect(plan.skipped.map((s) => s.name)).toEqual(["../Escape.md", "Private/A.md", "bad?.png", "dup.md"]);
    expect(plan.skipped.every((s) => s.reason.length > 0)).toBe(true);
  });

  test("a file where a folder is here, or a folder where a file is, is skipped", async () => {
    await put("Work/Plan.md", "x");
    await put("Notes", "a file");
    const plan = await planImport(dataDir, await readZipEntries(await makeZip({ Work: "file", "Notes/A.md": "x", "B.md": "b" })));
    expect(plan.items.map((i) => i.path)).toEqual(["B.md"]);
    expect(plan.skipped.map((s) => s.name)).toEqual(["Work", "Notes/A.md"]);
  });
});

describe("routes", () => {
  const routes = () => importRoutes(dataDir, index, new WriteQueue());
  const upload = async (r: ReturnType<typeof routes>, zip: string) =>
    r.request("/import", { method: "POST", body: await readFile(zip), headers: { "Content-Type": "application/octet-stream" } });

  test("without conflicts the files are imported at once, with their times, and indexed", async () => {
    const r = routes();
    const res = await upload(r, await makeZip({ "Notes/Garden plan.md": "# Garden\n#plants\n", "Notes/Attachments/seed-list.txt": "seeds" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id?: string; result: unknown };
    expect(body.id).toBeUndefined();
    expect(body.result).toEqual({ added: 2, replaced: 0, kept: 0, unchanged: 0, versions: 0, binEntries: 0, binned: 0, skipped: [] });
    expect(await read("Garden plan.md")).toBe("# Garden\n#plants\n");
    expect(await read("Attachments/seed-list.txt")).toBe("seeds");
    expect(Math.abs((await stat(join(dataDir, "notes", "Garden plan.md"))).mtimeMs - OLD.getTime())).toBeLessThan(2000);
    expect(index.allPaths()).toContain("Garden plan");
    expect(await readdir(join(dataDir, IMPORT_DIR))).toEqual([]);
  });

  test("notes keep names Helium Notes gives to none itself", async () => {
    const names = ["What now?", "Ideas: 2027/Meeting: plan #2", 'The "plan" [a|b] *'];
    const res = await upload(routes(), await makeZip(Object.fromEntries(names.map((n) => [`${n}.md`, "Kept.\n"]))));
    expect(((await res.json()) as { result: object }).result).toMatchObject({ added: 3, skipped: [] });
    for (const name of names) {
      expect(await read(`${name}.md`)).toBe("Kept.\n");
      expect(index.allPaths()).toContain(name);
    }
  });

  test("conflicts are asked about: each replaced or kept as chosen", async () => {
    await put("A.md", "mine A");
    await put("B.md", "mine B");
    const r = routes();
    const res = await upload(r, await makeZip({ "A.md": "theirs A", "B.md": "theirs B", "C.md": "new C" }));
    const check = (await res.json()) as { id: string; conflicts: unknown[]; new: number };
    expect(check.conflicts).toEqual([
      { id: "notes:A.md", area: "notes", path: "A.md" },
      { id: "notes:B.md", area: "notes", path: "B.md" },
    ]);
    expect(check.new).toBe(1);
    // Nothing written before the answer.
    expect(stat(join(dataDir, "notes", "C.md"))).rejects.toThrow();

    const done = await r.request(`/import/${check.id}`, { method: "POST", body: JSON.stringify({ replace: ["notes:B.md"] }) });
    expect(((await done.json()) as { result: unknown }).result).toEqual({ added: 1, replaced: 1, kept: 1, unchanged: 0, versions: 0, binEntries: 0, binned: 0, skipped: [] });
    expect(await read("A.md")).toBe("mine A");
    expect(await read("B.md")).toBe("theirs B");
    expect(await read("C.md")).toBe("new C");
    expect((await r.request(`/import/${check.id}`, { method: "POST", body: JSON.stringify({ replace: [] }) })).status).toBe(404);
  });

  test("cancelling deletes the upload", async () => {
    await put("A.md", "mine");
    const r = routes();
    const { id } = (await (await upload(r, await makeZip({ "A.md": "theirs" }))).json()) as { id: string };
    expect(await readdir(join(dataDir, IMPORT_DIR))).toEqual([`${id}.zip`]);
    expect((await r.request(`/import/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(await readdir(join(dataDir, IMPORT_DIR))).toEqual([]);
    expect(await read("A.md")).toBe("mine");
  });

  test("a file that is not a ZIP file is refused", async () => {
    await writeFile(join(work, "x.zip"), "not a zip");
    const res = await upload(routes(), join(work, "x.zip"));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("not_zip");
  });
});

test("only an import may send more than MAX_BODY_BYTES, and at most MAX_IMPORT_BYTES", async () => {
  const auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  try {
    const api = createApi({ port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] }, auth, index);
    const big = String(MAX_BODY_BYTES + 1);
    const login = await api.request("/api/auth/login", { method: "POST", headers: { "Content-Length": big }, body: "{}" });
    expect(login.status).toBe(413);
    // Past the size check: refused for want of a session instead.
    const imported = await api.request("/api/import", { method: "POST", headers: { "Content-Length": big }, body: "x" });
    expect(imported.status).toBe(401);
    const tooBig = await api.request("/api/import", { method: "POST", headers: { "Content-Length": String(MAX_IMPORT_BYTES + 1) }, body: "x" });
    expect(tooBig.status).toBe(413);
    expect(MAX_IMPORT_BYTES).toBe(1024 * 1024 * 1024);
  } finally {
    auth.close();
  }
});

/**
 * A ZIP file of stored entries written by hand, with extra fields of other tools' (the writer
 * above has none): `extra` goes to the central directory, where the reader looks. MS-DOS time
 * 1999-01-01 00:00 local unless the extra field says otherwise.
 */
async function rawZip(entries: { name: string; data?: string; extra?: Buffer }[]): Promise<string> {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const date = ((1999 - 1980) << 9) | (1 << 5) | 1;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = Buffer.from(e.data ?? "");
    const extra = e.extra ?? Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name, extra);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const zip = join(work, `raw-${Math.random()}.zip`);
  await writeFile(zip, Buffer.concat([...locals, cd, end]));
  return zip;
}

/** Info-ZIP's extended timestamp (UTC seconds), as macOS and `zip` write it. */
function unixTime(ms: number): Buffer {
  const b = Buffer.alloc(9);
  b.writeUInt16LE(0x5455, 0);
  b.writeUInt16LE(5, 2);
  b.writeUInt8(1, 4);
  b.writeInt32LE(ms / 1000, 5);
  return b;
}

/** The NTFS field (100 ns since 1601), as 7-Zip writes it. */
function ntfsTime(ms: number): Buffer {
  const b = Buffer.alloc(36);
  b.writeUInt16LE(0x000a, 0);
  b.writeUInt16LE(32, 2);
  b.writeUInt16LE(1, 8);
  b.writeUInt16LE(24, 10);
  const ft = (BigInt(ms) + 11_644_473_600_000n) * 10_000n;
  for (const at of [12, 20, 28]) b.writeBigUInt64LE(ft, at);
  return b;
}

describe("timestamps and ownership", () => {
  const routes = () => importRoutes(dataDir, index, new WriteQueue());
  const upload = async (zip: string) =>
    (await (await routes().request("/import", { method: "POST", body: await readFile(zip) })).json()) as { id?: string };
  // The modification time only: the access time is set too, but reading a file (the index does) moves it.
  const mtime = async (path: string) => (await stat(join(dataDir, "notes", path))).mtimeMs;

  test("the UTC times of the extended timestamp and the NTFS field, to the millisecond for NTFS, else the MS-DOS time", async () => {
    const utc = Date.UTC(2021, 2, 4, 5, 6, 7);
    const precise = Date.UTC(2022, 7, 9, 10, 11, 12, 345);
    await upload(
      await rawZip([
        { name: "Unix.md", data: "u", extra: unixTime(utc) },
        { name: "Windows.md", data: "w", extra: ntfsTime(precise) },
        { name: "Dos.md", data: "d" },
      ]),
    );
    expect(await mtime("Unix.md")).toBe(utc);
    expect(await mtime("Windows.md")).toBe(precise);
    const dos = new Date(1999, 0, 1).getTime();
    expect(await mtime("Dos.md")).toBe(dos);
  });

  test("folders created get the times of their entries; folders already here keep theirs", async () => {
    await put("Old/Keep.md", "k");
    const before = (await stat(join(dataDir, "notes", "Old"))).mtimeMs;
    const t1 = Date.UTC(2020, 0, 2, 3, 4, 6);
    const t2 = Date.UTC(2019, 5, 6, 7, 8, 10);
    await upload(
      await rawZip([
        { name: "Vault/", extra: unixTime(Date.UTC(2018, 0, 1)) },
        { name: "Vault/New/", extra: unixTime(t1) },
        { name: "Vault/New/Deep/", extra: unixTime(t2) },
        { name: "Vault/New/Deep/A.md", data: "a" },
        { name: "Vault/New/B.md", data: "b" },
        { name: "Vault/old/", extra: unixTime(t1) },
        { name: "Vault/old/C.md", data: "c" },
      ]),
    );
    expect(await read("New/Deep/A.md")).toBe("a");
    expect(await mtime("New")).toBe(t1);
    expect(await mtime("New/Deep")).toBe(t2);
    expect(await read("Old/C.md")).toBe("c");
    expect((await stat(join(dataDir, "notes", "Old"))).mtimeMs).not.toBe(t1);
    expect((await stat(join(dataDir, "notes", "Old"))).mtimeMs).toBeGreaterThanOrEqual(before);
  });

  test("new files belong to the server's user; a replaced file keeps the owner, group and permissions of the one it replaces", async () => {
    await put("Private.md", "mine");
    await chmod(join(dataDir, "notes", "Private.md"), 0o600);
    const old = await stat(join(dataDir, "notes", "Private.md"));
    const r = routes();
    const check = (await (await r.request("/import", { method: "POST", body: await readFile(await makeZip({ "Private.md": "theirs", "Sub/New.md": "n" })) })).json()) as { id: string };
    await r.request(`/import/${check.id}`, { method: "POST", body: JSON.stringify({ replace: ["notes:Private.md"] }) });
    const replaced = await stat(join(dataDir, "notes", "Private.md"));
    expect(await read("Private.md")).toBe("theirs");
    expect([replaced.uid, replaced.gid, replaced.mode & 0o7777]).toEqual([old.uid, old.gid, 0o600]);
    expect(replaced.ino).not.toBe(old.ino);
    for (const path of ["Sub", "Sub/New.md"]) {
      const s = await stat(join(dataDir, "notes", path));
      expect([s.uid, s.gid]).toEqual([process.getuid!(), process.getgid!()]);
    }
  });
});

describe("a Helium Notes download", () => {
  const routes = () => importRoutes(dataDir, index, new WriteQueue());
  const upload = async (r: ReturnType<typeof routes>, zip: string) => (await r.request("/import", { method: "POST", body: await readFile(zip) })).json();
  const DOWNLOAD = {
    ".auth/password": "hash",
    "config.yaml": "journal:\n  folder: Diary\n",
    "icon.svg": "<svg/>",
    "notes/Home.md": "# Their home\n",
    "notes/Work/Plan.md": "# Plan\n",
    "notes/Work/Attachments/a.png": "png",
    "templates/Meeting.md": "## {{title}}\n",
    "templates/default.md": "## Theirs\n",
    "templates/Old/Nested.md": "x",
    "templates/notes.txt": "x",
  };

  test("is recognised from notes beside config.yaml or .auth, also inside a single folder; not from notes and templates alone", async () => {
    for (const [files, expected] of [
      [DOWNLOAD, true],
      [{ "notes/A.md": "a", ".auth/password": "p" }, true],
      [Object.fromEntries(Object.entries(DOWNLOAD).map(([k, v]) => [`helium-notes-2026-12-09-1200/${k}`, v])), true],
      [{ "notes/A.md": "a", "templates/T.md": "t" }, false],
    ] as [Record<string, string>, boolean][]) {
      expect((await planImport(dataDir, await readZipEntries(await makeZip(files)))).helium).toBe(expected);
    }
  });

  test("notes go into the notes folder, templates into the templates folder, and the rest is left out", async () => {
    await mkdir(join(dataDir, "templates"), { recursive: true });
    await writeFile(join(dataDir, "templates", "Default.md"), "## Mine\n");
    await writeFile(join(dataDir, "config.yaml"), "# mine\n");
    await put("Home.md", "# My home\n");
    const r = routes();
    const check = (await upload(r, await makeZip(DOWNLOAD))) as { id: string; helium: boolean; conflicts: unknown[]; skipped: { name: string }[] };
    expect(check.helium).toBe(true);
    // default.md is Default.md here, in another case: the same template.
    expect(check.conflicts).toEqual([
      { id: "notes:Home.md", area: "notes", path: "Home.md" },
      { id: "templates:Default.md", area: "templates", path: "Default.md" },
    ]);
    expect(check.skipped.map((s) => s.name)).toEqual(["templates/Old/Nested.md", "templates/notes.txt"]);

    const done = await r.request(`/import/${check.id}`, { method: "POST", body: JSON.stringify({ replace: ["templates:Default.md"] }) });
    expect(((await done.json()) as { result: { added: number; replaced: number; kept: number } }).result).toMatchObject({ added: 3, replaced: 1, kept: 1 });
    expect(await read("Home.md")).toBe("# My home\n");
    expect(await read("Work/Plan.md")).toBe("# Plan\n");
    expect(await read("Work/Attachments/a.png")).toBe("png");
    expect(await readFile(join(dataDir, "templates", "Meeting.md"), "utf8")).toBe("## {{title}}\n");
    expect(await readFile(join(dataDir, "templates", "Default.md"), "utf8")).toBe("## Theirs\n");
    expect(await readdir(join(dataDir, "templates"))).toEqual(expect.arrayContaining(["Default.md", "Meeting.md"]));
    expect((await readdir(join(dataDir, "templates"))).length).toBe(2);
    // Left out: settings, password, icon, and nothing named notes or templates in the notes folder.
    expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toBe("# mine\n");
    expect(stat(join(dataDir, ".auth", "password"))).rejects.toThrow();
    expect(stat(join(dataDir, "icon.svg"))).rejects.toThrow();
    expect((await readdir(join(dataDir, "notes"))).sort()).toEqual(["Home.md", "Work"]);
  });

  test("an ordinary ZIP file never writes templates", async () => {
    await upload(routes(), await makeZip({ "notes/A.md": "a", "templates/T.md": "t" }));
    expect(await read("notes/A.md")).toBe("a");
    expect(await read("templates/T.md")).toBe("t");
    expect(stat(join(dataDir, "templates", "T.md"))).rejects.toThrow();
  });
});

describe("the history and the bin of a Helium Notes download", () => {
  let history: History;
  let bin: Bin;
  beforeEach(() => {
    history = new History(dataDir, { settings: async () => ({ historyIntervalMs: 600_000, historyMaxAgeMs: 365 * 86_400_000 }) });
    bin = new Bin(dataDir);
  });
  const routes = () => importRoutes(dataDir, index, new WriteQueue(), { history, bin });
  const upload = async (r: ReturnType<typeof routes>, zip: string) => (await r.request("/import", { method: "POST", body: await readFile(zip) })).json();
  const finish = async (r: ReturnType<typeof routes>, id: string, body: object) =>
    ((await (await r.request(`/import/${id}`, { method: "POST", body: JSON.stringify(body) })).json()) as { result: Record<string, unknown> }).result;
  const day = 86_400_000;
  const v1 = `${stamp(Date.now() - 3 * day)}_Phone.md`;
  const v2 = `${stamp(Date.now() - 2 * day)}_Laptop.md`;
  const recent = `${stamp(Date.now() - day)}_Phone`;
  const old = `${stamp(Date.now() - 90 * day)}_Phone`;
  const versionsHere = async (note: string) => (await history.versions(note)).map((v) => v.id);

  test("checked, asked about even without conflicts, then merged: versions added or numbered, bin entries added, old ones skipped", async () => {
    await put("Work/Plan.md", "# Plan\n");
    // The same version here already, and another one with that name but other content.
    await mkdir(join(dataDir, "history", "Work", "Plan.md"), { recursive: true });
    await writeFile(join(dataDir, "history", "Work", "Plan.md", v1), "# Plan v1\n");
    await mkdir(join(dataDir, "history", "Old.md"), { recursive: true });
    await writeFile(join(dataDir, "history", "Old.md", v1), "mine\n");
    const r = routes();
    const check = (await upload(
      r,
      await makeZip({
        "config.yaml": "",
        "notes/Work/Plan.md": "# Plan\n",
        ["history/work/Plan.md/" + v1]: "# Plan v1\n",
        ["history/work/Plan.md/" + v2]: "# Plan v2\n",
        ["history/Old.md/" + v1]: "theirs\n",
        ["history/Gone.md/" + v2]: "gone\n",
        "history/Bad.md/not-a-version.md": "x",
        [`bin/${recent}/notes/Deleted.md/${v1}`]: "deleted\n",
        [`bin/${recent}/files/Attachments/a.png`]: "png",
        [`bin/${old}/notes/Older.md/${v1}`]: "older\n",
      }),
    )) as { id: string; history: unknown; bin: unknown; skipped: { name: string; reason: string }[]; unchanged: number };
    expect(check.id).toBeString();
    expect(check.unchanged).toBe(1);
    expect(check.history).toEqual({ notes: 3, versions: 3, unchanged: 1 });
    expect(check.bin).toEqual({ entries: 1, unchanged: 0, expired: 1 });
    expect(check.skipped).toEqual([{ name: "history/Bad.md/not-a-version.md", reason: "Not a version of a note." }]);
    expect(await versionsHere("Gone")).toEqual([]);

    const result = await finish(r, check.id, { replace: [] });
    expect(result).toMatchObject({ unchanged: 1, versions: 3, binEntries: 1, binned: 0 });
    // Spelt as the note here; the note here still its history's latest version.
    expect(await versionsHere("Work/Plan")).toEqual([expect.stringMatching(/_existing\.md$/), v2, v1]);
    expect(await history.read("Work/Plan", (await versionsHere("Work/Plan"))[0]!)).toBe("# Plan\n");
    const old2 = v1.replace("_", "-2_");
    expect(await versionsHere("Old")).toEqual([old2, v1]);
    expect(await history.read("Old", old2)).toBe("theirs\n");
    expect(await history.read("Old", v1)).toBe("mine\n");
    expect(await versionsHere("Gone")).toEqual([v2]);
    const entries = await bin.list();
    expect(entries.map((e) => [e.id, e.notes.map((n) => n.path), e.files.map((f) => f.path)])).toEqual([[recent, ["Deleted"], ["Attachments/a.png"]]]);

    // Imported again: everything is here already, nothing asked.
    const again = (await upload(
      r,
      await makeZip({ "config.yaml": "", ["history/work/Plan.md/" + v2]: "# Plan v2\n", [`bin/${recent}/files/Attachments/a.png`]: "png" }),
    )) as { id?: string; result: unknown };
    expect(again.id).toBeUndefined();
    expect(again.result).toMatchObject({ versions: 0, binEntries: 0 });
  });

  test("unticked, the history and the bin are left out", async () => {
    const r = routes();
    const check = (await upload(
      r,
      await makeZip({ "config.yaml": "", "notes/A.md": "a\n", ["history/A.md/" + v1]: "a0\n", [`bin/${recent}/files/x.png`]: "x" }),
    )) as { id: string };
    expect(await finish(r, check.id, { replace: [], history: false, bin: false })).toMatchObject({ added: 1, versions: 0, binEntries: 0 });
    expect(await versionsHere("A")).toEqual([expect.stringMatching(/_import\.md$/)]);
    expect(await bin.list()).toEqual([]);
  });

  test("a note kept as it is here: the imported text goes to the bin, unless its history holds it", async () => {
    await put("A.md", "mine A\n");
    await put("B.md", "mine B\n");
    const r = routes();
    const check = (await upload(r, await makeZip({ "A.md": "theirs A\n", "B.md": "theirs B\n" }))) as { id: string };
    await mkdir(join(dataDir, "history", "B.md"), { recursive: true });
    await writeFile(join(dataDir, "history", "B.md", v1), "theirs B\n");
    expect(await finish(r, check.id, { replace: [] })).toMatchObject({ kept: 2, binned: 1 });
    expect(await read("A.md")).toBe("mine A\n");
    const [entry] = await bin.list();
    expect(entry!.source).toBe("import");
    expect(entry!.notes.map((n) => n.path)).toEqual(["A"]);
    const [version] = await bin.versions(entry!.id, "A");
    expect(await readFile(join(bin.noteFolder(entry!.id, "A")!, version!.id), "utf8")).toBe("theirs A\n");
  });

  test("in a ZIP file that is not a Helium Notes download, history and bin are folders of notes", async () => {
    const plan = await planImport(dataDir, await readZipEntries(await makeZip({ ["history/A.md/" + v1]: "x", "bin/B.md": "y" })));
    expect(plan.helium).toBe(false);
    expect(plan.history).toEqual([]);
    expect(plan.items.map((i) => i.path)).toEqual([`history/A.md/${v1}`, "bin/B.md"]);
  });
});

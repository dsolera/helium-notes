import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { fitsInZip, zipStream, type ZipSource } from "./zip";
import { entryStream, readZipEntries } from "./unzip";

let dir: string;
beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), "helium-zip-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

async function zip(sources: ZipSource[]): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of zipStream(sources)) parts.push(part);
  return Buffer.concat(parts);
}

interface Read {
  name: string;
  method: number;
  mode: number;
  data: Buffer;
}

/** Reads an archive through its central directory, as unzip tools do, checking every CRC and size. */
function unzip(archive: Buffer): Read[] {
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  expect(at + archive.readUInt32LE(end + 12)).toBe(end);
  const out: Read[] = [];
  for (let i = 0; i < count; i++) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const compressed = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const mode = archive.readUInt32LE(at + 38) >>> 16;
    const offset = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    at += 46 + nameLength;
    expect(archive.readUInt32LE(offset)).toBe(0x04034b50);
    const local = offset + 30 + archive.readUInt16LE(offset + 26) + archive.readUInt16LE(offset + 28);
    const raw = archive.subarray(local, local + compressed);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    expect({ name, size: data.length, crc: crc32(data) }).toEqual({ name, size, crc });
    out.push({ name, method, mode, data });
  }
  return out;
}

test("text is deflated, photos are stored, names and modes kept", async () => {
  const note = "# Plan\n\n".repeat(5000) + "àéî ✓\n";
  const photo = Buffer.from(crypto.getRandomValues(new Uint8Array(200_000)));
  await writeFile(join(dir, "a.md"), note);
  await writeFile(join(dir, "b.JPG"), photo);
  await writeFile(join(dir, "c"), "");
  await chmod(join(dir, "c"), 0o600);
  const archive = await zip([
    { name: "notes/Città/Plan.md", path: join(dir, "a.md") },
    { name: "notes/attachments/photo.JPG", path: join(dir, "b.JPG") },
    { name: ".auth/password", path: join(dir, "c") },
  ]);
  const files = unzip(archive);
  expect(files.map((f) => [f.name, f.method])).toEqual([
    ["notes/Città/Plan.md", 8],
    ["notes/attachments/photo.JPG", 0],
    [".auth/password", 8],
  ]);
  expect(files[0]!.data.toString("utf8")).toBe(note);
  expect(files[1]!.data.equals(photo)).toBe(true);
  expect(files[2]!.data.length).toBe(0);
  expect(files[2]!.mode & 0o777).toBe(0o600);
  expect(archive.length).toBeLessThan(note.length / 10 + photo.length + 1000);
});

test("files larger than one chunk, both ways", async () => {
  const text = Buffer.from("line of text that compresses\n".repeat(20_000));
  const video = Buffer.from(crypto.getRandomValues(new Uint8Array(65_536))).toString("hex").repeat(3);
  await writeFile(join(dir, "t.txt"), text);
  await writeFile(join(dir, "v.mp4"), video);
  const files = unzip(await zip([{ name: "t.txt", path: join(dir, "t.txt") }, { name: "v.mp4", path: join(dir, "v.mp4") }]));
  expect(files[0]!.data.equals(text)).toBe(true);
  expect(files[1]!.data.toString()).toBe(video);
});

test("a file gone since it was listed is left out; an empty list is an empty archive", async () => {
  await writeFile(join(dir, "a.md"), "a");
  expect(unzip(await zip([{ name: "gone.md", path: join(dir, "gone.md") }, { name: "a.md", path: join(dir, "a.md") }])).map((f) => f.name)).toEqual([
    "a.md",
  ]);
  expect(unzip(await zip([]))).toEqual([]);
});

test("a plain archive up to 4 GB and 65 535 files; ZIP64 past them", () => {
  expect(fitsInZip([1, 2, 3])).toBe(true);
  expect(fitsInZip([2 ** 31, 2 ** 31])).toBe(false);
  expect(fitsInZip(new Array(70_000).fill(1))).toBe(false);
});

test("ZIP64 when asked: 8-byte sizes and offsets, its end records, read back by Helium Notes' own reader", async () => {
  await writeFile(join(dir, "a.md"), "# A\n".repeat(100));
  await writeFile(join(dir, "b.png"), "png");
  const sources = [
    { name: "notes/A.md", path: join(dir, "a.md") },
    { name: "notes/b.png", path: join(dir, "b.png") },
  ];
  const archive = await zip64(sources);
  // The plain end record points to the ZIP64 one through its locator.
  const end = archive.length - 22;
  expect(archive.readUInt32LE(end)).toBe(0x06054b50);
  expect(archive.readUInt16LE(end + 10)).toBe(0xffff);
  expect(archive.readUInt32LE(end + 16)).toBe(0xffffffff);
  expect(archive.readUInt32LE(end - 20)).toBe(0x07064b50);
  const record = Number(archive.readBigUInt64LE(end - 12));
  expect(archive.readUInt32LE(record)).toBe(0x06064b50);
  expect(archive.readBigUInt64LE(record + 32)).toBe(2n);
  // Each local header has the ZIP64 extra field; a deflated entry's data descriptor has 8-byte sizes.
  expect(archive.readUInt16LE(4)).toBe(45);
  expect(archive.readUInt32LE(18)).toBe(0xffffffff);
  expect(archive.readUInt16LE(30 + "notes/A.md".length)).toBe(0x0001);

  const file = join(dir, "out.zip");
  await writeFile(file, archive);
  const entries = await readZipEntries(file);
  expect(entries.map((e) => [e.name, e.size])).toEqual([
    ["notes/A.md", 400],
    ["notes/b.png", 3],
  ]);
  for (const [i, expected] of ["# A\n".repeat(100), "png"].entries()) {
    const chunks: Buffer[] = [];
    for await (const chunk of await entryStream(file, entries[i]!)) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe(expected);
  }
});

async function zip64(sources: ZipSource[]): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of zipStream(sources, { zip64: true })) parts.push(part);
  return Buffer.concat(parts);
}

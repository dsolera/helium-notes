/**
 * A ZIP archive written as a stream, for the data folder download (export.ts): one file at a
 * time, in chunks, so memory stays small whatever the size of the folder (Requirements: 39).
 *
 * Text-like files are deflated. Files that are compressed already (photos, videos, PDFs,
 * archives) are stored as they are: deflating them again costs a small host seconds per hundred
 * megabytes and saves nothing. A deflated entry gets its CRC and sizes after its data (a data
 * descriptor); a stored one gets them before, from a first read of the file, as some unzip tools
 * refuse a stored entry with a data descriptor. Both reads go through the same open file, and
 * Markling replaces files by renaming a new one over them, so both see the same bytes.
 *
 * No ZIP64: an archive is at most 4 GB and 65 535 files (`fitsInZip` checks before starting).
 */
import { open, type FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";
import { createDeflateRaw, crc32 } from "node:zlib";

export interface ZipSource {
  /** Path inside the archive, with `/`. */
  name: string;
  /** File on disk. */
  path: string;
}

const CHUNK = 64 * 1024;
const LIMIT = 0xffff_ffff;
/** Room left under 4 GB for headers, and for deflate output larger than its input. */
const MARGIN = 64 * 1024 * 1024;

/** Extensions of files that are compressed already: stored, not deflated. */
const STORED = new Set(
  "jpg jpeg png gif webp avif heic heif mp4 m4v mov webm mkv avi mp3 m4a aac ogg opus flac zip gz tgz bz2 xz 7z rar zst pdf docx xlsx pptx odt ods odp epub woff woff2".split(" "),
);

function stored(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && STORED.has(name.slice(dot + 1).toLowerCase());
}

/** Whether files of these sizes fit an archive without ZIP64. */
export function fitsInZip(sizes: number[]): boolean {
  return sizes.length < 0xffff && sizes.reduce((a, b) => a + b, 0) < LIMIT - MARGIN;
}

/** MS-DOS date and time (local time, 2-second steps, 1980 at the earliest). */
function dosDateTime(ms: number): { date: number; time: number } {
  const d = new Date(Math.max(ms, new Date(1980, 0, 1).getTime()));
  return {
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  };
}

const FLAG_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;

interface Entry {
  name: Buffer;
  flags: number;
  method: number;
  date: number;
  time: number;
  crc: number;
  compressed: number;
  size: number;
  mode: number;
  offset: number;
}

function localHeader(e: Entry): Buffer {
  const b = Buffer.alloc(30);
  b.writeUInt32LE(0x04034b50, 0);
  b.writeUInt16LE(20, 4); // version needed: 2.0
  b.writeUInt16LE(e.flags, 6);
  b.writeUInt16LE(e.method, 8);
  b.writeUInt16LE(e.time, 10);
  b.writeUInt16LE(e.date, 12);
  // With a data descriptor, CRC and sizes are zero here and follow the data.
  const known = !(e.flags & FLAG_DESCRIPTOR);
  b.writeUInt32LE(known ? e.crc : 0, 14);
  b.writeUInt32LE(known ? e.compressed : 0, 18);
  b.writeUInt32LE(known ? e.size : 0, 22);
  b.writeUInt16LE(e.name.length, 26);
  b.writeUInt16LE(0, 28);
  return Buffer.concat([b, e.name]);
}

function dataDescriptor(e: Entry): Buffer {
  const b = Buffer.alloc(16);
  b.writeUInt32LE(0x08074b50, 0);
  b.writeUInt32LE(e.crc, 4);
  b.writeUInt32LE(e.compressed, 8);
  b.writeUInt32LE(e.size, 12);
  return b;
}

function centralHeader(e: Entry): Buffer {
  const b = Buffer.alloc(46);
  b.writeUInt32LE(0x02014b50, 0);
  b.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, 2.0: the external attributes hold the mode
  b.writeUInt16LE(20, 6);
  b.writeUInt16LE(e.flags, 8);
  b.writeUInt16LE(e.method, 10);
  b.writeUInt16LE(e.time, 12);
  b.writeUInt16LE(e.date, 14);
  b.writeUInt32LE(e.crc, 16);
  b.writeUInt32LE(e.compressed, 20);
  b.writeUInt32LE(e.size, 24);
  b.writeUInt16LE(e.name.length, 28);
  // Extra and comment lengths, disk number, internal attributes: zero.
  b.writeUInt32LE(((e.mode & 0xffff) << 16) >>> 0, 38);
  b.writeUInt32LE(e.offset, 42);
  return Buffer.concat([b, e.name]);
}

function endOfCentralDirectory(count: number, size: number, offset: number): Buffer {
  const b = Buffer.alloc(22);
  b.writeUInt32LE(0x06054b50, 0);
  b.writeUInt16LE(count, 8);
  b.writeUInt16LE(count, 10);
  b.writeUInt32LE(size, 12);
  b.writeUInt32LE(offset, 16);
  return b;
}

/** The file from its start, in chunks of at most CHUNK bytes. */
async function* chunks(file: FileHandle): AsyncGenerator<Buffer> {
  let position = 0;
  for (;;) {
    const buffer = Buffer.allocUnsafe(CHUNK);
    const { bytesRead } = await file.read(buffer, 0, CHUNK, position);
    if (bytesRead === 0) return;
    position += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

/**
 * The archive of `sources`, in order, as chunks. A file that cannot be opened (deleted since it
 * was listed) is left out; one that fails while being read ends the archive with an error.
 */
export async function* zipStream(sources: Iterable<ZipSource>): AsyncGenerator<Uint8Array> {
  const entries: Entry[] = [];
  let offset = 0;
  for (const source of sources) {
    const file = await open(source.path, "r").catch(() => null);
    if (!file) continue;
    try {
      const info = await file.stat();
      if (!info.isFile()) continue;
      const { date, time } = dosDateTime(info.mtimeMs);
      const store = stored(source.name);
      const e: Entry = {
        name: Buffer.from(source.name, "utf8"),
        flags: FLAG_UTF8 | (store ? 0 : FLAG_DESCRIPTOR),
        method: store ? 0 : 8,
        date,
        time,
        crc: 0,
        compressed: 0,
        size: 0,
        mode: info.mode,
        offset,
      };
      if (store) {
        for await (const chunk of chunks(file)) {
          e.crc = crc32(chunk, e.crc);
          e.size += chunk.length;
        }
        e.compressed = e.size;
      }
      const header = localHeader(e);
      offset += header.length;
      yield header;
      if (store) {
        let size = 0;
        for await (const chunk of chunks(file)) {
          size += chunk.length;
          if (size > e.size) break;
          yield chunk;
        }
        if (size !== e.size) throw new Error(`${source.name} changed while being archived`);
        offset += e.size;
      } else {
        const deflate = createDeflateRaw({ level: 6 });
        const input = Readable.from(
          (async function* () {
            for await (const chunk of chunks(file)) {
              e.crc = crc32(chunk, e.crc);
              e.size += chunk.length;
              yield chunk;
            }
          })(),
        );
        input.on("error", (err) => deflate.destroy(err));
        input.pipe(deflate);
        try {
          for await (const chunk of deflate as AsyncIterable<Buffer>) {
            e.compressed += chunk.length;
            yield chunk;
          }
        } finally {
          input.destroy();
          deflate.destroy();
        }
        offset += e.compressed;
        const descriptor = dataDescriptor(e);
        offset += descriptor.length;
        yield descriptor;
      }
      if (offset > LIMIT) throw new Error("The archive is larger than 4 GB");
      entries.push(e);
    } finally {
      await file.close();
    }
  }
  const central = Buffer.concat(entries.map(centralHeader));
  yield central;
  yield endOfCentralDirectory(entries.length, central.length, offset);
}

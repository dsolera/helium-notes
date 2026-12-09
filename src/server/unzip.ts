/**
 * Reading a ZIP file, for importing notes (import.ts): its list of entries from the central
 * directory, and each entry's bytes as a stream, checked against its CRC and size. Only what an
 * import needs: stored and deflated entries (what every common tool writes), ZIP64 for large
 * archives, UTF-8 names (or CP437, the old default of Windows and others), and the modification
 * time, in UTC when the archive has it (the extended timestamp of Info-ZIP and macOS, or the NTFS
 * field of 7-Zip and others, to the millisecond), else the MS-DOS local time, read in the server's
 * time zone (TZ), to two seconds. The owner the archive may record (Info-ZIP's Unix field) is not
 * read: it is the one of the machine that made it. Encrypted entries and other compression methods are listed, marked, and
 * never read.
 *
 * Never trusts the archive: names are returned as written (import.ts checks them), and an entry
 * whose data inflates past its stated size, or does not match its CRC, fails while being read.
 */
import { open, type FileHandle } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Transform, type Readable, type TransformCallback } from "node:stream";
import { createInflateRaw, crc32 } from "node:zlib";

export interface ZipEntry {
  /** The name as written in the archive, `/` between folders (a `\` from old Windows tools made `/`). */
  name: string;
  /** A folder entry (its name ends with `/`). */
  directory: boolean;
  /** A symbolic link (Unix archives): never extracted. */
  symlink: boolean;
  encrypted: boolean;
  /** 0 stored, 8 deflated; anything else cannot be read here. */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Modification time, in milliseconds since 1970. */
  mtime: number;
  /** Offset of the entry's local header. */
  offset: number;
}

export class ZipError extends Error {}

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Largest central directory read: 64 MB is several hundred thousand entries. */
const MAX_CENTRAL = 64 * 1024 * 1024;

/** The characters 128 to 255 of code page 437. */
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╪╫╬┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

function cp437(bytes: Buffer): string {
  let s = "";
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP437_HIGH[b - 128];
  return s;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** A name without the UTF-8 flag: UTF-8 when it decodes as such (most tools write it anyway), else CP437. */
function decodeName(bytes: Buffer, flagUtf8: boolean): string {
  if (flagUtf8) return bytes.toString("utf8");
  try {
    return utf8.decode(bytes);
  } catch {
    return cp437(bytes);
  }
}

function dosTime(date: number, time: number): number {
  const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new ZipError("The ZIP file is cut short.");
  return buffer;
}

/** The end of central directory record: where the list of entries is, and how many. */
async function findCentral(file: FileHandle, fileSize: number): Promise<{ count: number; size: number; offset: number }> {
  // The record is 22 bytes plus a comment of at most 65 535: look for it backwards from the end.
  const tail = Math.min(fileSize, 22 + 0xffff);
  const buf = await readAt(file, fileSize - tail, tail);
  let at = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === EOCD && i + 22 + buf.readUInt16LE(i + 20) <= buf.length) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("This is not a ZIP file.");
  let count = buf.readUInt16LE(at + 10);
  let size = buf.readUInt32LE(at + 12);
  let offset = buf.readUInt32LE(at + 16);
  // ZIP64: the real values are in another record, found through a locator just before this one.
  const eocdPos = fileSize - tail + at;
  if ((count === 0xffff || size === 0xffffffff || offset === 0xffffffff) && eocdPos >= 20) {
    const locator = await readAt(file, eocdPos - 20, 20);
    if (locator.readUInt32LE(0) === EOCD64_LOCATOR) {
      const record = await readAt(file, Number(locator.readBigUInt64LE(8)), 56);
      if (record.readUInt32LE(0) !== EOCD64) throw new ZipError("The ZIP file is damaged.");
      count = Number(record.readBigUInt64LE(32));
      size = Number(record.readBigUInt64LE(40));
      offset = Number(record.readBigUInt64LE(48));
    }
  }
  if (offset + size > fileSize) throw new ZipError("The ZIP file is cut short.");
  if (size > MAX_CENTRAL) throw new ZipError("The ZIP file has too many entries.");
  return { count, size, offset };
}

/** The entries of the ZIP file at `path`, in the order of its central directory. */
export async function readZipEntries(path: string): Promise<ZipEntry[]> {
  const file = await open(path, "r");
  try {
    const { size: fileSize } = await file.stat();
    const central = await findCentral(file, fileSize);
    const buf = await readAt(file, central.offset, central.size);
    const entries: ZipEntry[] = [];
    let p = 0;
    while (p + 46 <= buf.length && buf.readUInt32LE(p) === CENTRAL) {
      const madeBy = buf.readUInt16LE(p + 4) >> 8;
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const time = buf.readUInt16LE(p + 12);
      const date = buf.readUInt16LE(p + 14);
      const crc = buf.readUInt32LE(p + 16);
      let compressedSize = buf.readUInt32LE(p + 20);
      let size = buf.readUInt32LE(p + 24);
      const nameLength = buf.readUInt16LE(p + 28);
      const extraLength = buf.readUInt16LE(p + 30);
      const commentLength = buf.readUInt16LE(p + 32);
      const external = buf.readUInt32LE(p + 38);
      let offset = buf.readUInt32LE(p + 42);
      const end = p + 46 + nameLength + extraLength + commentLength;
      if (end > buf.length) throw new ZipError("The ZIP file is damaged.");
      const nameBytes = buf.subarray(p + 46, p + 46 + nameLength);
      let name = decodeName(nameBytes, (flags & 0x0800) !== 0);
      let mtime = dosTime(date, time);

      // Extra fields: ZIP64 sizes and offset, the UTC modification time, a Unicode name.
      const extra = buf.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
      for (let e = 0; e + 4 <= extra.length; ) {
        const id = extra.readUInt16LE(e);
        const length = extra.readUInt16LE(e + 2);
        const data = extra.subarray(e + 4, e + 4 + length);
        if (id === 0x0001) {
          let q = 0;
          const next = () => {
            const v = q + 8 <= data.length ? Number(data.readBigUInt64LE(q)) : null;
            q += 8;
            return v;
          };
          if (size === 0xffffffff) size = next() ?? size;
          if (compressedSize === 0xffffffff) compressedSize = next() ?? compressedSize;
          if (offset === 0xffffffff) offset = next() ?? offset;
        } else if (id === 0x5455 && data.length >= 5 && data[0]! & 1) {
          mtime = data.readInt32LE(1) * 1000;
        } else if (id === 0x000a) {
          // NTFS: 4 reserved bytes, then tags; tag 1 holds the times in 100 ns since 1601.
          for (let t = 4; t + 4 <= data.length; ) {
            const tag = data.readUInt16LE(t);
            const tagLength = data.readUInt16LE(t + 2);
            if (tag === 1 && tagLength >= 8 && t + 12 <= data.length) {
              mtime = Number(data.readBigUInt64LE(t + 4) / 10_000n) - 11_644_473_600_000;
            }
            t += 4 + tagLength;
          }
        } else if (id === 0x7075 && data.length >= 5 && data[0] === 1 && data.readUInt32LE(1) === crc32(nameBytes)) {
          name = data.subarray(5).toString("utf8");
        }
        e += 4 + length;
      }

      name = name.replace(/\\/g, "/");
      const mode = madeBy === 3 ? external >>> 16 : 0; // Unix: the file's mode.
      entries.push({
        name,
        directory: name.endsWith("/") || (mode & 0o170000) === 0o040000,
        symlink: (mode & 0o170000) === 0o120000,
        encrypted: (flags & 1) !== 0,
        method,
        crc,
        compressedSize,
        size,
        mtime,
        offset,
      });
      p = end;
    }
    if (entries.length !== central.count && central.count !== 0xffff) throw new ZipError("The ZIP file is damaged.");
    return entries;
  } finally {
    await file.close();
  }
}

/** Whether this module can read the entry's bytes. */
export function readable(entry: ZipEntry): boolean {
  return !entry.encrypted && (entry.method === 0 || entry.method === 8);
}

/** Counts the bytes and their CRC, failing as soon as there are more than the entry states. */
class Check extends Transform {
  private crc = 0;
  private size = 0;
  constructor(private readonly entry: ZipEntry) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    this.size += chunk.length;
    if (this.size > this.entry.size) return done(new ZipError(`${this.entry.name} is larger than the ZIP file says.`));
    this.crc = crc32(chunk, this.crc);
    done(null, chunk);
  }
  override _flush(done: TransformCallback): void {
    if (this.size !== this.entry.size || this.crc >>> 0 !== this.entry.crc >>> 0) {
      return done(new ZipError(`${this.entry.name} is damaged in the ZIP file.`));
    }
    done();
  }
}

/**
 * The entry's bytes, uncompressed, as a stream that fails when they do not match the entry's
 * size and CRC. The entry must be `readable`.
 */
export async function entryStream(path: string, entry: ZipEntry): Promise<Readable> {
  const file = await open(path, "r");
  let start: number;
  try {
    const local = await readAt(file, entry.offset, 30);
    if (local.readUInt32LE(0) !== LOCAL) throw new ZipError("The ZIP file is damaged.");
    start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    await file.close();
  }
  const check = new Check(entry);
  if (entry.compressedSize === 0) {
    check.end();
    return check;
  }
  const raw = createReadStream(path, { start, end: start + entry.compressedSize - 1 });
  raw.on("error", (err) => check.destroy(err));
  if (entry.method === 0) return raw.pipe(check);
  const inflate = createInflateRaw();
  inflate.on("error", (err) => check.destroy(err));
  return raw.pipe(inflate).pipe(check);
}

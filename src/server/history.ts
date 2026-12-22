/**
 * Earlier versions of notes (Requirements: 47; decisions.md, "Note history and the bin"), kept as
 * plain files in `/data/history`, one folder per note named as its file, one file per version:
 * `history/Projects/Garden plan.md/2026-12-12T10-30-05Z_Chrome on Android.md`.
 *
 * Only what Helium Notes does is recorded: nothing watches the notes folder for history. Before
 * Helium Notes writes over or deletes a note, though, the file on disk is kept first when it differs
 * from the latest version (`keep`), with the source `outside`, so a change made elsewhere can be
 * gone back to. After it writes, the new content is recorded (`record`): a save within the
 * interval of the version it continues, from the same source, replaces that version instead of
 * adding one. Which version may still be replaced is known only in memory: after a restart, the
 * next save starts a new one, which loses nothing.
 *
 * Every method is called inside the notes' write queue (note-store.ts), so no two run at once.
 */
import type { Dirent } from "node:fs";
import { readdir, rm, rmdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { moveFile, NOTE_EXT, noteVersion, readNoteBytes, writeAtomically } from "./note-files";

/** The folder of the data volume holding the history. */
export const HISTORY_DIR = "history";

/** The source of a version found on disk, changed by something else than Helium Notes. */
export const OUTSIDE = "outside";

/**
 * The source of a note's first version when it was there before it had a history (written
 * before history existed, or by another tool): what it was, not a change made elsewhere.
 */
export const EXISTING = "existing";

/**
 * Who made a change: `name` is written in the version's file name and shown (the device, an
 * agent's token name); `key` tells apart the changes that may be merged into one version (the
 * same device and editor, the same token), never shown.
 */
export interface Source {
  name: string;
  key: string;
}

/** The source of a version kept from disk. */
export const OUTSIDE_SOURCE: Source = { name: OUTSIDE, key: OUTSIDE };

/** One version, as listed: `id` is its file name. */
export interface Version {
  id: string;
  /** When it was saved, in ms (to the second). */
  time: number;
  source: string;
  /** Its size in bytes. */
  size: number;
}

const VERSION_NAME = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ)(?:-(\d+))?_(.+)\.md$/;

/** A time as written in file names: UTC to the second, `-` for colons (refused on SMB and Windows). */
export function stamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace(/:/g, "-") + "Z";
}

/** The time a stamp stands for, in ms, or NaN. */
export function stampTime(text: string): number {
  const m = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\dZ)$/.exec(text);
  return m ? Date.parse(`${m[1]}:${m[2]}:${m[3]}`) : NaN;
}

/** A source's name made safe for a file name: no slashes, colons or other characters SMB refuses. */
export function safeSourceName(name: string): string {
  const safe = name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 60);
  return safe || "unknown";
}

/** A version's file name read: its time, the number given to a second one in the same second, its source. */
export function parseVersionName(name: string): { time: number; n: number; source: string } | null {
  const m = VERSION_NAME.exec(name);
  if (!m) return null;
  const time = stampTime(m[1]!);
  return Number.isNaN(time) ? null : { time, n: m[2] ? Number(m[2]) : 1, source: m[3]! };
}

/** The versions in a note's history folder, newest first (none when there is no folder). */
export async function listVersions(folder: string): Promise<Version[]> {
  const entries: Dirent[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const found: (Version & { n: number })[] = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const parsed = parseVersionName(e.name);
    if (!parsed) continue;
    const info = await stat(join(folder, e.name)).catch(() => null);
    if (!info) continue;
    found.push({ id: e.name, time: parsed.time, source: parsed.source, size: info.size, n: parsed.n });
  }
  found.sort((a, b) => b.time - a.time || b.n - a.n);
  return found.map(({ n: _, ...v }) => v);
}

/** Whether `id` can only be a version's file name in its folder (nothing that leads elsewhere). */
export function validVersionId(id: string): boolean {
  return parseVersionName(id) !== null && !id.includes("/") && !id.includes("\\");
}

/**
 * Whether a note's path (without `.md`) stays inside the history folder: relative, no empty,
 * `.` or `..` segment, no backslash or NUL. Paths sent by the client are checked against this
 * before reaching a history folder (NoteStore), which also refuses any other (History.folder).
 */
export function validHistoryPath(path: string): boolean {
  return (
    path !== "" &&
    path.length <= 4096 &&
    !/[\\\0]/.test(path) &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}

/** A free file name in `folder` for a version at `time` from `source`: numbered when that second is taken. */
async function freeName(folder: string, time: number, source: string): Promise<string> {
  const names = new Set(await readdir(folder).catch(() => [] as string[]));
  const s = stamp(time);
  const prefix = (n: number) => (n < 2 ? s : `${s}-${n}`);
  for (let n = 1; ; n++) {
    if (![...names].some((name) => name.startsWith(prefix(n) + "_"))) return `${prefix(n)}_${source}${NOTE_EXT}`;
  }
}

/** The version that may still be replaced, per note. */
interface Open {
  file: string;
  key: string;
  /** When its first save was: it is replaced only within the interval from then. */
  started: number;
}

export interface HistoryOptions {
  /** The current time, in ms (tests set it). */
  now?: () => number;
  /** The interval and maximum age, read at each use (config.yaml). */
  settings: () => Promise<{ historyIntervalMs: number; historyMaxAgeMs: number }>;
  log?: (message: string) => void;
}

export class History {
  readonly root: string;
  private readonly now: () => number;
  private readonly open = new Map<string, Open>();
  /** The version (hash of the content) of each note's latest version, once known. */
  private readonly latest = new Map<string, string | null>();

  constructor(
    dataDir: string,
    private readonly options: HistoryOptions,
  ) {
    this.root = join(dataDir, HISTORY_DIR);
    this.now = options.now ?? Date.now;
  }

  /**
   * The history folder of the note at `path` (without `.md`): named as its file. Throws for a
   * path that could leave the history folder (validHistoryPath): callers check paths from
   * outside first, so this only guards against a path that slipped through.
   */
  folder(path: string): string {
    if (!validHistoryPath(path)) throw new Error(`Invalid history path: ${JSON.stringify(path)}`);
    return join(this.root, ...path.split("/")) + NOTE_EXT;
  }

  /** The note's versions, newest first. */
  versions(path: string): Promise<Version[]> {
    return listVersions(this.folder(path));
  }

  /** One version's content, or null when there is no such version. */
  async read(path: string, id: string): Promise<string | null> {
    if (!validVersionId(id)) return null;
    return Bun.file(join(this.folder(path), id))
      .text()
      .catch(() => null);
  }

  /** The hash of the note's latest version's content, or null when it has none. */
  private async latestVersion(path: string): Promise<string | null> {
    if (this.latest.has(path)) return this.latest.get(path)!;
    const [newest] = await this.versions(path);
    const content = newest ? await this.read(path, newest.id) : null;
    const version = content === null ? null : noteVersion(content);
    this.latest.set(path, version);
    return version;
  }

  /** Writes a version, numbered when its second is taken (`bytes` in place of the text, when given: see keep); answers its file. */
  private async write(path: string, content: string, source: string, time: number, bytes?: Uint8Array): Promise<string> {
    const folder = this.folder(path);
    const file = join(folder, await freeName(folder, time, safeSourceName(source)));
    await writeAtomically(file, bytes ?? content);
    this.latest.set(path, noteVersion(content));
    return file;
  }

  /**
   * Before Helium Notes writes over or deletes the note at `path`: its content on disk (`disk`, null
   * when there is none) is kept as a version from `outside` when it differs from the latest
   * version, or from `existing` when there is none yet (a note never changed in Helium Notes). `modified` is the
   * file's modification time, used as the version's time when it falls after the latest one and
   * not in the future. Ends any version that could still be replaced. `source` replaces
   * `outside` (an import keeps the note as it was here as `existing`). `file`, the note's file:
   * when it is not valid UTF-8 (a note written elsewhere in another encoding), `disk` has U+FFFD
   * in place of what could not be read, so its bytes are kept instead, as they are, and the log
   * says so: what Helium Notes writes next is UTF-8, and the original stays in the history.
   */
  async keep(path: string, disk: string | null, modified?: number, source?: string, file?: string): Promise<void> {
    if (disk === null) return;
    if ((await this.latestVersion(path)) === noteVersion(disk)) return;
    this.open.delete(path);
    const now = this.now();
    const [newest] = await this.versions(path);
    const time = modified !== undefined && modified <= now && (!newest || modified >= newest.time + 1000) ? modified : now;
    // Only when U+FFFD is there: a note in UTF-8 is not read twice.
    const raw = file !== undefined && disk.includes("\uFFFD") ? await readNoteBytes(file).catch(() => null) : null;
    const bytes = raw?.bytes && raw.text === disk ? raw.bytes : undefined;
    await this.write(path, disk, source ?? (newest ? OUTSIDE : EXISTING), time, bytes);
    if (bytes) this.options.log?.(`History: ${path} is not UTF-8; its bytes are kept as they were in its history, and Helium Notes writes it as UTF-8 from now on`);
  }

  /**
   * Where a version brought by an import (`id`, its file name in the other history) goes in the
   * note's history at `path`: under its own name, or, when that name holds other content, the
   * next free number in its second. Null when that very version is here already (`same` tells,
   * given the file there). The caller writes the file, then calls `imported`.
   */
  async importTarget(path: string, id: string, same: (file: string) => Promise<boolean>): Promise<string | null> {
    const parsed = parseVersionName(id);
    if (!parsed || !validVersionId(id)) return null;
    const folder = this.folder(path);
    const file = join(folder, id);
    if (!(await stat(file).catch(() => null))) return file;
    if (await same(file)) return null;
    return join(folder, await freeName(folder, parsed.time, parsed.source));
  }

  /** After versions were written into the note's history from elsewhere (an import): read it again. */
  imported(path: string): void {
    this.forget(path);
  }

  /** Whether one of the note's versions has this content. */
  async holds(path: string, content: string): Promise<boolean> {
    const wanted = noteVersion(content);
    for (const v of await this.versions(path)) {
      const text = await this.read(path, v.id);
      if (text !== null && noteVersion(text) === wanted) return true;
    }
    return false;
  }

  /**
   * After Helium Notes wrote `content` to the note at `path`, for `source`: a new version, or the
   * version this source started within the interval replacing it. Nothing when the content is
   * the latest version's already.
   */
  async record(path: string, content: string, source: Source): Promise<void> {
    if ((await this.latestVersion(path)) === noteVersion(content)) return;
    const now = this.now();
    const { historyIntervalMs } = await this.options.settings();
    const open = this.open.get(path);
    if (open && open.key === source.key && now - open.started < historyIntervalMs && (await stat(open.file).catch(() => null))) {
      const file = await this.write(path, content, source.name, now);
      if (file !== open.file) await rm(open.file, { force: true });
      this.open.set(path, { ...open, file });
      return;
    }
    const file = await this.write(path, content, source.name, now);
    this.open.set(path, { file, key: source.key, started: now });
  }

  /** Ends the version that could still be replaced: the next change starts a new one. */
  close(path: string): void {
    this.open.delete(path);
  }

  /**
   * Moves the note's history from `from` to `to` (a rename or move in Helium Notes). A history
   * already at `to` (a note there before, deleted outside Helium Notes) is merged with it: both are
   * that path's.
   */
  async move(from: string, to: string): Promise<void> {
    if (from === to) return;
    const source = this.folder(from);
    if (!(await stat(source).catch(() => null))) return;
    await this.adopt(to, source);
    this.forget(from);
    this.forget(to);
    await this.removeEmptyFolders(source);
  }

  /**
   * Puts the versions of the history folder `source` (anywhere: the bin, another note's) into the
   * note's history at `path`, merged with one there; a version whose name is taken there is left
   * out (the same version). `source` is removed.
   */
  async adopt(path: string, source: string): Promise<void> {
    const target = this.folder(path);
    if (!(await stat(target).catch(() => null))) {
      await moveFile(source, target);
    } else if (await stat(source).catch(() => null)) {
      for (const name of await readdir(source).catch(() => [] as string[])) {
        if (!(await stat(join(target, name)).catch(() => null))) await moveFile(join(source, name), join(target, name));
      }
      await rm(source, { recursive: true, force: true });
    }
    this.forget(path);
  }

  /**
   * The note's history folder, given up (to the bin): the caller moves it away. Null when there
   * is none.
   */
  async release(path: string): Promise<string | null> {
    const folder = this.folder(path);
    this.forget(path);
    return (await stat(folder).catch(() => null)) ? folder : null;
  }

  /** Deletes the note's whole history (a new note discarded, or an orphan deleted for good). */
  async remove(path: string): Promise<void> {
    const folder = this.folder(path);
    await rm(folder, { recursive: true, force: true });
    this.forget(path);
    await this.removeEmptyFolders(folder);
  }

  /** Deletes one version. False when there was no such version. */
  async deleteVersion(path: string, id: string): Promise<boolean> {
    if (!validVersionId(id)) return false;
    const folder = this.folder(path);
    const file = join(folder, id);
    if (!(await stat(file).catch(() => null))) return false;
    await rm(file);
    if (this.open.get(path)?.file === file) this.open.delete(path);
    this.latest.delete(path);
    if (!(await readdir(folder).catch(() => [])).length) {
      await rmdir(folder).catch(() => {});
      await this.removeEmptyFolders(folder);
    }
    return true;
  }

  /** Every note path with a history folder, found on disk. */
  async paths(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string, prefix: string): Promise<void> => {
      const entries: Dirent[] = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        const full = join(dir, e.name);
        const path = prefix + e.name;
        // A history folder holds versions; a folder of notes holds folders.
        if (e.name.endsWith(NOTE_EXT) && (await readdir(full).catch(() => [] as string[])).some((n) => parseVersionName(n))) {
          found.push(path.slice(0, -NOTE_EXT.length));
        } else {
          await walk(full, path + "/");
        }
      }
    };
    await walk(this.root, "");
    return found.sort((a, b) => a.localeCompare(b));
  }

  /**
   * Thins every history out (decisions.md, "Note history and the bin"): every version for a day,
   * then the latest one in each hour for a week, in each day for a month, in each week up to the
   * maximum age, after which versions are deleted. The latest version of a note that exists
   * (`live`) always stays, and a version that may still be replaced is never touched.
   */
  async thin(live: (path: string) => Promise<boolean>): Promise<number> {
    const { historyMaxAgeMs } = await this.options.settings();
    const now = this.now();
    const openFiles = new Set([...this.open.values()].map((o) => o.file));
    let deleted = 0;
    const thinnedPaths: string[] = [];
    for (const path of await this.paths()) {
      const folder = this.folder(path);
      const versions = await listVersions(folder);
      const kept = thinned(versions, now, historyMaxAgeMs, await live(path));
      let fromThis = 0;
      for (const v of versions) {
        const file = join(folder, v.id);
        if (kept.has(v.id) || openFiles.has(file)) continue;
        await rm(file, { force: true });
        fromThis++;
      }
      if (fromThis) thinnedPaths.push(`${path} (${fromThis})`);
      deleted += fromThis;
      if (kept.size < versions.length) {
        this.latest.delete(path);
        if (!(await readdir(folder).catch(() => [])).length) {
          await rmdir(folder).catch(() => {});
          await this.removeEmptyFolders(folder);
        }
      }
    }
    if (deleted) {
      const shown = thinnedPaths.length > 10 ? [...thinnedPaths.slice(0, 10), `${thinnedPaths.length - 10} more notes`] : thinnedPaths;
      this.options.log?.(`History: ${deleted} earlier version${deleted === 1 ? "" : "s"} thinned out: ${shown.join(", ")}`);
    }
    return deleted;
  }

  private forget(path: string): void {
    this.open.delete(path);
    this.latest.delete(path);
  }

  /** Removes `folder`'s parents left empty, up to the history folder, which stays. */
  private async removeEmptyFolders(folder: string): Promise<void> {
    for (let dir = dirname(folder); dir.startsWith(this.root + "/") || dir === this.root; dir = dirname(dir)) {
      if (dir === this.root) break;
      if (!(await rmdir(dir).then(() => true, () => false))) break;
    }
  }
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The ids of the versions thinning keeps (`versions` newest first). */
export function thinned(versions: readonly Version[], now: number, maxAgeMs: number, live: boolean): Set<string> {
  const kept = new Set<string>();
  const seen = new Set<string>();
  versions.forEach((v, i) => {
    const age = now - v.time;
    if (age < DAY) {
      kept.add(v.id);
      return;
    }
    const bucket = age < 7 * DAY ? `h${Math.floor(v.time / HOUR)}` : age < 30 * DAY ? `d${Math.floor(v.time / DAY)}` : `w${Math.floor(v.time / (7 * DAY))}`;
    // A live note's latest version stays, and stands for its hour, day or week.
    if (i === 0 && live) {
      kept.add(v.id);
      seen.add(bucket);
      return;
    }
    if (age >= maxAgeMs || seen.has(bucket)) return;
    seen.add(bucket);
    kept.add(v.id);
  });
  return kept;
}

/** The source of a change made in the app: the device, as the Account page names it; one editor's saves merged together. */
export function appSource(session: { id: string; userAgent: string; installed: boolean }, describe: (ua: string, installed: boolean) => string, edit?: string): Source {
  return { name: describe(session.userAgent, session.installed), key: `app:${session.id}:${edit ?? ""}` };
}

/** The source of a change made by an agent or a script: its token's name, and the interface. */
export function tokenSource(token: { id: string; name: string }, via: "MCP" | "REST"): Source {
  return { name: `${token.name} (${via})`, key: `${via}:${token.id}` };
}

/**
 * A shared folder as both sides of a share see it (Requirements: 55): its notes and files by path
 * inside it (`Plan.md`, `Attachments/seed.png`; notes with `.md`, so one list holds both), each
 * with its version, read, written, deleted and renamed through the note store (note-store.ts) and
 * its one write queue, so a sync never overwrites a change made meanwhile here: every write and
 * delete says which version it replaces. The sync uses it for this side (sync.ts), and the routes
 * the other side calls use it for theirs (peer-routes.ts).
 */
import { lstat, realpath, stat } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { isNoteName } from "../attachments";
import { matchPath } from "../folders";
import type { Source } from "../history";
import { fileVersion, NOTE_EXT, noteVersion, walkNotesFolder } from "../note-files";
import type { NoteStore } from "../note-store";
import { readIgnoreTest } from "../settings";
import { pathKey } from "./store";

/** A note or file in a shared folder: its path inside it, its version, size and modification time (ms). */
export interface Entry {
  path: string;
  version: string;
  size: number;
  mtime: number;
}

/** What a write or delete did: done (with the version written), refused because the version there differs, or failed. */
export type WriteResult = { ok: true; version: string } | { ok: false; error: "conflict"; version: string | null } | { ok: false; error: string };

/** Versions already computed, by file, size and modification time: a scan reads only what changed. */
const versions = new Map<string, { size: number; mtime: number; version: string }>();
const MAX_CACHED = 50_000;

/** A note's or file's version from its bytes: a note's as the note store has it (of its text). */
export function versionOf(path: string, bytes: Uint8Array): string {
  return isNoteName(path) ? noteVersion(new TextDecoder().decode(bytes)) : fileVersion(bytes);
}

/** The text of a note's bytes, as the note store reads it. */
export const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export class SharedFolder {
  constructor(
    readonly store: NoteStore,
    /** The folder in the notes folder (`Family/Garden`). */
    readonly root: string,
  ) {}

  /** A path inside the folder as a path in the notes folder, a note's without `.md`. */
  private full(path: string): string {
    const p = `${this.root}/${path}`;
    return isNoteName(p) ? p.slice(0, -NOTE_EXT.length) : p;
  }

  /** A path in the notes folder (a note's without `.md`) as one inside the folder, a note's with `.md`. */
  private inside(full: string, note: boolean): string {
    return full.slice(this.root.length + 1) + (note ? NOTE_EXT : "");
  }

  /**
   * Whether a path inside the folder stays there on disk: a symbolic link in it may lead elsewhere
   * in the notes, which the note store allows and the other side must not reach. Its folders and
   * name matched as the store matches them, then the nearest one there followed to its real place.
   */
  private async within(path: string): Promise<boolean> {
    const base = await realpath(join(this.store.notesDir, this.root)).catch(() => null);
    if (!base || path.split("/").some((s) => s === "" || s.startsWith("."))) return false;
    let at = join(this.store.notesDir, await matchPath(this.store.notesDir, `${this.root}/${path}`));
    const top = join(this.store.notesDir, this.root);
    for (; at.startsWith(top + sep); at = dirname(at)) {
      // lstat: a link leading nowhere is one too, not a free name.
      if (!(await lstat(at).catch(() => null))) continue;
      const real = await realpath(at).catch(() => null);
      return real !== null && real.startsWith(base + sep);
    }
    return true;
  }

  /** Whether the folder is there, inside the notes folder (a symbolic link out of it does not count). */
  async exists(): Promise<boolean> {
    const root = await realpath(this.store.notesDir).catch(() => null);
    const real = await realpath(join(this.store.notesDir, ...this.root.split("/"))).catch(() => null);
    if (!root || !real || !real.startsWith(root + sep)) return false;
    return (await stat(real).catch(() => null))?.isDirectory() ?? false;
  }

  /** Every note and file in it, by pathKey, with its version (computed only for what changed since the last scan). */
  async scan(): Promise<Map<string, Entry>> {
    const dir = join(this.store.notesDir, this.root);
    const { notes, files } = await walkNotesFolder(dir, await readIgnoreTest(this.store.dataDir));
    const all = [...notes.map((n) => ({ ...n, path: n.path + NOTE_EXT })), ...files];
    const found = new Map<string, Entry>();
    for (const f of all) {
      const file = join(dir, f.path);
      let cached = versions.get(file);
      if (!cached || cached.size !== f.size || cached.mtime !== f.mtime) {
        const bytes = await Bun.file(file).bytes().catch(() => null);
        if (!bytes) continue; // Gone meanwhile.
        cached = { size: f.size, mtime: f.mtime, version: versionOf(f.path, bytes) };
        if (versions.size >= MAX_CACHED) versions.clear();
        versions.set(file, cached);
      }
      found.set(pathKey(f.path), { path: f.path, version: cached.version, size: f.size, mtime: f.mtime });
    }
    return found;
  }

  /** A note's or file's bytes and version; null when it is not there. */
  async read(path: string): Promise<{ bytes: Uint8Array; version: string } | null> {
    const file = (await this.within(path)) ? await this.store.file(`${this.root}/${path}`) : null;
    if (!file) return null;
    const bytes = await Bun.file(file).bytes().catch(() => null);
    return bytes ? { bytes, version: versionOf(path, bytes) } : null;
  }

  /** Writes a note or file: created when `base` is null, else only over that version. */
  async write(path: string, bytes: Uint8Array, base: string | null, source: Source): Promise<WriteResult> {
    if (!(await this.within(path))) return { ok: false, error: "invalid_path" };
    if (isNoteName(path)) {
      const saved = await this.store.save(this.full(path), textOf(bytes), base, undefined, source);
      if (saved.ok) return { ok: true, version: saved.version };
      return saved.error === "conflict" ? { ok: false, error: "conflict", version: saved.version } : { ok: false, error: saved.error };
    }
    const written = await this.store.writeFile(this.full(path), bytes, base, source);
    if (written.ok) return { ok: true, version: written.version };
    return written.error === "conflict" ? { ok: false, error: "conflict", version: (written as { version: string | null }).version } : { ok: false, error: written.error };
  }

  /** Deletes a note or file to the bin, only while its version is `base`; one not there counts as deleted. */
  async remove(path: string, base: string, source: Source): Promise<WriteResult> {
    if (!(await this.within(path))) return { ok: false, error: "invalid_path" };
    const deleted = isNoteName(path) ? await this.store.delete(this.full(path), base, [], source) : await this.store.deleteFile(this.full(path), base, source);
    if (deleted.ok || deleted.error === "not_found") return { ok: true, version: base };
    return deleted.error === "conflict" ? { ok: false, error: "conflict", version: (deleted as { version: string | null }).version } : { ok: false, error: deleted.error };
  }

  /**
   * Renames or moves a note or file inside the folder, with the links to it rewritten as when the
   * user renames it here; a note changed meanwhile is renamed as it is (a rename loses nothing).
   */
  async rename(kind: "note" | "file", from: string, to: string, source: Source): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
    if (!(await this.within(from)) || !(await this.within(to))) return { ok: false, error: "invalid_path" };
    if (kind === "note") {
      if (!isNoteName(from) || !isNoteName(to)) return { ok: false, error: "invalid_path" };
      const version = await this.store.version(this.full(from));
      if (version === null) return { ok: false, error: "not_found" };
      const renamed = await this.store.rename(this.full(from), this.full(to), version, [], source);
      return renamed.ok ? { ok: true, path: this.inside(renamed.path, true) } : { ok: false, error: renamed.error };
    }
    if (isNoteName(from) || isNoteName(to)) return { ok: false, error: "invalid_path" };
    const renamed = await this.store.renameAttachment(this.full(from), this.full(to), source);
    return renamed.ok ? { ok: true, path: this.inside(renamed.path, false) } : { ok: false, error: renamed.error };
  }

  /**
   * The folder's state cheaply, without reading files: paths, sizes and modification times, to
   * tell whether anything changed since it was last looked at.
   */
  async fingerprint(): Promise<string> {
    const { notes, files } = await walkNotesFolder(join(this.store.notesDir, this.root), await readIgnoreTest(this.store.dataDir));
    const hash = new Bun.CryptoHasher("sha256");
    for (const f of [...notes, ...files]) hash.update(`${f.path}\0${f.size}\0${f.mtime}\n`);
    return hash.digest("hex");
  }
}

/** The source of a change made by the other side of a share, for history and the bin: its instance's name. */
export function shareSource(origin: { id: string; name: string }): Source {
  return { name: `${origin.name} (sharing)`, key: `share:${origin.id}` };
}

/** Whether a source is a share's (sharing/ never sends back the renames it made itself). */
export const isShareSource = (source: Source) => source.key.startsWith("share:");

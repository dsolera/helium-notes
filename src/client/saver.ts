import type { DraftStore } from "./drafts";

export type SaveState = "saved" | "pending" | "saving" | "offline" | "conflict" | "error";

/** The other version of a note, when a save found it changed elsewhere (null: deleted). */
export interface Conflict {
  version: string | null;
  content: string | null;
}

/** Thrown by a SaveFn when the note changed since `base`. */
export class ConflictError extends Error {
  constructor(readonly current: Conflict) {
    super("conflict");
  }
}

/** Thrown by a SaveFn when the server refused the save for good (not a network problem). */
export class RefusedError extends Error {}

export type SaveFn = (content: string, base: string | null, keepalive: boolean) => Promise<{ version: string }>;

export interface SaverOptions {
  path: string;
  /** The version being edited; null for a new note. */
  base: string | null;
  /** The content of that version, or null when unknown (a restored draft from another version). */
  saved: string | null;
  save: SaveFn;
  drafts: DraftStore;
  onState: (state: SaveState) => void;
  onConflict: (current: Conflict) => void;
  /** Pause after the last change before saving. */
  delay?: number;
  /** Pause before saving again after a failed attempt. */
  retryDelay?: number;
}

/**
 * Saves a note while it is edited (Requirements: 6, 7):
 * - every change is kept as a draft on the device at once;
 * - it is saved to the server after a short pause, and at once on flush (app hidden, leaving
 *   the editor);
 * - saves carry the version they started from, so a note changed elsewhere is never
 *   overwritten: the conflict is reported and saving stops until it is resolved;
 * - when the server cannot be reached, saving is retried; the draft stays meanwhile.
 * Only one save is in flight at a time.
 */
export class NoteSaver {
  private base: string | null;
  private saved: string | null;
  private latest: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private state: SaveState = "saved";
  /** Discarded (discard()): nothing is saved or kept any more. */
  private discarded = false;

  constructor(private readonly o: SaverOptions) {
    this.base = o.base;
    this.saved = o.saved;
  }

  get current(): SaveState {
    return this.state;
  }

  /** The version on the server after the last save; null while a new note is not created. */
  get version(): string | null {
    return this.base;
  }

  /** The content of that version: what the server has, as far as this editor knows. */
  get savedContent(): string | null {
    return this.saved;
  }

  /** Whether everything typed has reached the server. */
  get isSaved(): boolean {
    return this.latest === null || this.latest === this.saved;
  }

  /** Records new content: kept as a draft now, saved after a pause. */
  change(content: string): void {
    if (this.discarded) return;
    this.latest = content;
    if (this.isSaved) {
      this.o.drafts.remove(this.o.path);
      this.clearTimer();
      if (this.state !== "conflict") this.setState("saved");
      return;
    }
    this.o.drafts.set(this.o.path, { content, base: this.base, updated: Date.now() });
    if (this.state === "conflict") return;
    if (this.state !== "offline" && this.state !== "saving") this.setState("pending");
    this.schedule(this.o.delay ?? 1000);
  }

  /** Saves now if anything is unsaved. Resolves once the content seen so far is saved or failed. */
  async flush(keepalive = false): Promise<void> {
    this.clearTimer();
    while (this.inflight) await this.inflight;
    if (this.isSaved || this.state === "conflict") return;
    this.inflight = this.saveOnce(keepalive);
    try {
      await this.inflight;
    } finally {
      this.inflight = null;
    }
  }

  /** Whether a save is on its way: the version may be about to change. */
  get busy(): boolean {
    return this.inflight !== null || this.state === "saving";
  }

  /**
   * A change made elsewhere, noticed before saving (an open note checks from time to time): the
   * same as a save that found it, so saving pauses and the conflict is reported at once.
   */
  reportConflict(current: Conflict): void {
    if (this.state === "conflict") return;
    this.clearTimer();
    this.setState("conflict");
    this.o.onConflict(current);
  }

  /** Resolves a conflict by saving this content over the version given (the other one). */
  overwrite(otherVersion: string | null): Promise<void> {
    // Nothing typed yet (a conflict noticed before any edit): what this editor shows is the
    // version it started from.
    if (this.latest === null) this.latest = this.saved ?? "";
    this.base = otherVersion;
    this.saved = null;
    this.setState("pending");
    return this.flush();
  }

  /** Resolves a conflict by taking the other version: the edits here are dropped. */
  takeOther(version: string, content: string): void {
    this.base = version;
    this.saved = content;
    this.latest = content;
    this.o.drafts.remove(this.o.path);
    this.setState("saved");
  }

  /**
   * Drops everything not saved yet: no more saves or retries, and the draft is removed. Resolves,
   * once a save already on its way has landed, with the version then on the server (null: a new
   * note that was never created), so the caller can delete what that save made.
   */
  async discard(): Promise<string | null> {
    this.discarded = true;
    this.clearTimer();
    this.latest = null;
    while (this.inflight) await this.inflight.catch(() => {});
    this.clearTimer();
    this.o.drafts.remove(this.o.path);
    return this.base;
  }

  /** Stops timers. Call flush() first to save what is pending. */
  dispose(): void {
    this.clearTimer();
  }

  private async saveOnce(keepalive: boolean): Promise<void> {
    const content = this.latest!;
    this.setState("saving");
    try {
      const { version } = await this.o.save(content, this.base, keepalive);
      this.base = version;
      this.saved = content;
      if (this.isSaved) {
        this.o.drafts.remove(this.o.path);
        this.setState("saved");
      } else {
        // Typed while saving: keep the draft on the new version and save again.
        this.o.drafts.set(this.o.path, { content: this.latest!, base: version, updated: Date.now() });
        this.setState("pending");
        this.schedule(this.o.delay ?? 1000);
      }
    } catch (err) {
      if (err instanceof ConflictError && err.current.version !== null && err.current.content === content) {
        // The server has exactly this content already: an earlier save reached it, but its
        // answer did not reach us (it timed out). Not a conflict.
        this.base = err.current.version;
        this.saved = content;
        if (this.isSaved) {
          this.o.drafts.remove(this.o.path);
          this.setState("saved");
        } else {
          this.setState("pending");
          this.schedule(this.o.delay ?? 1000);
        }
      } else if (err instanceof ConflictError) {
        this.setState("conflict");
        this.o.onConflict(err.current);
      } else if (err instanceof RefusedError) {
        this.setState("error");
      } else {
        this.setState("offline");
        this.schedule(this.o.retryDelay ?? 10_000);
      }
    }
  }

  private schedule(ms: number): void {
    this.clearTimer();
    if (this.discarded) return;
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setState(state: SaveState): void {
    if (state === this.state) return;
    this.state = state;
    this.o.onState(state);
  }
}

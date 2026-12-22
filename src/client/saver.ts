import { mergeTexts } from "../shared/merge";
import type { DraftStore } from "./drafts";

/** How many unanswered saves are remembered (`unanswered`): each failed try adds the text then typed, and only a lost answer needs one. */
const MAX_UNANSWERED = 20;

export type SaveState = "saved" | "pending" | "saving" | "offline" | "conflict" | "error";

/** The other version of a note, when a save found it changed elsewhere (null: deleted). */
export interface Conflict {
  version: string | null;
  content: string | null;
  /** Gone because it was renamed or moved in Helium Notes: its path now. */
  renamed?: string;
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
  /**
   * The note changed elsewhere and the edits could not be merged with it: `overlaps` places
   * where both changed the same lines (resolveOverlaps), or none when it was not tried (no base
   * text, the note deleted, or no `onMerged`).
   */
  onConflict: (current: Conflict, overlaps?: number) => void;
  /**
   * The edits merged with a version saved elsewhere (merge.ts): the text to show, then saved.
   * Without it, a change elsewhere is always a conflict.
   */
  onMerged?: (text: string) => void;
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
 *   overwritten: the edits are merged with it (merge.ts, with `onMerged`) and saved, or, where
 *   both changed the same lines, the conflict is reported and saving stops until it is resolved;
 * - the text the edits started from is kept beside the draft, so edits restored or sent later
 *   (after offline editing) can still be merged;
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
  /** The version whose text is kept beside the draft (keepDraft). */
  private baseKept: string | null = null;
  /** A merge that found overlaps, waiting for resolveOverlaps. */
  private pendingMerge: { base: string; theirs: string; version: string } | null = null;
  /**
   * Texts sent over the current base whose answer never came (timed out, connection lost): the
   * server may have saved any of them. A conflict showing one of them is this editor's own save,
   * not a change made elsewhere. Emptied whenever the base changes.
   */
  private unanswered: string[] = [];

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
      this.dropDraft();
      this.clearTimer();
      if (this.state !== "conflict") this.setState("saved");
      return;
    }
    this.keepDraft(content);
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
    const overlaps = this.merge(current);
    if (overlaps === 0) return;
    this.setState("conflict");
    this.o.onConflict(current, overlaps ?? undefined);
  }

  /**
   * After a conflict with overlaps: the merge made again, taking `prefer`'s side where both
   * changed the same lines (the other changes of both sides kept), and saved.
   */
  resolveOverlaps(prefer: "mine" | "theirs"): Promise<void> {
    const p = this.pendingMerge;
    if (!p) return Promise.resolve();
    const { text } = mergeTexts(p.base, this.latest ?? p.base, p.theirs, prefer);
    this.useMerged(text, p.version, p.theirs);
    return this.flush();
  }

  /** Resolves a conflict by saving this content over the version given (the other one). */
  overwrite(otherVersion: string | null): Promise<void> {
    this.pendingMerge = null;
    this.unanswered = [];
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
    this.pendingMerge = null;
    this.unanswered = [];
    this.base = version;
    this.saved = content;
    this.latest = content;
    this.dropDraft();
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
    this.dropDraft();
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
      this.unanswered = [];
      if (this.isSaved) {
        this.dropDraft();
        this.setState("saved");
      } else {
        // Typed while saving: keep the draft on the new version and save again.
        this.keepDraft(this.latest!);
        this.setState("pending");
        this.schedule(this.o.delay ?? 1000);
      }
    } catch (err) {
      const own =
        err instanceof ConflictError && err.current.version !== null && err.current.content !== null
          ? err.current.content === content || this.unanswered.includes(err.current.content)
          : false;
      if (own) {
        // The server has what this editor sent: an earlier save reached it, but its answer did
        // not reach us (it timed out), and typing may have gone on since. Not a conflict: that
        // text is the base now, and what was typed since is saved over it.
        const { version: theirs, content: text } = (err as ConflictError).current as { version: string; content: string };
        this.base = theirs;
        this.saved = text;
        this.unanswered = [];
        if (this.isSaved) {
          this.dropDraft();
          this.setState("saved");
        } else {
          this.keepDraft(this.latest!);
          this.setState("pending");
          this.schedule(0);
        }
      } else if (err instanceof ConflictError) {
        // Changed elsewhere: merged and saved again, or the conflict reported.
        const overlaps = this.merge(err.current);
        if (overlaps === 0) return;
        this.setState("conflict");
        this.o.onConflict(err.current, overlaps ?? undefined);
      } else if (err instanceof RefusedError) {
        this.setState("error");
      } else {
        // No answer: the server may have saved it anyway (seen at the next try).
        if (!this.unanswered.includes(content)) this.unanswered.push(content);
        if (this.unanswered.length > MAX_UNANSWERED) this.unanswered.shift();
        this.setState("offline");
        this.schedule(this.o.retryDelay ?? 10_000);
      }
    }
  }

  /** Keeps the edits on the device, and the text they started from once per version (merge.ts). */
  private keepDraft(content: string): void {
    this.o.drafts.set(this.o.path, { content, base: this.base, updated: Date.now() });
    if (this.saved !== null && this.base !== null && this.baseKept !== this.base) {
      this.o.drafts.setBase(this.o.path, { version: this.base, content: this.saved });
      this.baseKept = this.base;
    }
  }

  /** The text the edits started from: the version saved, or the one kept beside a restored draft. */
  private baseText(): string | null {
    if (this.saved !== null) return this.saved;
    const kept = this.o.drafts.getBase(this.o.path);
    return kept && kept.version === this.base ? kept.content : null;
  }

  /**
   * Merges the edits with `current`, the note as saved elsewhere: 0 when merged (shown with
   * onMerged, to be saved), the number of overlaps when both changed the same lines (kept for
   * resolveOverlaps), null when it cannot be tried.
   */
  private merge(current: Conflict): number | null {
    this.pendingMerge = null;
    // A note not created yet whose name was taken meanwhile: another note, not to be merged into.
    if (!this.o.onMerged || this.base === null || current.version === null || current.content === null) return null;
    const base = this.baseText();
    if (base === null) return null;
    const { text, overlaps } = mergeTexts(base, this.latest ?? base, current.content);
    if (overlaps) {
      this.pendingMerge = { base, theirs: current.content, version: current.version };
      return overlaps;
    }
    this.useMerged(text, current.version, current.content);
    return 0;
  }

  /** Edits from now on over `version` (its text `theirs`), showing `text`, saved when it differs. */
  private useMerged(text: string, version: string, theirs: string): void {
    this.pendingMerge = null;
    this.unanswered = [];
    this.base = version;
    this.saved = theirs;
    this.latest = text;
    if (this.isSaved) {
      this.dropDraft();
      this.setState("saved");
    } else {
      this.keepDraft(text);
      this.setState("pending");
    }
    // Shown first (the editor reports the text back through change()), then saved at once.
    this.o.onMerged!(text);
    if (!this.isSaved) this.schedule(0);
  }

  /** The draft and the text it started from, removed: everything is saved, or dropped. */
  private dropDraft(): void {
    this.o.drafts.remove(this.o.path);
    this.baseKept = null;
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

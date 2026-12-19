/**
 * Unsaved edits kept on the device (Requirements: 7), so they survive the browser or the app
 * being closed or killed before a save reached the server. Stored in localStorage, which the
 * session wipe clears (wipe.ts).
 */
export interface Draft {
  content: string;
  /** The version the edits started from; null for a note that did not exist yet. */
  base: string | null;
  /** When the draft was last written, in ms. */
  updated: number;
}

const PREFIX = "markling:draft:";

/** The text a draft's edits started from, by its version: to merge them with changes made elsewhere. */
export interface DraftBase {
  version: string;
  content: string;
}

export interface DraftStore {
  get(path: string): Draft | null;
  set(path: string, draft: Draft): void;
  /** Removes the draft and its base. */
  remove(path: string): void;
  /** The text the edits started from (merge.ts), kept once per version beside the draft. */
  getBase(path: string): DraftBase | null;
  setBase(path: string, base: DraftBase): void;
  /** The paths with a draft. */
  paths(): string[];
}

/**
 * A store of drafts kept under `prefix` in localStorage (`markling:draft:`), each with its base
 * under a prefix of its own (`markling:draft-base:`), written when the version changes, not at
 * every key.
 */
function draftStore(prefix: string): DraftStore {
  const baseKey = (path: string) => `${prefix.replace(/:$/, "-base:")}${path}`;
  return {
    get(path) {
      try {
        const raw = localStorage.getItem(prefix + path);
        if (!raw) return null;
        const d = JSON.parse(raw) as Draft;
        return typeof d.content === "string" ? d : null;
      } catch {
        return null;
      }
    },
    set(path, draft) {
      try {
        localStorage.setItem(prefix + path, JSON.stringify(draft));
      } catch {
        // Storage full or unavailable: the edits are still saved to the server.
      }
    },
    remove(path) {
      try {
        localStorage.removeItem(prefix + path);
        localStorage.removeItem(baseKey(path));
      } catch {
        // Nothing to remove.
      }
    },
    getBase(path) {
      try {
        const raw = localStorage.getItem(baseKey(path));
        const b = raw ? (JSON.parse(raw) as DraftBase) : null;
        return b && typeof b.version === "string" && typeof b.content === "string" ? b : null;
      } catch {
        return null;
      }
    },
    setBase(path, base) {
      try {
        localStorage.setItem(baseKey(path), JSON.stringify(base));
      } catch {
        // Storage full: the edits can still be saved, only not merged.
      }
    },
    paths() {
      try {
        const out: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.startsWith(prefix)) out.push(key.slice(prefix.length));
        }
        return out;
      } catch {
        return [];
      }
    },
  };
}

/** Notes' drafts, by the note's path. */
export const drafts: DraftStore = draftStore(PREFIX);

/** Templates' drafts (template-view.ts), by the template's name: apart from notes', whatever their names. */
export const templateDrafts: DraftStore = draftStore("markling:template-draft:");

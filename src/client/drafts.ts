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

export interface DraftStore {
  get(path: string): Draft | null;
  set(path: string, draft: Draft): void;
  remove(path: string): void;
}

export const drafts: DraftStore = {
  get(path) {
    try {
      const raw = localStorage.getItem(PREFIX + path);
      if (!raw) return null;
      const d = JSON.parse(raw) as Draft;
      return typeof d.content === "string" ? d : null;
    } catch {
      return null;
    }
  },
  set(path, draft) {
    try {
      localStorage.setItem(PREFIX + path, JSON.stringify(draft));
    } catch {
      // Storage full or unavailable: the edits are still saved to the server.
    }
  },
  remove(path) {
    try {
      localStorage.removeItem(PREFIX + path);
    } catch {
      // Nothing to remove.
    }
  },
};

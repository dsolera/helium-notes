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

/** A store of drafts kept under `prefix` in localStorage. */
function draftStore(prefix: string): DraftStore {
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
      } catch {
        // Nothing to remove.
      }
    },
  };
}

/** Notes' drafts, by the note's path. */
export const drafts: DraftStore = draftStore(PREFIX);

/** Templates' drafts (template-view.ts), by the template's name: apart from notes', whatever their names. */
export const templateDrafts: DraftStore = draftStore("markling:template-draft:");

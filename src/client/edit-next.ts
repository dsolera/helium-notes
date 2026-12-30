/**
 * A note to open in the editor rather than in view mode, the next time it is shown: one just
 * created (new-note.ts, share.ts), which can be discarded like a note that does not exist yet
 * (`fresh`), its cursor where its template says (`cursor`), today's journal entry (Today), which cannot, or a note renamed while it was being
 * edited (note-view.ts), with the cursor where it was (`cursor`), or renamed elsewhere while it was
 * being edited, its unsaved edits following it (`restore`: the draft kept for it, without asking). A module of its own, so the journal
 * can ask for it without importing the note view (which imports the journal).
 */
/** A place in the text (the editor's type, repeated so the editor is not loaded with this). */
type Cursor = { line: number; column: number };

let next: { path: string; fresh: boolean; cursor?: Cursor; restore?: boolean } | null = null;

/** Opens the note at `path`, when it is next shown, in the editor. */
export function editWhenOpened(path: string, options: { fresh?: boolean; cursor?: Cursor; restore?: boolean } = {}): void {
  next = { path, fresh: options.fresh ?? true, cursor: options.cursor, ...(options.restore ? { restore: true } : {}) };
}

/** Whether the note at `path` will open in the editor, without using up the request. */
export function editRequested(path: string): boolean {
  return next?.path === path;
}

/** Whether the note at `path`, being shown, opens in the editor (asked once: the request is used up). */
export function takeEditRequest(path: string): { fresh: boolean; cursor?: Cursor; restore?: boolean } | null {
  if (next?.path !== path) return null;
  const taken = next;
  next = null;
  return taken;
}

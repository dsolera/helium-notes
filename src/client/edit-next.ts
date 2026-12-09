/**
 * A note to open in the editor rather than in view mode, the next time it is shown: one just
 * created (new-note.ts, share.ts), which can be discarded like a note that does not exist yet
 * (`fresh`), or today's journal entry (Today), which cannot. A module of its own, so the journal
 * can ask for it without importing the note view (which imports the journal).
 */
let next: { path: string; fresh: boolean } | null = null;

/** Opens the note at `path`, when it is next shown, in the editor. */
export function editWhenOpened(path: string, options: { fresh?: boolean } = {}): void {
  next = { path, fresh: options.fresh ?? true };
}

/** Whether the note at `path` will open in the editor, without using up the request. */
export function editRequested(path: string): boolean {
  return next?.path === path;
}

/** Whether the note at `path`, being shown, opens in the editor (asked once: the request is used up). */
export function takeEditRequest(path: string): { fresh: boolean } | null {
  if (next?.path !== path) return null;
  const taken = next;
  next = null;
  return taken;
}

/**
 * The editor's own step in the browser's history (Requirements: 5), so Back leaves the editor for
 * view mode instead of the note for the page before. Opening the editor adds an entry with the
 * note's address, marked `editing`; closing it any other way (Done, Discard, a rename) goes back
 * over that entry, so no step that does nothing is left behind.
 *
 * Browsers skip, on Back, entries a page added with no tap or key on the entry before. An editor
 * opened by itself (New note, Today) therefore adds its entry at the first tap or key in it; until
 * then Back returns to the page before, as nothing was done.
 *
 * "Find a setting" (settings-find.ts) uses it too: its field open is such a step.
 */

/** How long to wait for the browser to go back over the entry, should it never say so. */
const POP_MS = 500;

interface EntryState {
  inApp?: boolean;
  editing?: boolean;
}

/** Whether the history entry shown now is an editor's. */
export function onEditEntry(): boolean {
  return (history.state as EntryState | null)?.editing === true;
}

/** What a step in the history was: Back out of the editor, Forward into it, this module's own, or none of these. */
export type Pop = "left" | "forward" | "own" | null;

export class EditEntry {
  /** The page's address: another one is another page's step. */
  private readonly address = location.pathname + location.search;
  /** A tap or key since the page was opened. */
  private touched = false;
  /** The editor is open, its entry waiting for a tap or key. */
  private wanted = false;
  private pushed = false;
  private popped: (() => void) | null = null;

  constructor() {
    for (const type of ["pointerup", "keydown"]) document.addEventListener(type, this.onTouch, true);
  }

  private onTouch = (event: Event): void => {
    // Escape does not count as using the page, for browsers.
    if ((event as KeyboardEvent).key === "Escape") return;
    this.touched = true;
    if (this.wanted) this.push();
  };

  private push(): void {
    this.wanted = false;
    this.pushed = true;
    // The note is scrolled to where editing was: the browser must not scroll it as it was before.
    history.scrollRestoration = "manual";
    history.pushState({ inApp: true, editing: true } satisfies EntryState, "", location.href);
  }

  /** The editor opened (or stays open, when Back could not close it). */
  open(): void {
    if (this.pushed) return;
    this.wanted = true;
    if (this.touched) this.push();
  }

  /** The editor closed: resolves once the entry before, the note's, is the current one. */
  close(): Promise<void> {
    this.wanted = false;
    if (!this.pushed) return Promise.resolve();
    this.pushed = false;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.popped?.(), POP_MS);
      this.popped = () => {
        clearTimeout(timer);
        this.popped = null;
        history.scrollRestoration = "auto";
        resolve();
      };
      history.back();
    });
  }

  /** Called at each `popstate`: what it was. After "forward", the editor is to be opened, or `close` called. */
  pop(): Pop {
    if (this.popped) {
      this.popped();
      return "own";
    }
    if (location.pathname + location.search !== this.address) return null;
    if (this.pushed && !onEditEntry()) {
      this.pushed = this.touched = false;
      history.scrollRestoration = "auto";
      return "left";
    }
    if (!this.pushed && onEditEntry()) {
      this.pushed = true;
      history.scrollRestoration = "manual";
      return "forward";
    }
    return null;
  }

  /** The page is replaced. */
  dispose(): void {
    this.wanted = false;
    for (const type of ["pointerup", "keydown"]) document.removeEventListener(type, this.onTouch, true);
    history.scrollRestoration = "auto";
  }
}

/**
 * Keyboard shortcuts outside the editor (the editor's own are in editor.ts), for hardware
 * keyboards. Single keys, as on GitHub or Gmail, only while not typing in a field, not editing a
 * note and with no dialog open; never with Ctrl, ⌘ or Alt held (browser and system shortcuts, and
 * Option+letter typing accents on a Mac). Search also answers Mod+K, even from a field.
 * Listed in the Help dialog (help.ts). See docs/decisions.md.
 */

export type Shortcut = "search" | "help" | "new" | "edit" | "today" | "home" | "journal";

/** After `g`, how long the second key of a sequence is waited for. */
export const SEQUENCE_MS = 1500;

/** Single keys. */
const KEYS: Record<string, Shortcut> = { "/": "search", "?": "help", n: "new", e: "edit", t: "today" };
/** Second keys after `g`: "go to". */
const GO: Record<string, Shortcut> = { h: "home", j: "journal", s: "search" };

/**
 * What a key press means: a shortcut, "g" to wait for the second key of a sequence, or null.
 * `afterG`: `g` was the key before, within SEQUENCE_MS.
 */
export function resolveKey(key: string, afterG: boolean): Shortcut | "g" | null {
  if (afterG) return GO[key] ?? null;
  if (key === "g") return "g";
  return KEYS[key] ?? null;
}

export interface ShortcutContext {
  /** Signed in, with an app page shown (not setup or login). */
  active: () => boolean;
  run: (shortcut: Shortcut) => void;
}

/** Listens for the shortcuts on the whole page. */
export function installShortcuts({ active, run }: ShortcutContext): void {
  let gAt = 0;
  document.addEventListener("keydown", (event) => {
    if (!active() || event.defaultPrevented || event.altKey || event.isComposing) return;
    const target = event.target as HTMLElement | null;
    const typing = Boolean(target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])"));
    const editing = Boolean(document.querySelector(".is-editing"));
    const dialog = Boolean(document.querySelector("dialog[open]"));

    // Mod+K: search, from anywhere but the editor (where it opens the Web link dialog) and dialogs.
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "k") {
      if (editing || dialog) return;
      event.preventDefault();
      run("search");
      return;
    }
    if (event.ctrlKey || event.metaKey || typing || editing || dialog) return;

    const afterG = Date.now() - gAt < SEQUENCE_MS;
    gAt = 0;
    const result = resolveKey(event.key, afterG);
    if (result === null) return;
    event.preventDefault();
    if (result === "g") gAt = Date.now();
    else run(result);
  });
}

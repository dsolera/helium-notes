type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string };

/**
 * Creates an element. Text is always set as text, never parsed as HTML, so values coming from
 * the server (note names, user agents) cannot inject markup.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = String(value);
    else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

/**
 * Enables `buttons` only while one of `fields` holds something else than when this was called,
 * each compared after its `normalize` (trimmed by default): Rename and Cancel in the Rename
 * dialogs, which have nothing to do while the name and folder are as they were. Follows typing
 * and a folder picked from the suggestions (`change`). Returns the check, to call again after
 * re-enabling a button by hand (a rename that failed).
 */
export function enableWhenChanged(fields: { input: HTMLInputElement; normalize?: (value: string) => string }[], buttons: HTMLButtonElement[]): () => void {
  const read = () => fields.map(({ input, normalize = (v) => v.trim() }) => normalize(input.value));
  const original = read();
  const check = () => {
    const changed = read().some((v, i) => v !== original[i]);
    for (const b of buttons) b.disabled = !changed;
  };
  for (const { input } of fields) {
    input.addEventListener("input", check);
    input.addEventListener("change", check);
  }
  check();
  return check;
}

/** A labelled form field. */
export function field(label: string, input: HTMLInputElement): HTMLLabelElement {
  return h("label", { class: "field" }, h("span", {}, label), input);
}

/**
 * Closes the open dialog when the backdrop around it is tapped, as Escape does: a `cancel` event
 * first, which a dialog may refuse, then `close`. Installed once, for every dialog. A tap counts
 * only when it starts and ends outside the dialog's box, so selecting text in a field and letting
 * go outside does not close it. (`closedby="any"` does this natively, but not in every browser yet.)
 */
export function closeDialogsOnTapOutside(): void {
  const outside = (dialog: HTMLDialogElement, event: MouseEvent) => {
    const r = dialog.getBoundingClientRect();
    return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
  };
  let startedOutside: HTMLDialogElement | null = null;
  document.addEventListener("pointerdown", (event) => {
    const dialog = event.target;
    startedOutside = dialog instanceof HTMLDialogElement && dialog.open && outside(dialog, event) ? dialog : null;
  });
  document.addEventListener("click", (event) => {
    const dialog = event.target;
    const started = startedOutside;
    startedOutside = null;
    if (!(dialog instanceof HTMLDialogElement) || dialog !== started || !dialog.open || !outside(dialog, event)) return;
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  });
}

/** iPhone and iPad (iPadOS reports itself as a Mac, but with a touch screen). */
export function isIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

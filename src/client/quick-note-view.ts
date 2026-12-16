/**
 * Writing quick notes offline (Requirements: 34): the box on the "Cannot connect" screen and in a
 * dialog, and the notice once they are saved. The store and the sending are in quick-notes.ts.
 */
import { dialogHead } from "./dialog-head";
import { errorMessage } from "./api";
import { h } from "./dom";
import { noteFolder, noteUrl } from "../shared/links";
import { folderSearchUrl } from "./note-view";
import { showToast } from "./toast";
import { keptNotesSection } from "./offline-note-view";
import { defaultNoteName } from "./new-note";
import { keepQuickDraft, pendingQuickNotes, quickDraft, setQuickDraft, wasSignedIn } from "./quick-notes";
import type { View } from "./views";

const KEPT = "Kept on this device. It becomes a note once Markling reaches the server.";

/**
 * A box to write a quick note in. Every change is kept on the device at once (as a draft), so
 * nothing is lost if the app is closed; Keep adds it to the notes waiting to be sent and empties
 * the box for the next one. `dispose` keeps what is left in the box when it goes away.
 */
function quickNoteBox(): { element: HTMLElement; focus: () => void; dispose: () => void } {
  const draft = quickDraft();
  let written = draft?.written ?? null;
  const text = h("textarea", {
    class: "quick-note-text",
    "aria-label": "Quick note",
    placeholder: "Write a note…",
    rows: "8",
  });
  text.value = draft?.text ?? "";
  const status = h("p", { class: "notice", role: "status" });
  const waiting = h("div", { class: "quick-note-waiting" });

  text.addEventListener("input", () => {
    if (!text.value.trim()) written = null;
    else written ??= Date.now();
    setQuickDraft(written === null ? null : { text: text.value, written });
    status.textContent = "";
  });

  function keep(): void {
    if (!text.value.trim()) return void text.focus();
    keepQuickDraft();
    if (quickDraft()) {
      status.textContent = "This device has no room left to keep the note. Copy it somewhere safe.";
      return;
    }
    text.value = "";
    written = null;
    status.textContent = KEPT;
    showWaiting();
    text.focus();
  }

  function showWaiting(): void {
    const notes = pendingQuickNotes();
    waiting.replaceChildren(
      ...(notes.length
        ? [
            h("p", {}, notes.length === 1 ? "1 quick note waiting to be saved:" : `${notes.length} quick notes waiting to be saved:`),
            h(
              "ul",
              {},
              ...notes.map((n) =>
                h("li", {}, h("span", { class: "quick-note-name" }, defaultNoteName(new Date(n.written))), " ", h("span", { class: "muted" }, firstLine(n.text))),
              ),
            ),
          ]
        : []),
    );
  }
  showWaiting();

  const element = h(
    "form",
    { class: "form quick-note", onsubmit: (e: Event) => (e.preventDefault(), keep()) },
    text,
    h("div", { class: "dialog-actions" }, h("button", { type: "submit", class: "primary" }, "Keep")),
    status,
    waiting,
  );
  return { element, focus: () => text.focus(), dispose: () => keepQuickDraft() };
}

/** The first line of a note, shortened, to tell the waiting notes apart. */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/**
 * The screen shown when the server cannot be reached at start (or on a navigation) and the
 * address is not a note kept on this device. With a session on this device, it offers a quick
 * note and lists the notes kept for reading offline. Try again checks once more; `retry` answers
 * once the check is done, and the screen says so if it is still shown.
 */
export function offlineView(err: unknown, retry: () => Promise<void>, notice: string | null = null): View {
  const box = wasSignedIn() ? quickNoteBox() : null;
  const message = h("p", {}, errorMessage(err));
  const again = h("button", { type: "button" }, "Try again");
  again.addEventListener("click", async () => {
    again.disabled = true;
    await retry();
    again.disabled = false;
    if (again.isConnected) message.textContent = "Still cannot reach the server.";
  });
  return {
    title: "Cannot connect",
    content: h(
      "div",
      { class: "narrow offline" },
      notice && h("div", { class: "banner", role: "status" }, h("p", {}, notice)),
      h("section", { class: "card" }, message, h("div", { class: "dialog-actions" }, again)),
      box &&
        h(
          "section",
          { class: "card" },
          h("h2", {}, "Quick note"),
          h("p", { class: "muted" }, "Write it now: it is kept on this device and saved as a new note once the server is back."),
          box.element,
        ),
      // Notes kept for reading offline (offline-notes.ts), when there are any.
      box && keptNotesSection(),
    ),
    dispose: box?.dispose,
  };
}

/** The quick-note box in a dialog, for when the server is lost while the app is open (New note). */
export function showQuickNoteDialog(): void {
  if (document.querySelector(".quick-note-dialog")) return;
  const box = quickNoteBox();
  const dialog = h(
    "dialog",
    { class: "dialog quick-note-dialog", "aria-labelledby": "quick-note-title" },
    dialogHead("quick-note-title", "Quick note", () => dialog.close()),
    h("p", { class: "muted" }, "Markling can't reach the server. Write the note here: it is kept on this device and saved as a new note once the server is back."),
    box.element,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Close")),
  );
  dialog.addEventListener("close", () => {
    box.dispose();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  box.focus();
}

/**
 * The toast once quick notes written offline were saved: Open goes to the note; with several,
 * Show lists them when they are in one folder (the top of the notes folder, usually).
 */
export function quickNotesSentToast(paths: string[]): void {
  if (paths.length === 1) {
    showToast("The quick note written offline is saved.", { action: { label: "Open", href: noteUrl(paths[0]!) } });
    return;
  }
  const folders = new Set(paths.map(noteFolder));
  const [folder] = folders;
  showToast(
    `The ${paths.length} quick notes written offline are saved.`,
    folders.size === 1 ? { action: { label: "Show", href: `${folderSearchUrl(folder || "/")}&sort=modified` } } : {},
  );
}

/**
 * Writing quick notes offline (Requirements: 34): the box on the "Cannot connect" screen and in a
 * dialog, and the notice once they are saved. The store and the sending are in quick-notes.ts.
 */
import { t } from "../shared/i18n";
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

const kept = () => t("quick.kept");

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
    "aria-label": t("quick.title"),
    placeholder: t("quick.placeholder"),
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
      status.textContent = t("quick.noRoom");
      return;
    }
    text.value = "";
    written = null;
    status.textContent = kept();
    showWaiting();
    text.focus();
  }

  function showWaiting(): void {
    const notes = pendingQuickNotes();
    waiting.replaceChildren(
      ...(notes.length
        ? [
            h("p", {}, t("quick.waiting", { count: notes.length })),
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
    h("div", { class: "dialog-actions" }, h("button", { type: "submit", class: "primary" }, t("quick.keep"))),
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
  const again = h("button", { type: "button" }, t("quick.tryAgain"));
  again.addEventListener("click", async () => {
    again.disabled = true;
    await retry();
    again.disabled = false;
    if (again.isConnected) message.textContent = t("quick.stillOffline");
  });
  return {
    title: t("quick.cannotConnect"),
    content: h(
      "div",
      { class: "narrow offline" },
      notice && h("div", { class: "banner", role: "status" }, h("p", {}, notice)),
      h("section", { class: "card" }, message, h("div", { class: "dialog-actions" }, again)),
      box &&
        h(
          "section",
          { class: "card" },
          h("h2", {}, t("quick.title")),
          h("p", { class: "muted" }, t("quick.writeNow")),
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
    dialogHead("quick-note-title", t("quick.title"), () => dialog.close()),
    h("p", { class: "muted" }, t("quick.offlineDialog")),
    box.element,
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
    showToast(t("quick.savedOne"), { action: { label: t("attachments.open"), href: noteUrl(paths[0]!) } });
    return;
  }
  const folders = new Set(paths.map(noteFolder));
  const [folder] = folders;
  showToast(
    t("quick.savedMany", { count: paths.length }),
    folders.size === 1 ? { action: { label: t("widget.show"), href: `${folderSearchUrl(folder || "/")}&sort=modified` } } : {},
  );
}

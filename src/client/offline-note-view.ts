/**
 * Notes offline (Requirements: 34): a note kept on this device (offline-notes.ts), shown by the
 * note view when the server cannot be reached (note-view.ts, which also edits it), its list blocks
 * changed in place, their changes waiting on the device until they can be sent (list-outbox.ts,
 * Requirements: 49), and the list of the notes kept.
 */
import { t } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { addCopyButtons } from "./code-copy";
import { zoomableImages } from "./zoom";
import { drawDiagramsWhenOn } from "./diagram-switch";
import { renderMathWhenOn } from "./math-switch";
import { drawIcons } from "./icon-draw";
import { changedWhen } from "./changed-when";
import { h } from "./dom";
import { noteFolder, noteName } from "../shared/links";
import { createRenderer } from "./markdown";
import { keptIndex, keptNote, keptNotes, type KeptNote } from "./offline-notes";
import { drafts } from "./drafts";
import { HOME_PATH } from "../shared/home";
import { drawListWidget, fillWidgets, type WidgetOptions } from "./widget-view";
import { redrawListBlock } from "./list-view";
import { loadListOutbox, queueListOp, withQueuedListOps } from "./list-outbox";
import { applyListOp } from "../shared/list-block";
import { createParser, type Parser } from "../shared/markdown-parse";
import { loadKeptWidgets } from "./widget-cache";
import { noteItem } from "./search-view";
import { headingAt } from "./toc";

let render: ReturnType<typeof createRenderer> | null = null;

/**
 * What a note's address can show offline (Requirements: 34): the copy kept on this device
 * (`kept`), a note created offline and not sent yet (`draft`), a new note, for a name that no
 * note had when the notes were last listed here (`new`: as online, a link to a missing note
 * creates it), or nothing (null: the "Cannot connect" screen). Never a new Home.
 */
export async function offlineNoteState(path: string): Promise<"kept" | "draft" | "new" | null> {
  if (await keptNote(path)) return "kept";
  const draft = drafts.get(path);
  if (draft && draft.base === null) return "draft";
  if (path === HOME_PATH) return null;
  const index = await keptIndex();
  const lower = path.toLowerCase();
  return index.kept > 0 && !index.notes.some((n) => n.toLowerCase() === lower) ? "new" : null;
}
let listParser: Parser | null = null;

/**
 * The kept copy of the note at `path`, under a strip saying it is offline; null when this device
 * has none. `retry` checks the server again (and shows the note itself if it answers). Tasks stay
 * read only; Edit (the note view's) edits the whole note.
 */
export async function keptNoteBody(path: string, retry: () => void): Promise<HTMLElement | null> {
  const [note, index] = await Promise.all([keptNote(path), keptIndex(), loadKeptWidgets(path), loadListOutbox()]);
  if (!note) return null;
  render ??= createRenderer();
  listParser ??= createParser();
  const md = listParser;
  // With the list changes made here and not sent yet.
  let content = withQueuedListOps(md, path, note.content);
  const article = h("article", { class: "markdown" });
  // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
  article.innerHTML = render(content, { path, notes: index.notes, files: index.files });
  // Read only: ticking a task needs the server.
  for (const box of article.querySelectorAll<HTMLInputElement>(".task-checkbox")) box.disabled = true;
  // Widgets are answered by the server's index: their last results, read only, if any (widget-view.ts).
  // List blocks change here, as online: each change kept on the device, to be sent later.
  const options: WidgetOptions = {
    path,
    onNoteChanged: () => {},
    offline: true,
    onListOp: (el, block, op) => {
      const before = content;
      const fence = el.dataset.info ?? "";
      const result = applyListOp(md, before, block, op, fence);
      if (!result.ok || result.content === before) return result.ok ? result : null;
      content = result.content;
      // Queued first (at once, in memory), so the list drawn counts it among the changes waiting.
      void queueListOp(path, block, fence, op);
      redrawListBlock(el, md, block, before, content, () => drawListWidget(el, options));
      return result;
    },
  };
  fillWidgets(article, options);
  addCopyButtons(article);
  zoomableImages(article);
  renderMathWhenOn(article);
  drawIcons(article);
  if (article.querySelector("pre > code[class*='language-']")) {
    import("./code-highlight").then(
      (m) => m.highlightCodeBlocks(article),
      () => {}, // Not kept by the service worker: code stays plain.
    );
    drawDiagramsWhenOn(article);
  }
  const body = h(
    "div",
    { class: "note offline-note" },
    // One short line, so the note starts high on a phone: no Edit button says the rest.
    h(
      "div",
      { class: "offline-strip", role: "status", title: t("offline.stripTitle") },
      h("p", {}, t("offline.strip", { when: changedWhen(note.kept) })),
      h("button", { type: "button", onclick: retry }, t("offline.retry")),
      h("button", { type: "button", onclick: () => void showKeptNotesDialog(path) }, t("offline.others")),
    ),
    h("div", { class: "note-body" }, article),
  );
  // A link to a section (`#raised-beds`): opened there, as online.
  if (location.hash.length > 1 && !/^#L\d+$/.test(location.hash)) {
    requestAnimationFrame(() => headingAt(article, safeDecode(location.hash.slice(1)))?.scrollIntoView());
  }
  return body;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The notes kept on this device, the most recently opened first, each a link to it. */
export function keptNotesList(notes: readonly KeptNote[], except?: string): HTMLElement {
  return h(
    "ul",
    { class: "item-list" },
    ...notes
      .filter((n) => n.path !== except)
      .map((n) => noteItem({ path: n.path, name: noteName(n.path), folder: noteFolder(n.path) }, [document.createTextNode(t("offline.kept", { when: changedWhen(n.kept) }))])),
  );
}

/**
 * The section of the "Cannot connect" screen listing the notes this device can show offline;
 * filled once read, and left out when there are none.
 */
export function keptNotesSection(): HTMLElement {
  const section = h("section", { class: "card kept-notes", hidden: true });
  void keptNotes().then((notes) => {
    if (!notes.length) return;
    section.replaceChildren(
      h("h2", {}, t("offline.notes")),
      h("p", { class: "muted" }, t("offline.notesHint")),
      keptNotesList(notes),
    );
    section.hidden = false;
  });
  return section;
}

/** The other notes kept on this device, in a dialog, from an offline note. */
async function showKeptNotesDialog(current: string): Promise<void> {
  if (document.querySelector(".kept-notes-dialog")) return;
  const notes = await keptNotes();
  const others = notes.filter((n) => n.path !== current);
  const dialog = h(
    "dialog",
    { class: "dialog kept-notes-dialog", "aria-labelledby": "kept-notes-title" },
    dialogHead("kept-notes-title", t("offline.notes"), () => dialog.close()),
    others.length ? keptNotesList(others) : h("p", { class: "muted" }, t("offline.noOthers")),
  );
  // A note opened from the list replaces this screen.
  dialog.addEventListener("click", (e) => {
    if ((e.target as Element | null)?.closest?.("a[data-nav]")) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

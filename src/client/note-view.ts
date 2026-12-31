import { showProgress } from "./progress";
import { t, tNodes } from "../shared/i18n";
import { formatDate, formatTime } from "../shared/format";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage, NetworkError } from "./api";
import { own } from "./embed-scope";
import { decorateNote } from "./note-decorate";
import { drawChecklistAgain, fillEmbeds, type EmbedOptions } from "./note-embeds";
import { messageBanner } from "./banner";
import { enableWhenChanged, field, h } from "./dom";
import { foldChevron } from "./fold";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { drafts, type Draft } from "./drafts";
import type { Editor, Insertion } from "./editor";
import { ATTACH_ICON, BIN_ICON, chevron, CHEVRON_ICON, DONE_ICON, EDIT_ICON, HISTORY_ICON, icon } from "./header";
import { readCookie, writeCookie } from "./device-cookie";
import { linkSearch } from "../shared/query";
import { historyUrl } from "./history-view";
import { restoreError, restoreFromBin, restoredText, restoreOrphan } from "./bin-restore";
import { homeContent, HOME_PATH } from "../shared/home";
import { entryDate, neighbourEntries } from "../shared/journal";
import { journalInfo, knownJournal } from "./journal";
import { editRequested, editWhenOpened, takeEditRequest } from "./edit-next";
import { takenMessage } from "./new-note";
import { inTurn, isNoteFile, showNoteFromFileDialog } from "./note-drop";
import { isZipFile, showZipDialog } from "./import-view";
import { withName } from "./attachment-names";
import { attachmentMarkdown, attachmentUrl, isImageName, noteFolder, noteName, noteUrl, foldersAllowed, NAME_CHARACTERS, noteNameAllowed } from "../shared/links";
import { createRenderer } from "./markdown";
import { forgetNote, keepIndex, keepNote, keptIndex, keptIndexNow, keptNote, keptNoteNow, moveNote, type KeptIndex, type KeptNote } from "./offline-notes";
import { keptNoteBody, offlineNoteState } from "./offline-note-view";
import { offlineNoteText } from "./new-note";
import type { FilledTemplate } from "../shared/template-fill";
import { noteItem } from "./search-view";
import { attachmentsOption, loadAttachments } from "./note-attachments";
import { ConflictError, NoteSaver, RefusedError, type Conflict, type SaveFn, type SaveState } from "./saver";
import { setTask } from "../shared/tasks";
import { localMinute } from "../shared/values";
import { articleSource, createToc, editorSource, headingAt, scrollToHeading, type Toc } from "./toc";
import { drawListWidget, fillWidgets, widgetTicked } from "./widget-view";
import { redrawChecklist } from "./list-view";
import { POLL_MS, watchChanges } from "./change-watch";
import { refreshDue } from "./due";
import { addedLine, fadeIn, fadeInItem } from "./row-fade";
import { clearSavedTick, showSavedTick } from "./saved-tick";
import { createNumbered, editingNotes, onDraftsSent, sendDrafts } from "./draft-sync";
import { EditEntry } from "./edit-entry";
import { lockNote, notesEdited } from "./edit-lock";
import { listOpsWaiting, loadListOutbox, onListQueue, onListSync, onListWaiting, queuedListOps, queueListOp, whenListOpsSent, withQueuedListOps, type ListSync } from "./list-outbox";
import { applyListOp, type ListOp, type ListOpResult } from "../shared/checklist";
import { createParser, type Parser } from "../shared/markdown-parse";
import { keptWidgetsLoaded, loadKeptWidgets } from "./widget-cache";
import { locate, type Locating } from "./geolocation";
import { formatLocation } from "../shared/location";
import { formattingToolbar, type Toolbar } from "./toolbar";
import { showToast, type Toast } from "./toast";
import type { NoteEntry, View, ViewContext } from "./views";

let render: ReturnType<typeof createRenderer> | null = null;
let listParser: Parser | null = null;

/** How often an open note, while on screen, is compared with its file, besides the change watch (change-watch.ts; Requirements: 6). */
const CHECK_MS = 60_000;

/**
 * How long the page must go untouched (no tap, click, key, wheel or scroll) before a note
 * changed elsewhere is shown by itself, when nothing here is unsaved (Requirements: 6).
 */
const IDLE_MS = 3000;
/** The same while editing: longer, as a pause to think is not leaving the text. */
const IDLE_EDITING_MS = 30_000;
/** In view mode, a change put off for this long is said in a banner. */
const SAY_MS = 10_000;

/** A location found less precisely than this (metres) is written, with a toast saying so. */
const POOR_ACCURACY_M = 100;


/* The footer under a note: its fields' icons, before their labels (or alone, folded). */
/** A clock: when the note last changed. */
const CLOCK_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

/** A folder: the folder the note is in. */
const FOLDER_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
/** Lines of text: the note's length, in words. */
const LENGTH_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/></svg>';
/** A page with a folded corner: a note the note links to. */
const NOTE_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3h7.5l4.5 4.5V21h-12z"/><path d="M14 3v4.5h4.5"/></svg>';

/** The search for the notes, files and tasks in `folder` and the folders under it (`folder:`). */
export function folderSearchUrl(folder: string): string {
  return `/search?q=${encodeURIComponent(`folder:${/\s/.test(folder) ? `"${folder}"` : folder}`)}`;
}

/**
 * The folder a note is in, in the footer under it: every level, separated by slashes, each a
 * link to the search for what is in it. A long path wraps between levels (and within a very
 * long folder name) rather than overflowing.
 */
function folderPath(folder: string): HTMLElement {
  const parts = folder.split("/");
  return h(
    "span",
    { class: "note-folder-path", title: folder },
    ...parts.flatMap((part, i) => [
      ...(i > 0 ? [h("span", { class: "note-folder-sep", "aria-hidden": "true" }, "/")] : []),
      h("a", { href: folderSearchUrl(parts.slice(0, i + 1).join("/")), "data-nav": true, "aria-label": t("note.searchIn", { folder: parts.slice(0, i + 1).join("/") }) }, part),
    ]),
  );
}

/**
 * How many words a text has, as the device's language splits it into words (so text without
 * spaces, such as Japanese, counts too); punctuation, list markers and the like are not words.
 */
export function countWords(text: string): number {
  let words = 0;
  for (const part of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) if (part.isWordLike) words++;
  return words;
}

/**
 * The words of a rendered note, for its size in the footer: its text without query widgets'
 * results, embedded notes (other notes' words), videos or formulas' source.
 */
function noteWords(article: HTMLElement): number {
  const copy = article.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".widget:not(.list-widget), .note-embed, .video-embed, .math-inline, .math-display").forEach((m) => m.remove());
  return countWords(copy.textContent ?? "");
}

const PREVIOUS_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 6-6 6 6 6"/></svg>';
const NEXT_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 6 6 6-6 6"/></svg>';

/**
 * In a journal entry: links to the previous and next entries that exist, skipping the days
 * without one (Requirements: 26). An empty place on a side with none, so both stay where they are.
 */
function journalNav(paths: string[], folder: string, date: string): HTMLElement {
  const { previous, next } = neighbourEntries(paths, folder, date);
  const link = (day: string | null, side: "previous" | "next") =>
    day
      ? h(
          "a",
          {
            href: noteUrl(`${folder}/${day}`),
            "data-nav": true,
            class: `journal-${side}`,
            rel: side === "previous" ? "prev" : "next",
            "aria-label": side === "previous" ? t("journal.previousEntry", { day }) : t("journal.nextEntry", { day }),
          },
          ...(side === "previous" ? [icon(PREVIOUS_ICON), h("span", {}, day)] : [h("span", {}, day), icon(NEXT_ICON)]),
        )
      : h("span", { class: `journal-${side}` });
  return h("nav", { class: "journal-nav", "aria-label": t("menu.journal") }, link(previous, "previous"), link(next, "next"));
}

/**
 * A note's last change: the short weekday, then the date and the time with seconds, in the form
 * chosen (`appearance.dates`, shared/format.ts): "Tue 2026-12-01 18:31:50" by default.
 */
export function lastChangedText(when: Date): string {
  return `${formatDate(when, { weekday: true })} ${formatTime(when, true)}`;
}

interface Note {
  content: string;
  version: string;
  /** When the file last changed, in ms, as the server says (shown under the note). */
  modified?: number;
}

interface Backlink {
  path: string;
  name: string;
  folder: string;
  line: number;
  context: string;
}

/** The existing notes and files a note links to, by path, in the order of their first link (`/api/backlinks`). */
interface LinkTargets {
  notes: string[];
  files: string[];
}

/** The cookie keeping the footer under notes folded on this device (device-cookie.ts). */
const FOOTER_COOKIE = "helium-footer";

/** How many notes and files the footer shows as chips under "Links to"; the search has them all. */
const LINK_CHIPS = 8;

/** The save state, in full: the Done button's tooltip and accessible name, and the banner. */
const STATUS: Record<SaveState, () => string> = {
  saved: () => t("save.saved"),
  pending: () => t("save.saving"),
  saving: () => t("save.saving"),
  offline: () => t("save.offline"),
  error: () => t("save.error"),
  conflict: () => t("save.conflict"),
};

/**
 * How long Done waits for pending changes to be saved before offering to leave without them.
 * If they are saved later, the dialog closes and Done completes.
 */
const DONE_WAIT_MS = 5000;

/** The save state, in short, next to the Done check mark. Saving shows as a dot on the icon. */
const STATUS_LABEL: Partial<Record<SaveState, () => string>> = {
  offline: () => t("save.offlineShort"),
  error: () => t("save.notSaved"),
  conflict: () => t("save.notSaved"),
};

/** How long a note's body stays empty before saying "Loading…": the kept copy usually comes first. */
const LOADING_DELAY_MS = 400;

/** Whether two lists hold the same items in the same order. */
function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * A note: view mode (rendered Markdown, tasks can be checked) and edit mode (CodeMirror, saved
 * automatically). Opening a note that does not exist yet starts editing it; the file is created
 * by the first save, so nothing is created when nothing is typed (Requirements: 13). A journal
 * entry is the exception: it is saved with its template at once, typed in or not (Requirements: 25).
 *
 * Home (`Home.md`, shown at `/`: shared/home.ts) is edited like any other note, but has no
 * rename or delete: its name opens a dialog with its history only. A journal entry has no rename
 * either, while the journal is on: its history and Delete. When it is missing, it is offered with its first content, in one tap.
 */
export function noteView(path: string, ctx: ViewContext): View {
  const enc = encodeURIComponent(path);
  const folder = noteFolder(path);
  const name = noteName(path);
  const isHome = path === HOME_PATH;

  const banner = h("div", { class: "banners" });
  /** Files being attached, and the ones that failed: apart from the note's own messages. */
  const uploadsBanner = h("div", { class: "banners" });
  // Read out by screen readers when the save state changes; the Done button shows it.
  const status = h("span", { class: "visually-hidden", role: "status" });
  // Empty at first: the copy kept on this device usually fills it at once (drawKept); "Loading…"
  // only when nothing is there after a moment, so it never flashes.
  const body = h("div", { class: "note-body" });
  setTimeout(() => {
    if (!body.firstChild && !closed) body.append(h("p", { class: "muted" }, t("common.loading")));
  }, LOADING_DELAY_MS);
  /** The previous and next journal entries, when this note is one (once loaded). */
  const journal = h("div", { class: "journal-slot" });
  const content = h("div", { class: "note" }, journal, banner, uploadsBanner, body);

  const action = h("button", { type: "button", class: "icon-button", hidden: true });

  let note: Note | null = null;
  /** What a note that does not exist yet starts as (the blank template, once loaded). */
  let blank = `# ${name}\n\n`;
  /** Where the cursor goes in it, when its template says. */
  let blankCursor: FilledTemplate["cursor"] = null;
  /** Whether this note is a journal entry (named by a date in the journal folder), once loaded. */
  let isEntry = false;
  let notes: string[] = [];
  /** The shared folders, suggested in the rename dialog even while empty (Requirements: 55). */
  let sharedFolders: string[] = [];
  /** Every other file in the notes folder, to resolve embeds (`![[file]]`). */
  let filePaths: string[] = [];
  /** The notes linking to this one, or null when they could not be loaded. */
  let backlinks: Backlink[] | null = null;
  /** How many notes and files this one links to, or null when not known. */
  let linksTo: LinkTargets | null = null;
  /** The note's length in words, counted as it is drawn (noteWords), for its footer. */
  let words = 0;
  /** When the last save from this editor was written (the server's time), for "Last changed". */
  let lastSaved: number | null = null;
  let editor: Editor | null = null;
  let saver: NoteSaver | null = null;
  /** Names this editor's saves, so they make one version together, apart from another editor's. */
  let editId = "";
  let toolbar: Toolbar | null = null;
  /** The table of contents, in view mode and while editing (toc.ts). */
  let toc: Toc | null = null;
  let closed = false;
  /** Releases this note's edit lock (edit-lock.ts), held while the editor is open. */
  let unlockEdit: (() => Promise<void>) | null = null;
  /** The editor's step in the browser's history: Back returns to view mode. */
  const entry = new EditEntry();
  /** The editor being opened: waiting for the lock. */
  let opening = false;
  function unlock(): Promise<void> {
    const released = unlockEdit?.() ?? Promise.resolve();
    unlockEdit = null;
    return released;
  }
  /** The version drawn from the copy kept on this device while the server is asked (drawKept), else null. */
  let provisional: string | null = null;
  /** Whether the server has answered for the note (load). */
  let answered = false;
  /**
   * The server could not be reached: the copy kept on this device is shown, and can be edited
   * (Requirements: 34), its edits saved once the server is back (saver.ts, draft-sync.ts).
   */
  let offline = false;
  /** The text the editor opened with, to know whether discarding loses anything. */
  let startText = "";

  /**
   * Discard, beside Done while editing a new note (one that did not exist when editing began, or
   * just made by the New note dialog): leaves without keeping it.
   */
  const discardButton = h(
    "button",
    {
      type: "button",
      class: "icon-button discard-button",
      hidden: true,
      "aria-label": t("note.discardNew"),
      title: t("note.discardNew"),
      onclick: () => confirmDiscard(),
    },
    icon(BIN_ICON),
  );

  function setAction(kind: "edit" | "done"): void {
    action.hidden = false;
    action.replaceChildren(icon(kind === "edit" ? EDIT_ICON : DONE_ICON));
    action.setAttribute("aria-label", kind === "edit" ? t("note.edit") : t("note.done"));
    action.title = kind === "edit" ? t("note.edit") : t("note.done");
    // What the button does, whatever its label says (the language, the save state).
    action.dataset.mode = kind;
    clearSavedTick(action);
    delete action.dataset.state;
    status.textContent = "";
    action.onclick =
      kind === "edit"
        ? // After the list changes on their way (changeList): the editor starts from the version they make.
          () => void whenListOpsSent(path).then(() => (note ? edit(note.content, note.version, note.content) : editNew(blank)))
        : () => void done();
    if (kind === "edit") showListState();
  }

  /**
   * The list changes made in view mode (changeList), on the Edit button as an editor's on Done: a
   * dot while any is not saved yet, then a tick for a moment once all are (`saved`). Only the
   * tick is read out, so ticking many items in a row is not noisy.
   */
  function showListState(saved = false): void {
    if (closed || action.dataset.mode !== "edit") return;
    clearSavedTick(action);
    const count = queuedListOps(path);
    const waiting = listOpsWaiting(path);
    const state = count ? (waiting ? t("list.waiting", { count: waiting }) : t("save.saving")) : saved ? t("save.saved") : null;
    if (count) action.dataset.state = "saving";
    else if (saved) showSavedTick(action, () => showListState());
    else delete action.dataset.state;
    action.title = state ? t("save.editState", { state }) : t("note.edit");
    action.setAttribute("aria-label", action.title);
    status.textContent = !count && state ? state : "";
  }

  function message(text: string, buttons: [string, () => void][] = [], kind: "notice" | "error" = "notice"): void {
    banner.replaceChildren(messageBanner(kind, text, { actions: buttons.map(([label, onclick]) => h("button", { type: "button", onclick }, label)) }));
  }

  /**
   * The copy of the note kept on this device (offline-notes.ts), with its widgets' last results,
   * drawn at once while the server is asked: going back to a note, or tapping Home on Home, shows
   * it without "Loading…". Read only until the server answers (load): no Edit, no ticking; then
   * it stays as it is if the server has the same version, or is drawn again. Not for a note about
   * to open in the editor. A note already seen in this visit is drawn in the same frame, from
   * memory; otherwise after reading IndexedDB (a frame or two).
   */
  async function drawKept(): Promise<void> {
    if (editRequested(path)) return;
    const now = keptNoteNow(path);
    const nowIndex = keptIndexNow();
    if (now && nowIndex && keptWidgetsLoaded(path)) return drawKeptCopy(now, nowIndex);
    const [kept, index] = await Promise.all([keptNote(path), keptIndex(), loadKeptWidgets(path), loadListOutbox()]);
    if (kept) drawKeptCopy(kept, index);
  }

  function drawKeptCopy(kept: KeptNote, index: KeptIndex): void {
    if (answered || closed) return;
    // With the list changes made here and not sent yet (list-outbox.ts).
    note = { content: queuedListOps(path) ? withQueuedListOps((listParser ??= createParser()), path, kept.content) : kept.content, version: kept.version, modified: kept.modified };
    notes = index.notes;
    filePaths = index.files;
    provisional = kept.version;
    const journalFolder = knownJournal()?.folder;
    const date = journalFolder && entryDate(path, journalFolder);
    if (journalFolder && date) journal.replaceChildren(journalNav(notes, journalFolder, date));
    showView(true);
    // Drawn from memory, the note is not on the page yet (main.ts puts it there next): scroll after.
    queueMicrotask(() => showTarget());
  }

  async function load(): Promise<void> {
    void drawKept();
    try {
      const [loaded, list, links, { folder: journalFolder }] = await Promise.all([
        api<Note>("GET", `/api/note?path=${enc}`).catch((err) => {
          if (err instanceof ApiError && err.status === 404) return null;
          throw err;
        }),
        api<{ notes: NoteEntry[]; files: string[]; folders?: string[] }>("GET", "/api/notes"),
        // The note is shown without them if they cannot be loaded.
        api<{ backlinks: Backlink[]; linksTo?: LinkTargets }>("GET", `/api/backlinks?path=${enc}`).catch(() => null),
        journalInfo(),
        // Its widgets' last results, drawn with the note (widget-cache.ts).
        loadKeptWidgets(path),
        loadListOutbox(),
      ]);
      if (closed) return;
      answered = true;
      // The kept copy drawn meanwhile is still the note, linking to the same notes: it stays.
      const sameAsKept = provisional !== null && loaded?.version === provisional && sameList(notes, list.notes.map((n) => n.path)) && sameList(filePaths, list.files ?? []);
      if (!sameAsKept) provisional = null;
      // Kept as the server has it; drawn with the list changes made here and not sent yet.
      void (loaded ? keepNote(path, loaded) : forgetNote(path));
      note = loaded && queuedListOps(path) ? { ...loaded, content: withQueuedListOps((listParser ??= createParser()), path, loaded.content) } : loaded;
      notes = list.notes.map((n) => n.path);
      sharedFolders = list.folders ?? [];
      filePaths = list.files ?? [];
      // The list to resolve links offline (offline-notes.ts), with the note kept above.
      void keepIndex(notes, filePaths);
      backlinks = links?.backlinks ?? null;
      linksTo = links?.linksTo ?? null;
      const date = journalFolder && entryDate(path, journalFolder);
      isEntry = Boolean(journalFolder && date);
      if (journalFolder && date) journal.replaceChildren(journalNav(notes, journalFolder, date));
    } catch (err) {
      answered = true;
      provisional = null;
      // Lost the server (or never had it): the copy kept on this device, if any, to read and edit,
      // or a note created offline, or a new one (offlineNoteState).
      if (err instanceof NetworkError && ((await showOffline()) || (await createOffline()))) return;
      if (closed) return;
      setBody(h("p", { class: "error" }, errorMessage(err)));
      return;
    }

    // Being edited in another tab: the draft is that editor's, neither offered nor removed here.
    const draft = (await notesEdited()).has(path) ? null : drafts.get(path);
    if (closed) return;
    const editing = takeEditRequest(path);
    if (editing?.restore) editingNotes.delete(path); // Kept for this view by followRename.
    // Renamed elsewhere while it was being edited here (followRename): the edits not saved yet
    // follow it into the editor, without asking; merged by the saver if the rename changed it.
    if (note && editing?.restore && draft) {
      showView();
      resumeAt = editing.cursor ?? null;
      void edit(draft.content, draft.base, draft.base === note.version ? note.content : null);
      return;
    }
    const offered = !!draft && !(note && draft.content === note.content);
    if (draft && !offered) drafts.remove(path);
    else if (draft) offerDraft(draft);

    // Unsaved changes offered: the reader chooses first (restoring them opens the editor).
    if (note && editing && !(offered && !editing.fresh)) {
      showView();
      resumeAt = editing.cursor ?? null;
      void edit(note.content, note.version, note.content, editing.fresh);
      return;
    }
    if (note && provisional !== null) {
      confirmKept();
      return;
    }
    if (note) {
      // Drawn again over the kept copy: where the reader is.
      const y = body.firstChild ? window.scrollY : null;
      showView();
      if (y === null) showTarget();
      else window.scrollTo(0, y);
      return;
    }
    if (isHome) {
      offerHome();
      return;
    }
    // A link to a note that cannot have that name, or that folder: said now, not at the first save.
    if (!draft && !pathAllowed()) {
      if (!(await offerDeleted(showNameRefused)) && !closed) showNameRefused();
      return;
    }
    // A new note starts as the blank template: its name as the heading, or Default.md; a journal
    // entry as Journal.md, with its own date (templates.ts).
    const template = await api<FilledTemplate>("GET", `/api/template?path=${enc}&title=${encodeURIComponent(name)}`).then(
      (r) => r,
      () => null, // Offline: the name alone.
    );
    if (template !== null) ({ content: blank, cursor: blankCursor } = template);
    if (closed) return;
    setAction("edit");
    if (draft) setBody(h("p", { class: "muted" }, t("note.notYet")));
    // A journal entry is saved at once with its template, so the day has its entry even when
    // nothing is typed (its saved content unknown: the editor saves what it opened with).
    // Discard still deletes it. Not without the template: that would save the name alone.
    else {
      const start = () => editNew(isEntry && template !== null ? null : blank);
      // A note deleted or removed outside Helium Notes: offered back first, unless asked to edit.
      if (editing || !(await offerDeleted(start))) start();
    }
  }

  /**
   * The copy of the note kept on this device, offline (offline-note-view.ts), with Edit: the
   * editor opens on it, its version the one the edits start from, and the edits are saved once the
   * server is back, merged with any change made elsewhere meanwhile. Unsaved edits left here are
   * offered, as online. False when this device keeps no copy.
   */
  async function showOffline(): Promise<boolean> {
    const kept = await keptNoteBody(path, () => ctx.restart());
    const copy = keptNoteNow(path);
    if (closed || !kept || !copy) return false;
    offline = true;
    note = { content: copy.content, version: copy.version, modified: copy.modified };
    const index = keptIndexNow();
    if (index) {
      notes = index.notes;
      filePaths = index.files;
    }
    setAction("edit");
    banner.replaceChildren();
    setBody(kept);
    const draft = (await notesEdited()).has(path) ? null : drafts.get(path);
    if (closed) return true;
    const offered = !!draft && draft.content !== note.content;
    if (offered) offerDraft(draft);
    // Asked to edit (Today, New note): in the editor at once, as online, unless edits kept here
    // are offered first (restoring them opens it).
    const editing = takeEditRequest(path);
    if (editing && !offered) {
      resumeAt = editing.cursor ?? null;
      void edit(note.content, note.version, note.content);
    }
    return true;
  }

  /**
   * Offline, a note this device has no copy of: one created offline and not sent yet opens in the
   * editor with its text, a new one (a link to a missing note, as online) with the default
   * template (the journal's for an entry), filled here (new-note.ts). Created on the server once
   * it is back (saver.ts, draft-sync.ts). False for anything else.
   */
  async function createOffline(): Promise<boolean> {
    const state = await offlineNoteState(path);
    if (closed || (state !== "draft" && state !== "new")) return false;
    offline = true;
    note = null;
    const editing = takeEditRequest(path); // It opens in the editor anyway.
    const draft = drafts.get(path);
    if (state === "draft" && draft) {
      resumeAt = editing?.cursor ?? null;
      void edit(draft.content, null, null, true);
      return true;
    }
    if (!pathAllowed()) {
      showNameRefused();
      return true;
    }
    const journalFolder = knownJournal()?.folder;
    const day = journalFolder ? entryDate(path, journalFolder) : null;
    const filled = await offlineNoteText(name, null, day);
    if (closed) return true;
    ({ content: blank, cursor: blankCursor } = filled);
    // A journal entry is kept at once with its template, as online it is saved at once (the day
    // has its entry even when nothing is typed); Discard drops it.
    editNew(day ? null : blank);
    return true;
  }

  /** Whether this note, missing, may be created with its name, and with its folder where that is missing too. */
  const pathAllowed = () => noteNameAllowed(path) && foldersAllowed(path, [...notes, ...filePaths]);

  /** A missing note that cannot be created for its name, or its folder's (pathAllowed): no editor, but why. */
  function showNameRefused(): void {
    action.hidden = true;
    banner.replaceChildren();
    setBody(h("p", { class: "muted" }, noteNameAllowed(path) ? t("rename.folderCharacters", { characters: NAME_CHARACTERS }) : t("note.nameRefused", { name, characters: NAME_CHARACTERS })));
  }

  /**
   * No home note (deleted or renamed outside Helium Notes): offers to create it with its first
   * content, which opens it in view mode. Helium Notes never writes it again by itself.
   */
  function offerHome(): void {
    action.hidden = true;
    const create = h("button", { type: "button", class: "primary" }, t("note.createHome"));
    const error = h("p", { class: "error", role: "alert" });
    create.addEventListener("click", async () => {
      create.disabled = true;
      error.textContent = "";
      try {
        const { version, modified } = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: homeContent(), base: null });
        if (closed) return;
        note = { content: homeContent(), version, modified };
        void keepNote(path, note);
        if (!notes.includes(path)) notes = [...notes, path];
        showView();
      } catch (err) {
        create.disabled = false;
        error.textContent = errorMessage(err);
      }
    });
    setBody(
      h(
        "section",
        { class: "card narrow" },
        h("p", {}, ...tNodes("note.noHome", { file: h("code", {}, `${HOME_PATH}.md`) })),
        h("p", {}, t("note.createHomeQuestion")),
        error,
        create,
      ),
    );
  }

  /** Unsaved edits from an earlier visit (the app was closed before they were saved). */
  function offerDraft(draft: Draft): void {
    const when = formatDate(draft.updated, { time: "minutes" });
    message(t("note.draftFound", { when }), [
      [
        t("note.draftKeepEditing"),
        () => {
          banner.replaceChildren();
          // Same version as on the server: saving them is safe. Otherwise the save reports a conflict.
          const sameBase = draft.base === (note?.version ?? null);
          void edit(draft.content, draft.base, sameBase ? (note?.content ?? null) : null);
        },
      ],
      [
        t("note.discard"),
        () => {
          drafts.remove(path);
          banner.replaceChildren();
          if (!note) editNew(blank);
        },
      ],
    ]);
  }

  /** The kept copy drawn meanwhile is the note: it becomes the note shown, as showView would have drawn it. */
  function confirmKept(): void {
    provisional = null;
    const article = body.querySelector<HTMLElement>("article");
    if (!article) return showView();
    setAction("edit");
    own<HTMLInputElement>(article, ".task-checkbox").forEach((b) => (b.disabled = false));
    fillWidgets(article, widgetOptions);
    fillEmbeds(article, embedOptions);
    body.querySelector(".note-footer")?.replaceWith(noteFooter(true));
  }

  function html(content: string): string {
    render ??= createRenderer();
    return render(content, { path, notes, files: filePaths, embeddedIn: [path] });
  }

  /**
   * View mode. `kept`: the copy kept on this device, while the server is asked (drawKept): read
   * only, its widgets' last results without fetching, no backlinks yet.
   */
  function showView(kept = false): void {
    if (kept) action.hidden = true;
    else setAction("edit");
    const article = h("article", { class: "markdown" });
    // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
    article.innerHTML = html(note!.content);
    article.addEventListener("change", (event) => {
      const box = event.target;
      if (box instanceof HTMLInputElement && box.classList.contains("task-checkbox")) void toggleTask(article, box);
    });
    // Counted before widgets, math and copy buttons are drawn into it.
    words = noteWords(article);
    // Ticking needs the note's version from the server.
    if (kept) article.querySelectorAll<HTMLInputElement>(".task-checkbox").forEach((b) => (b.disabled = true));
    setBody(article, noteFooter(!kept));
    // Links to a section of this note (`#raised-beds`, `[[#Raised beds]]`) scroll to it in place.
    article.addEventListener("click", (event) => {
      const link = (event.target as Element | null)?.closest?.("a");
      const hash = link?.getAttribute("href");
      if (!hash?.startsWith("#") || event.defaultPrevented || event.button !== 0) return;
      event.preventDefault();
      history.replaceState(history.state, "", location.pathname + location.search + hash);
      showTarget(true);
    });
    fillWidgets(article, kept ? { ...widgetOptions, keptOnly: true } : widgetOptions);
    toc = createToc(articleSource(article, topBarBottom), content, topBarBottom, topBar());
    decorateNote(article);
    fillEmbeds(article, kept ? { ...embedOptions, keptOnly: true } : embedOptions);
  }

  /**
   * While editing: saves what is not saved yet (files still uploading first), then the version
   * the editor saved last (null for a new note not created yet); undefined when the edits could
   * not be saved (offline, refused, a conflict) within a moment, as Done waits.
   */
  async function savedVersion(): Promise<string | null | undefined> {
    const s = saver;
    if (!s) return undefined;
    await Promise.allSettled([...uploads]);
    await Promise.race([s.flush(), new Promise((r) => setTimeout(r, DONE_WAIT_MS))]);
    return saver === s && s.isSaved && s.current !== "conflict" ? s.version : undefined;
  }

  /**
   * Renames or moves the note (Requirements: 15), from its name in the top bar. A dialog with
   * its name and folder (the existing folders suggested: folder-suggest.ts); the server renames the file and updates
   * the links to it (rename.ts). Then the note opens at its new address, which replaces the old
   * one in the history, saying how many notes changed. While editing too: the edits are saved
   * first (it is refused while they cannot be), and the note opens again in the editor, at the
   * same place, as the server has it (moving it may have changed its own links). A new note not
   * created yet only changes its address.
   */
  function showRenameDialog(): void {
    if (isJournalEntry()) return showEntryDialog();
    if ((!editor && !note) || document.querySelector(".rename-dialog")) return;
    const current = note;
    // The name has the focus on opening (`autofocus`: showModal would focus × in the title row).
    const nameInput = h("input", { type: "text", name: "name", value: name, required: true, autofocus: true, spellcheck: "false", autocapitalize: "sentences", enterkeyhint: "done" });
    const folderInput = h("input", {
      type: "text",
      name: "folder",
      value: folder,
      placeholder: t("common.topFolder"),
      autocapitalize: "sentences",
      spellcheck: "false",
      enterkeyhint: "done",
    });
    const error = h("p", { class: "error", role: "alert" });
    // The attachments only this note uses, offered (ticked) once its folder changes.
    const along = h("div", { hidden: true });
    let alongBox: HTMLInputElement | null = null;
    let own: string[] = [];
    const typedFolder = () => folderInput.value.trim().replace(/^\/+|\/+$/g, "");
    const showAlong = () => (along.hidden = !alongBox || typedFolder() === folder);
    folderInput.addEventListener("input", showAlong);
    folderInput.addEventListener("change", showAlong);
    void loadAttachments(path).then((found) => {
      const option = found && attachmentsOption("move", found, path, true);
      if (!option || !found) return;
      own = found.own;
      alongBox = option.box;
      along.append(option.element);
      showAlong();
    });
    const submit = h("button", { type: "submit", class: "primary" }, t("rename.rename"));
    // Rename and Cancel only once the name or folder is changed (× closes it as it is).
    const cancel = h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel"));
    const changed = enableWhenChanged([{ input: nameInput }, { input: folderInput, normalize: () => typedFolder() }], [submit, cancel]);
    const dialog = h(
      "dialog",
      { class: "dialog rename-dialog", "aria-labelledby": "rename-title" },
      h(
        "form",
        { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void rename()) },
        dialogHead("rename-title", t("rename.title"), () => dialog.close()),
        field(t("rename.name"), nameInput),
        field(t("rename.folder"), folderInput),
        along,
        // Its earlier versions (Requirements: 47), only for a note saved already: a row of its
        // own, as the action row on a phone has room for the bin, Cancel and Rename only.
        current &&
          h(
            "a",
            { href: historyUrl(path), "data-nav": true, class: "dialog-link", onclick: () => dialog.close() },
            icon(HISTORY_ICON),
            h("span", { class: "dialog-link-text" }, t("note.history")),
            chevron(),
          ),
        error,
        h(
          "div",
          { class: "dialog-actions" },
          // At the far left, away from Rename; it only asks, in a dialog of its own.
          h(
            "button",
            {
              type: "button",
              class: "danger icon-only dialog-aside",
              "aria-label": t("rename.deleteNote"),
              title: t("rename.deleteNote"),
              onclick: () => (dialog.close(), showDeleteDialog()),
            },
            icon(BIN_ICON),
          ),
          cancel,
          submit,
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());

    async function rename(): Promise<void> {
      const newName = nameInput.value.trim();
      const newFolder = typedFolder();
      if (!newName) return void (error.textContent = t("rename.emptyName"));
      if (newName.includes("/")) return void (error.textContent = t("rename.slashInName"));
      if (newName.startsWith(".") || newFolder.split("/").some((s) => s.startsWith("."))) {
        return void (error.textContent = t("rename.dotName"));
      }
      // Its own name, given by another tool, may stay while the note is moved.
      if (newName !== name && !noteNameAllowed(newName)) return void (error.textContent = t("rename.nameCharacters", { characters: NAME_CHARACTERS }));
      const to = newFolder ? `${newFolder}/${newName}` : newName;
      if (to === path) return void dialog.close();
      submit.disabled = true;
      error.textContent = "";
      // While editing: the version the editor saved last, once everything typed is saved.
      const base = editor ? await savedVersion() : current!.version;
      if (base === undefined) {
        changed();
        return void (error.textContent = t("rename.notSavedYet"));
      }
      const fresh = !discardButton.hidden;
      if (base === null) {
        // A new note not created yet: nothing to rename on the server, only where it will be.
        if (notes.some((p) => p.toLowerCase() === to.toLowerCase())) {
          changed();
          return void (error.textContent = takenMessage(notes.find((p) => p.toLowerCase() === to.toLowerCase())!));
        }
        dialog.close();
        await closeEditor();
        drafts.remove(path);
        editWhenOpened(to, { fresh });
        history.replaceState(null, "", noteUrl(to));
        ctx.restart();
        return;
      }
      try {
        const result = await api<{ path: string; updated: string[]; moved?: { from: string; to: string }[] }>("POST", "/api/note/rename", {
          path,
          to,
          base,
          attachments: newFolder !== folder && alongBox?.checked ? own : [],
        });
        // Unsaved edits kept on this device follow the note.
        const draft = drafts.get(path);
        if (draft) {
          drafts.set(result.path, draft);
          drafts.remove(path);
        }
        // So does its copy kept for reading offline.
        await moveNote(path, result.path);
        const n = result.updated.length;
        const m = result.moved?.length ?? 0;
        const kind = noteFolder(result.path) === folder ? "renamed" : noteName(result.path) === name ? "moved" : "renamedMoved";
        const what =
          kind === "renamed"
            ? m ? t("rename.renamedWith", { count: m }) : t("rename.renamed")
            : kind === "moved"
              ? m ? t("rename.movedWith", { count: m }) : t("rename.moved")
              : m ? t("rename.renamedMovedWith", { count: m }) : t("rename.renamedMoved");
        showToast(t("rename.done", { what, links: t("rename.linksUpdated", { count: n }) }));
        dialog.close();
        if (editor) {
          // Everything was saved: the editor opens again on the note as it is now.
          const cursor = editor.cursor();
          await closeEditor();
          editWhenOpened(result.path, { fresh, cursor });
        }
        // The old address no longer exists: replace it rather than adding a step to go back to.
        history.replaceState(null, "", noteUrl(result.path));
        ctx.restart();
      } catch (err) {
        changed();
        const code = err instanceof ApiError ? err.code : null;
        error.textContent =
          code === "exists"
            ? takenMessage(err instanceof ApiError && typeof err.data.path === "string" ? err.data.path : to)
            : code === "conflict"
              ? t("rename.conflict")
              : code === "journal_entry"
                ? t("rename.journalEntry")
                : code === "invalid_name"
                ? t("rename.invalidName")
                : errorMessage(err);
      }
    }

    suggestFolders(folderInput, folderOptions(notes, sharedFolders));
    content.append(dialog);
    dialog.showModal();
    nameInput.focus();
    nameInput.select();
  }

  /**
   * Whether this note is a journal entry with the journal on, as far as known: by what the server
   * said last, so also before the note is loaded and offline.
   */
  function isJournalEntry(): boolean {
    const journalFolder = knownJournal()?.folder;
    return Boolean(journalFolder && entryDate(path, journalFolder));
  }

  /**
   * A journal entry's name in the top bar: its name is its day, by which Today and the calendar
   * find it, so it cannot be renamed or moved (Requirements: 26). Its dialog says so, with its
   * history and, where the Rename dialog has it, Delete.
   */
  function showEntryDialog(): void {
    if ((!editor && !note) || document.querySelector(".entry-dialog")) return;
    const dialog = h(
      "dialog",
      { class: "dialog entry-dialog", "aria-labelledby": "entry-dialog-title" },
      h(
        "div",
        { class: "form" },
        dialogHead("entry-dialog-title", name, () => dialog.close()),
        h("p", { class: "muted" }, t("rename.journalEntry")),
        note &&
          h(
            "a",
            { href: historyUrl(path), "data-nav": true, class: "dialog-link", onclick: () => dialog.close() },
            icon(HISTORY_ICON),
            h("span", { class: "dialog-link-text" }, t("note.history")),
            chevron(),
          ),
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { type: "button", class: "danger dialog-aside", onclick: () => (dialog.close(), showDeleteDialog()) }, t("rename.deleteNote")),
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  /**
   * Home's name in the top bar: Home cannot be renamed, moved or deleted (Requirements: 4), so its
   * dialog has only the link to its earlier versions (Requirements: 47), once it exists.
   */
  function showHomeDialog(): void {
    if (!note || document.querySelector(".home-dialog")) return;
    const dialog = h(
      "dialog",
      { class: "dialog home-dialog", "aria-labelledby": "home-dialog-title" },
      h(
        "div",
        { class: "form" },
        dialogHead("home-dialog-title", name, () => dialog.close()),
        h(
          "a",
          { href: historyUrl(path), "data-nav": true, class: "dialog-link", onclick: () => dialog.close() },
          icon(HISTORY_ICON),
          h("span", { class: "dialog-link-text" }, t("note.history")),
          chevron(),
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  /**
   * Deletes the note, after asking (Requirements: 13), from the Rename dialog. The question names
   * the note and its folder, and says how many notes link to it, since their links will show as
   * missing. Cancel is the default, so Enter or a stray tap deletes nothing. The server deletes
   * only the version shown here: a note changed elsewhere meanwhile is kept, and says so. Then
   * Home opens in place of the note's address (Back does not lead to it), with a notice; unsaved
   * edits kept on this device for it go too. While editing, the version deleted is the one the
   * editor saved last, once what is being saved has arrived; a new note not created yet is
   * discarded.
   */
  function showDeleteDialog(): void {
    if ((!editor && !note) || document.querySelector(".delete-dialog")) return;
    const current = note;
    const linking = new Set((backlinks ?? []).map((b) => b.path)).size;
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "button", class: "danger", onclick: () => void remove() }, t("delete.delete"));
    const named = folder ? t("delete.nameInFolder", { name, folder }) : t("delete.name", { name });
    // The attachments only this note uses, offered unticked once listed.
    const extra = h("div", {});
    let extraBox: HTMLInputElement | null = null;
    let own: string[] = [];
    void loadAttachments(path).then((found) => {
      const option = found && attachmentsOption("delete", found, path, false);
      if (!option || !found) return;
      own = found.own;
      extraBox = option.box;
      extra.append(option.element);
    });
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog delete-dialog", "aria-labelledby": "delete-title", "aria-describedby": "delete-text" },
      h("h2", { id: "delete-title" }, t("delete.title")),
      h(
        "div",
        { id: "delete-text" },
        h("p", {}, t("delete.toBin", { note: named })),
        linking > 0 && h("p", {}, t("delete.linking", { count: linking })),
        drafts.get(path) && h("p", {}, t("delete.draftToo")),
      ),
      extra,
      error,
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("common.cancel")),
        submit,
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());

    async function remove(): Promise<void> {
      submit.disabled = true;
      error.textContent = "";
      let base = current?.version ?? null;
      /** The editor stopped saving: created meanwhile after all, the note is deleted as saved. */
      let stopped = false;
      if (editor && saver) {
        // What is on its way is saved first, so the version is the one on the server; edits
        // that cannot be saved are deleted with the note anyway.
        await Promise.race([saver.flush(), new Promise((r) => setTimeout(r, DONE_WAIT_MS))]);
        base = saver.version;
        // A new note not created yet: nothing to delete on the server, Home all the same.
        if (base === null) {
          base = await saver.discard();
          stopped = true;
          if (base === null) {
            drafts.remove(path);
            void forgetNote(path);
            await closeEditor();
            dialog.close();
            showToast(t("delete.deleted", { note: named }));
            history.replaceState(null, "", "/");
            ctx.restart();
            return;
          }
        }
      }
      try {
        const result = await api<{ deleted?: string[]; kept?: string[]; bin?: string | null }>("DELETE", `/api/note?path=${enc}`, {
          base,
          attachments: extraBox?.checked ? own : [],
        });
        await closeEditor();
        drafts.remove(path);
        void forgetNote(path);
        dialog.close();
        const d = result.deleted?.length ?? 0;
        const k = result.kept?.length ?? 0;
        showToast(
          [d ? t("delete.deletedWith", { note: named, count: d }) : t("delete.deleted", { note: named }), k ? t("delete.attachmentsKept", { count: k }) : ""]
            .filter(Boolean)
            .join(" "),
          result.bin ? { action: { label: t("common.undo"), run: () => void undoDelete(result.bin!) } } : {},
        );
        history.replaceState(null, "", "/");
        ctx.restart();
      } catch (err) {
        submit.disabled = false;
        // No longer saving: out of the editor, as Discard does when it cannot delete.
        if (stopped) leave();
        const code = err instanceof ApiError ? err.code : null;
        error.textContent =
          code === "conflict"
            ? t("delete.conflict")
            : code === "not_found"
              ? t("delete.notFound")
              : errorMessage(err);
      }
    }

    content.append(dialog);
    dialog.showModal();
  }

  /** Undo of a delete: the note back from the bin (Requirements: 47), then opened. */
  async function undoDelete(id: string): Promise<void> {
    try {
      const result = await restoreFromBin(id);
      if (!result) return;
      showToast(restoredText(result));
      const restored = result.notes[0];
      ctx.navigate(restored ? noteUrl(restored.to) : "/settings/bin");
    } catch (err) {
      showToast(restoreError(err), { action: { label: t("menu.bin"), href: "/settings/bin" } });
    }
  }

  /**
   * A link to a note that was deleted (in the bin) or removed outside Helium Notes (its history
   * kept): offers it back, a new note in its place, or its history (Requirements: 47). False when
   * there is nothing to offer (offline too): the new note opens as before.
   */
  async function offerDeleted(start: () => void): Promise<boolean> {
    const found = await api<{ id?: string; orphan?: boolean }>("GET", `/api/bin/find?path=${enc}`).catch(() => null);
    if (closed || !found) return false;
    action.hidden = true;
    const restore = h("button", { type: "button", class: "primary" }, t("bin.restore"));
    const create = h("button", { type: "button" }, t("note.createNew"));
    const problem = h("p", { class: "error", role: "alert" });
    restore.addEventListener("click", async () => {
      restore.disabled = true;
      problem.textContent = "";
      try {
        if (found.orphan) {
          const restored = await restoreOrphan(path);
          showToast(t("bin.restoredNote", { name: noteName(restored) }));
          ctx.navigate(noteUrl(restored));
          return;
        }
        const result = await restoreFromBin(found.id!);
        restore.disabled = false;
        if (!result) return;
        showToast(restoredText(result));
        const restored = result.notes[0];
        if (restored && restored.to !== path) ctx.navigate(noteUrl(restored.to));
        else ctx.restart();
      } catch (err) {
        restore.disabled = false;
        problem.textContent = restoreError(err);
      }
    });
    create.addEventListener("click", () => {
      action.hidden = false;
      start();
    });
    setBody(
      h(
        "div",
        { class: "deleted-note" },
        h("p", {}, found.orphan ? t("note.removedOutside", { name }) : t("note.inBin", { name })),
        h(
          "div",
          { class: "deleted-actions" },
          restore,
          create,
          h("a", { href: historyUrl(path, found.id), "data-nav": true }, found.orphan ? t("note.openHistory") : t("note.openInBin")),
        ),
        problem,
      ),
    );
    return true;
  }

  /**
   * A link to a section or a line of this note. A section (`#raised-beds`, a heading's anchor:
   * from the table of contents or a link to it) scrolls to just under the top bar. A line (`#L23`,
   * from a task in the search results or a backlink) scrolls to the block holding it and
   * highlights it for a moment. The block is the last one
   * starting at or before that line; of several starting on the same line, the outermost that is
   * not just a container (a list item, not its list; a table row, not its table).
   */
  function showTarget(smooth = false): void {
    const article = body.querySelector("article");
    if (article && location.hash.length > 1 && !/^#L\d+$/.test(location.hash)) {
      // A section (a heading's anchor): it starts under the top bar.
      let anchor = location.hash.slice(1);
      try {
        anchor = decodeURIComponent(anchor);
      } catch {
        // Not encoded after all: as written.
      }
      const heading = headingAt(article, anchor);
      if (heading) scrollToHeading(heading, topBarBottom(), smooth);
      return;
    }
    const m = /^#L(\d+)$/.exec(location.hash);
    const block = m && blockAt(Number(m[1]) - 1);
    if (!block) return;
    // A line inside a folded section, or among folded closed tasks, is shown opened.
    for (let fold = block.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
    block.scrollIntoView({ block: "center" });
    block.classList.add("line-target");
    block.addEventListener("animationend", () => block.classList.remove("line-target"), { once: true });
  }

  /**
   * Under the note in view mode (Requirements: 14), after a thin rule: what there is to know
   * about it, open or folded as last chosen on this device (a cookie), by its first row, a fold's
   * row with the chevron at its right. Open: its fields, each under a small label (Changed, Folder if not
   * at the top of the notes folder, Length in words), then "Linked from" with the notes linking to
   * it, each with the line of its link, and "Links to" with what it links to as chips; each of
   * these two has a count and opens its search (`links-to:`, `linked-from:`). Folded: only when
   * it changed and its folder, on one line, without labels. `links`: false for the copy kept on
   * this device, drawn before the server answers.
   */
  function noteFooter(links: boolean): HTMLElement {
    const when = note?.modified ? new Date(note.modified) : null;
    const field = (kind: string, svg: string, label: string, ...value: (Node | string)[]) =>
      h("div", { class: `note-field note-field-${kind}` }, h("dt", {}, icon(svg), h("span", { class: "note-field-label" }, label)), h("dd", {}, ...value));
    const fields = h("dl", { class: "note-fields" });
    if (when) {
      fields.append(
        field(
          "changed",
          CLOCK_ICON,
          t("footer.changed"),
          h(
            "time",
            { datetime: when.toISOString() },
            `${formatDate(when, { weekday: true })} `,
            // The seconds are left out while folded and printed: the time with them, and without (a local
            // form may put them before AM or PM, so they are not cut off the end).
            h("span", { class: "note-field-clock" }, h("span", { class: "note-field-seconds" }, formatTime(when, true)), h("span", { class: "note-field-minutes" }, formatTime(when))),
          ),
        ),
      );
    }
    if (folder) fields.append(field("folder", FOLDER_ICON, t("footer.folder"), folderPath(folder)));
    fields.append(field("length", LENGTH_ICON, t("footer.length"), t("footer.words", { count: words })));

    const open = readCookie(FOOTER_COOKIE) !== "folded";
    const toggle = h(
      "button",
      { type: "button", class: "note-footer-toggle", "aria-expanded": String(open), "aria-label": t("footer.details"), title: t("footer.details") },
      foldChevron(),
    );
    // Its first row is the fold's row (fold.ts): a click anywhere on it but a folder's link
    // opens or folds the footer; the chevron's button is the control for the keyboard.
    const head = h("div", { class: "note-footer-head fold-row" }, fields, toggle);
    const footer = h("footer", { class: `note-footer${open ? "" : " folded"}`, "aria-label": t("footer.about") }, head);
    head.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a")) return;
      const nowOpen = footer.classList.toggle("folded") === false;
      toggle.setAttribute("aria-expanded", String(nowOpen));
      writeCookie(FOOTER_COOKIE, nowOpen ? null : "folded");
    });
    if (!links) return footer;

    const search = (direction: "to" | "from") =>
      h(
        "a",
        { href: `/search?q=${encodeURIComponent(linkSearch(direction, path))}`, "data-nav": true, class: "note-links-search" },
        t("nav.search"),
        icon(CHEVRON_ICON),
      );
    const group = (title: string, n: number, direction: "to" | "from", ...content: HTMLElement[]) =>
      h(
        "section",
        { class: "note-links", "aria-label": title },
        h("h2", { class: "note-links-title" }, h("span", {}, title), h("span", { class: "note-links-count" }, String(n)), search(direction)),
        ...content,
      );
    if (backlinks?.length) {
      // Each opens the linking note at the line of its link.
      const items = backlinks.map((b) => noteItem(b, b.context ? [document.createTextNode(b.context)] : [], b.line));
      footer.append(group(t("footer.linkedFrom"), backlinks.length, "to", h("ul", { class: "item-list" }, ...items)));
    }
    const notesTo = linksTo?.notes ?? [];
    const filesTo = linksTo?.files ?? [];
    if (notesTo.length + filesTo.length > 0) {
      // Notes first, then files, each in the order of their first link; the search has them all.
      // Notes of the same name by their path, so they can be told apart.
      const names = notesTo.map(noteName);
      const clash = (name: string) => names.indexOf(name) !== names.lastIndexOf(name);
      const chips = [
        ...notesTo.map((p) => ({ href: noteUrl(p), svg: NOTE_ICON, name: clash(noteName(p)) ? p : noteName(p), title: p })),
        ...filesTo.map((p) => ({ href: attachmentUrl(p), svg: ATTACH_ICON, name: p.split("/").pop()!, title: p })),
      ];
      const shown = chips.slice(0, LINK_CHIPS);
      const more = chips.length - shown.length;
      footer.append(
        group(
          t("footer.linksTo"),
          chips.length,
          "from",
          h(
            "ul",
            { class: "note-chips" },
            ...shown.map((c) => h("li", {}, h("a", { href: c.href, "data-nav": true, title: c.title }, icon(c.svg), h("span", {}, c.name)))),
            ...(more > 0 ? [h("li", {}, h("a", { href: `/search?q=${encodeURIComponent(linkSearch("from", path))}`, "data-nav": true, class: "note-chips-more" }, t("footer.more", { count: more })))] : []),
          ),
        ),
      );
    }
    return footer;
  }

  /** Query widgets in view mode. A task ticked in one may be in this very note: show it as saved. */
  /** Fix… on a widget showing an error: the editor opens at its block, with the Widget dialog. */
  let fixLine: number | null = null;
  /**
   * Where the editor puts the cursor when it opens: where it was, for a note renamed while editing
   * (showRenameDialog), or where a new note's template says.
   */
  let resumeAt: { line: number; column: number } | null = null;
  const widgetOptions = {
    path,
    onNoteChanged: (changed: string) => noteChanged(changed),
    onFix: (line: number) => {
      // As tapping Edit: only in view mode, once the note is loaded (not its kept copy alone).
      if (editor || action.hidden || action.dataset.mode !== "edit") return;
      fixLine = line;
      action.click();
    },
    onListOp: (el: HTMLElement, block: number, op: ListOp) => changeList(el, block, op),
  };

  /** The notes embedded in this one, in view mode (note-embeds.ts). */
  const embedOptions: EmbedOptions = { chain: [path], targets: () => ({ notes, files: filePaths }), onNoteChanged: (changed) => noteChanged(changed) };

  /** A task was ticked in a widget: this note, or one embedded in it, is shown as saved. */
  function noteChanged(changed: string): void {
    if (changed === path) {
      // The change is this device's, if it was noticed meanwhile (checkForChanges).
      noticed = undefined;
      return void reloadNote();
    }
    const article = editor ? null : body.querySelector<HTMLElement>("article");
    if (article?.querySelector(`.note-embed[data-path="${CSS.escape(changed)}"]`)) fillEmbeds(article, embedOptions);
  }

  /**
   * A change to a checklist from view mode (Requirements: 49): made at once on the note shown,
   * the list drawn again in place (a ticked item moves at once; the add field keeps the focus),
   * then kept on this device and sent (list-outbox.ts), which the server makes on the file as it
   * is then (checklist.ts). Offline, it waits on the device; once sent, the note is drawn as the
   * server has it (listSynced). Null (nothing done) while editing or before the server has
   * answered for the note.
   */
  function changeList(el: HTMLElement, block: number, op: ListOp): ListOpResult | null {
    if (!note || editor || closed || provisional !== null) return null;
    listParser ??= createParser();
    const before = note.content;
    const head = el.dataset.head ?? "";
    const result = applyListOp(listParser, before, block, op, head);
    if (!result.ok) {
      void reloadNote();
      return null;
    }
    if (result.content === before) return result;
    note = { ...note, content: result.content };
    // Queued first (at once, in memory), so the list drawn counts it among the changes waiting.
    void queueListOp(path, block, head, op);
    const drawn = redrawChecklist(el, block, before, result.content, html(result.content), op, () => drawChecklistAgain(el, widgetOptions, embedOptions));
    if (!drawn) redraw();
    return result;
  }

  /**
   * A note's list changes sent (list-outbox.ts): once none is left waiting, the note as the server
   * has it, drawn again if it differs from the one shown (changed elsewhere too); refused, the
   * note as the server has it. What could not be made is said by main.ts, on any screen.
   */
  function listSynced(sync: ListSync): void {
    if (sync.path !== path || closed) return;
    // All made: the tick; one refused or not made is said in a banner instead.
    showListState(!sync.error && !sync.notMade.length);
    if (editor || !answered) return;
    if (!sync.note) return void reloadNote();
    if (queuedListOps(path) > 0) return;
    const shown = note?.content;
    note = sync.note;
    if (sync.note.content !== shown) return redraw();
    // The note's own widgets may list an item with a due date; the lists' count of changes waiting.
    const article = body.querySelector<HTMLElement>("article");
    if (article) fillWidgets(article, widgetOptions);
  }

  /** The checklists drawn again where they are (their count of changes waiting), the add field keeping the focus. */
  function redrawLists(): void {
    if (closed || editor || provisional !== null) return;
    for (const el of body.querySelectorAll<HTMLElement>(".list-widget[data-block]")) drawListWidget(el, widgetOptions);
  }

  const stopListSync = onListSync(listSynced);
  // This note's edits, left offline, saved meanwhile (draft-sync.ts): the note as it is now.
  const stopDraftsSent = onDraftsSent((sent) => {
    if (closed || editor || ![...sent.saved, ...sent.merged].includes(path)) return;
    banner.replaceChildren();
    void reloadNote();
  });
  const stopListWaiting = onListWaiting(() => {
    redrawLists();
    showListState();
  });
  const stopListQueue = onListQueue(() => {
    // None left: listSynced has said how it went, unless another tab sent them.
    if (queuedListOps(path) > 0 || action.dataset.state === "saving") showListState();
  });

  /** The note drawn again where the reader is. */
  function redraw(): void {
    const y = window.scrollY;
    showView();
    window.scrollTo(0, y);
  }

  /**
   * Shows the note's latest version where the reader is, after a task in it was ticked from a
   * widget. Not while editing: the editor has its own copy, and saves report any conflict.
   */
  async function reloadNote(): Promise<void> {
    if (editor || closed) return;
    const before = note;
    try {
      const latest = await api<Note>("GET", `/api/note?path=${enc}`);
      if (editor || closed) return;
      // Changed here meanwhile: this answer may be older. The next check compares again.
      if (ticking || note !== before) return;
      void keepNote(path, latest);
      const y = window.scrollY;
      note = queuedListOps(path) ? { ...latest, content: withQueuedListOps((listParser ??= createParser()), path, latest.content) } : latest;
      showView();
      window.scrollTo(0, y);
    } catch {
      // The note stays as shown; the next visit loads it.
    }
  }

  /** A task ticked here is being saved. */
  let ticking = false;

  /** Checks or unchecks a task in view mode and saves the note (Requirements: 11). */
  async function toggleTask(article: HTMLElement, box: HTMLInputElement): Promise<void> {
    ticking = true;
    try {
      await saveTick(article, box);
    } finally {
      ticking = false;
    }
  }

  async function saveTick(article: HTMLElement, box: HTMLInputElement): Promise<void> {
    // After the list changes waiting (changeList), so the save starts from their version.
    await whenListOpsSent(path);
    const next = note && setTask(note.content, Number(box.dataset.line), box.checked, localMinute(new Date()));
    if (!note || next === null) {
      box.checked = !box.checked;
      return;
    }
    const boxes = own<HTMLInputElement>(article, ".task-checkbox");
    boxes.forEach((b) => (b.disabled = true));
    try {
      const { version, modified } = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: next, base: note.version });
      // In progress or cancelled before: drawn differently, so drawn again (as for a done date).
      const added = addedLine(note.content, next, Number(box.dataset.line));
      const boxOnly = !box.dataset.state && next === setTask(note.content, Number(box.dataset.line), box.checked);
      note = { content: next, version, modified };
      void keepNote(path, note);
      if (boxOnly) {
        // The note's own widgets may list this task: show them as saved (the index already is).
        fillWidgets(article, widgetOptions);
        boxes.forEach((b) => (b.disabled = false));
      } else {
        // A done date was added or removed, or the state was drawn differently: draw the note again, where it was.
        const y = window.scrollY;
        showView();
        window.scrollTo(0, y);
        fadeTicked(Number(box.dataset.line), added);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        message(t("note.taskConflict"));
        await load();
      } else {
        box.checked = !box.checked;
        boxes.forEach((b) => (b.disabled = false));
        message(errorMessage(err), [], "error");
      }
    }
  }

  /** The note drawn after a tick: the `[done: …]` written on the task's line and its next occurrence, if any, fade in. */
  function fadeTicked(line: number, added: number | null): void {
    const article = body.querySelector<HTMLElement>("article");
    if (!article) return;
    const boxOn = (n: number) => own(article, `.task-checkbox[data-line="${n}"]`)[0];
    const done = [...(boxOn(line)?.parentElement?.querySelectorAll<HTMLElement>(":scope > a.attribute") ?? [])].find((a) => a.textContent?.startsWith("done:"));
    if (done) fadeIn(done);
    const next = added === null ? null : boxOn(added)?.closest("li");
    if (next) fadeInItem(next);
  }

  const save: SaveFn = async (text, base, keepalive) => {
    try {
      // `edit`: this editor's saves within history.interval make one version (Requirements: 47).
      const saved = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: text, base, edit: editId }, { keepalive });
      lastSaved = saved.modified ?? Date.now();
      // The server answered: no longer the copy kept offline (attaching works again).
      offline = false;
      void keepNote(path, { content: text, version: saved.version, modified: saved.modified });
      return saved;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const data = err.data as { version?: string | null; content?: string | null; renamed?: unknown };
        throw new ConflictError({ version: data.version ?? null, content: data.content ?? null, ...(typeof data.renamed === "string" ? { renamed: data.renamed } : {}) });
      }
      if (err instanceof ApiError && err.status < 500) throw new RefusedError(err.message);
      throw err;
    }
  };

  const onOnline = () => void saver?.flush();

  /** Attachments being uploaded: Done waits for them, so their links are saved too. */
  const uploads = new Set<Promise<void>>();

  /**
   * Attaches files to the note (Requirements: 29), one after the other: each is uploaded to the
   * `Attachments` folder next to the note (the server picks a free name), then its link is
   * inserted where it was pasted, dropped or picked: an image on a line of its own, another
   * file inline (editor.ts, Insertion). Progress shows in a toast, failures in a banner of their
   * own (they need reading); a failed file inserts nothing.
   */
  /** The device's position being found for the editor (the toolbar's location button). */
  let locating: Locating | null = null;

  /**
   * The toolbar's location button (Requirements: 21): watches the position until it is precise
   * (up to a minute, while the GPS finds itself), then writes `[location: …]` where the cursor
   * was, wherever typing has moved it since. Meanwhile the toast offers the fix so far ("Use
   * ±107 m"), so a rough one need not be waited for. Tapped again (or Cancel on the toast, before
   * any fix) while it goes on, it stops and writes nothing.
   */
  function insertLocation(at: Insertion): void {
    if (locating) {
      at.release();
      locating.cancel();
      return;
    }
    const finding = (accuracy?: number) =>
      showToast(accuracy === undefined ? t("location.finding") : t("location.findingSoFar", { metres: Math.round(accuracy) }), {
        duration: null,
        action:
          accuracy === undefined
            ? { label: t("common.cancel"), run: () => locating?.cancel() }
            : { label: t("location.use", { metres: Math.round(accuracy) }), run: () => locating?.use() },
      });
    let progress = finding();
    toolbar?.setBusy("location", true);
    const current = locate(navigator.geolocation, { onFix: (fix) => (progress = finding(fix.accuracy)) });
    locating = current;
    void current.result.then((result) => {
      if (locating === current) locating = null;
      toolbar?.setBusy("location", false);
      if ("fix" in result) {
        const { accuracy } = result.fix;
        at.insert(`[location: ${formatLocation(result.fix)}]`, false, true);
        showToast(
          accuracy > POOR_ACCURACY_M
            ? t("location.addedRough", { metres: Math.round(accuracy) })
            : t("location.added", { metres: Math.round(accuracy) }),
        );
      } else if ("error" in result) {
        showToast(
          result.error === "denied"
            ? t("location.denied")
            : t("location.failed"),
          { duration: null },
        );
      } else progress.dismiss();
      at.release();
    });
  }

  /**
   * Whether the server cannot be reached as far as this view knows: opened offline and not saved
   * since, the device offline, or the last save could not reach it. Attaching needs the server.
   */
  function serverUnreachable(): boolean {
    return offline || navigator.onLine === false || saver?.current === "offline";
  }

  /** The toolbar's attachment button, faint offline, a tap saying why (Requirements: 34). */
  function markAttach(): void {
    toolbar?.setUnavailable("attach", serverUnreachable() ? t("attachments.offline") : null);
  }

  function attachFiles(dropped: File[], at: Insertion): void {
    // Offline: files are attached on the server, so none is (pasted or dropped ones neither).
    if (serverUnreachable()) {
      showToast(t("attachments.offline"));
      at.release();
      return;
    }
    // Markdown files are not attached: they are offered as new notes, or their text inserted
    // here (note-drop.ts); a ZIP file asks whether to import it or attach it (import-view.ts).
    // The dialogs come one after the other; the place is kept until they and the uploads are done.
    const markdown = dropped.filter(isNoteFile);
    const zips = dropped.filter((f) => !isNoteFile(f) && isZipFile(f));
    const others = dropped.filter((f) => !isNoteFile(f) && !isZipFile(f));
    let pending = 1;
    const release = () => {
      if (--pending === 0) at.release();
    };
    const upload = (files: File[]) => {
      pending++;
      uploadFiles(files, at, release);
    };
    if (others.length) upload(others);
    inTurn(
      [
        ...(markdown.length
          ? [(next: () => void) => showNoteFromFileDialog(ctx, markdown, {
                folder: noteFolder(path),
                insert: (text) => at.insert(text, true, true),
                link: { from: path, insert: (text, block) => at.insert(text, block, true) },
                onClose: next,
              })]
          : []),
        ...zips.map((zip) => (next: () => void) => showZipDialog(zip, { attach: () => upload([zip]), onClose: next })),
      ],
      release,
    );
  }

  /** Uploads files to the note's Attachments folder, inserting a link to each at `at`; `done` once all are. */
  function uploadFiles(picked: File[], at: Insertion, done: () => void): void {
    const failed: string[] = [];
    // A file without a name of its own (a pasted image, "image.jpg") gets a short one.
    const now = new Date();
    const files = picked.map((file) => withName(file, now));
    let progress: Toast | null = null;
    const job = (async () => {
      for (const [i, file] of files.entries()) {
        uploadsBanner.replaceChildren();
        progress = showToast(files.length > 1 ? t("attach.attachingOf", { name: file.name, n: i + 1, total: files.length }) : t("attach.attaching", { name: file.name }), {
          duration: null,
        });
        try {
          const query = `note=${encodeURIComponent(path)}&name=${encodeURIComponent(file.name)}`;
          // The server says where it went: `Attachments/`, or the folder of that name already there.
          const { path: attached, name: saved } = await api<{ path: string; name: string }>("POST", `/api/attachment?${query}`, file);
          if (!filePaths.includes(attached)) filePaths = [...filePaths, attached];
          at.insert(attachmentMarkdown(saved, noteName(noteFolder(attached))), isImageName(saved));
        } catch (err) {
          failed.push(t("attach.failedFile", { name: file.name, error: errorMessage(err) }));
        }
      }
      done();
      progress?.dismiss();
      uploadsBanner.replaceChildren(
        ...(failed.length
          ? [
              messageBanner(
                "error",
                failed.length === 1
                  ? t("attach.failedOne", { failure: failed[0]! })
                  : [h("p", {}, t("attach.failedMany")), h("ul", {}, ...failed.map((f) => h("li", {}, f)))],
                { actions: [h("button", { type: "button", onclick: () => uploadsBanner.replaceChildren() }, t("common.ok"))] },
              ),
            ]
          : []),
      );
    })();
    uploads.add(job);
    void job.finally(() => uploads.delete(job));
  }

  /** The editor on a note that does not exist yet: its template's text, the cursor where it says. */
  function editNew(saved: string | null): void {
    resumeAt = blankCursor;
    void edit(blank, null, saved);
  }

  /** `fresh`: a new note, which Discard deletes (a note that does not exist yet is always one). */
  async function edit(text: string, base: string | null, saved: string | null, fresh = base === null): Promise<void> {
    if (editor || opening) return;
    // One editor per note on this device: another tab editing it keeps it (edit-lock.ts).
    opening = true;
    const release = await lockNote(path).finally(() => (opening = false));
    if (closed) return void release?.();
    if (!release) {
      void entry.close();
      showToast(t("note.editedInOtherTab"));
      if (!note) setBody(h("p", { class: "muted" }, t("note.notYet")));
      return;
    }
    unlockEdit = release;
    editId = Math.random().toString(36).slice(2, 12);
    // Where the reader was, to open the editor there (before the note is replaced), or the
    // widget whose Fix… was tapped.
    const fix = fixLine;
    fixLine = null;
    const resume = resumeAt;
    resumeAt = null;
    const line = fix ?? (fresh ? null : lineInView());
    setBody(h("p", { class: "muted" }, t("note.loadingEditor")));
    let createEditor: typeof import("./editor").createEditor;
    try {
      ({ createEditor } = await import("./editor"));
    } catch (err) {
      void unlock();
      void entry.close();
      setBody(h("p", { class: "error" }, errorMessage(err)));
      return;
    }
    if (closed) return void unlock();
    entry.open();
    setAction("done");
    content.closest(".shell")?.classList.add("is-editing");
    discardButton.hidden = !fresh;
    startText = text;
    lastSaved = null;
    const host = h("div", { class: "note-editor" });
    setBody(host);
    saver = new NoteSaver({
      path,
      base,
      saved,
      save,
      drafts,
      onState: showState,
      onConflict: showConflict,
      // Merged with a change made elsewhere (merge.ts): shown in place, the cursor kept.
      onMerged: (text) => {
        // Left meanwhile (dispose): the editor is gone; the merged text is in the draft.
        if (closed) return;
        banner.replaceChildren();
        editor?.setContent(text);
        showToast(t("save.merged"));
      },
    });
    editingNotes.add(path);
    // The toolbar first: it gives the editor the place of its Find bar.
    toolbar = formattingToolbar(content.closest(".shell") ?? document.body, (action) => editor?.run(action));
    editor = createEditor(host, text, (changed) => {
      saver!.change(changed);
      toc?.refresh();
    }, {
      onFiles: attachFiles,
      onLocate: insertLocation,
      onHistory: (undo, redo) => toolbar?.setHistory(undo, redo),
      onContext: (context) => toolbar?.setContext(context),
      // Headings found once the parser gets to them (the table of contents was empty on phones).
      onParsed: () => toc?.refresh(),
      onDone: () => void done(),
      onSave: () => void saver?.flush(),
      findHost: toolbar.findHost,
      onFind: (open) => toolbar?.setPressed("find", open),
      path,
    });
    toc = createToc(editorSource(editor, topBarBottom), content, topBarBottom, topBar());
    window.addEventListener("online", onOnline);
    window.addEventListener("online", markAttach);
    window.addEventListener("offline", markAttach);
    markAttach();
    // A restored draft, or edits whose base is unknown: save them now (or find the conflict).
    if (saved !== text) saver.change(text);
    // A new note: write where its template says (`resume`), or after what it put there (the
    // heading), not before it.
    // Otherwise the cursor goes to the line that was at the top in view mode. On touch screens the
    // note scrolls in its own box under the top bar; elsewhere the page scrolls under it.
    if (resume) editor.focusCursor(resume);
    else if (line === null) editor.focus(fresh);
    else editor.focusLine(line, (matchMedia("(pointer: coarse)").matches ? 0 : topBarBottom()) + 8);
    if (fix !== null) editor.configureWidget(fix);
  }

  /** The dialog shown when Done cannot save; closed by itself if a retry saves meanwhile. */
  let unsavedDialog: HTMLDialogElement | null = null;

  /** The save state, on the Done button: a dot while saving, a tick for a moment once saved, a short label when not. */
  function showState(state: SaveState): void {
    markAttach();
    const label = STATUS_LABEL[state]?.();
    // Saved just now: a tick for a moment. Not when the editor opens, or a change was undone unsaved.
    const justSaved = state === "saved" && action.dataset.state === "saving";
    clearSavedTick(action);
    action.dataset.state = state;
    if (justSaved) showSavedTick(action, () => (action.dataset.state = "saved"));
    action.replaceChildren(...(label ? [h("span", { class: "save-label" }, label)] : []), icon(DONE_ICON));
    action.title = state === "saved" ? t("note.done") : t("save.doneState", { state: STATUS[state]() });
    action.setAttribute("aria-label", action.title);
    status.textContent = state === "pending" ? "" : STATUS[state]();
    if (state === "saved" && unsavedDialog) {
      // Saved after all: finish what Done started.
      unsavedDialog.close();
      void done();
    }
  }

  /**
   * Done could not save (offline, or refused): keep editing, or leave with the changes kept on
   * this device, offered for restoring when the note is opened again. A conflict has its own banner.
   */
  function showUnsavedDialog(state: SaveState): void {
    // Offline, or still waiting for an answer: both may still be saved while the note is open.
    const offline = state !== "error";
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "unsaved-title", "aria-describedby": "unsaved-text" },
      h("h2", { id: "unsaved-title" }, offline ? t("unsaved.offlineTitle") : t("unsaved.errorTitle")),
      h(
        "p",
        { id: "unsaved-text" },
        offline ? t("unsaved.offlineText") : t("unsaved.errorText"),
      ),
      h("p", {}, offline ? t("unsaved.leaveOfflineText") : t("unsaved.leaveText")),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", onclick: () => (dialog.close(), leave()) }, t("unsaved.leave")),
        h("button", { type: "button", class: "primary", autofocus: true, onclick: () => dialog.close() }, t("note.keepEditing")),
      ),
    );
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (unsavedDialog === dialog) unsavedDialog = null;
    });
    unsavedDialog = dialog;
    content.append(dialog);
    dialog.showModal();
  }

  function showConflict(other: Conflict, overlaps?: number): void {
    // Not deleted: renamed or moved in Helium Notes meanwhile. The editor goes with it.
    if (other.renamed && other.version === null) return void followRename(other.renamed);
    // A note not created yet (offline, or a link to a missing note) whose name another note took
    // meanwhile: never written over or merged into; saved under a numbered name, or dropped.
    if (saver?.version === null && other.version !== null) {
      message(t("conflict.taken", { name }), [
        [t("conflict.saveNumbered"), () => void saveNumbered()],
        [
          t("conflict.discardMine"),
          () => {
            banner.replaceChildren();
            void saver?.discard().then(async () => {
              await closeEditor();
              ctx.back();
            });
          },
        ],
      ]);
      return;
    }
    if (overlaps) {
      // The rest merged already: only where both changed the same lines is a choice.
      const keep = (prefer: "mine" | "theirs") => () => {
        banner.replaceChildren();
        void saver?.resolveOverlaps(prefer);
      };
      message(t("conflict.overlaps", { count: overlaps }), [
        [t("conflict.keepMineThere"), keep("mine")],
        [t("conflict.keepTheirsThere"), keep("theirs")],
      ]);
      return;
    }
    const keepMine: [string, () => void] = [
      t("conflict.keepMine"),
      () => {
        banner.replaceChildren();
        void saver?.overwrite(other.version);
      },
    ];
    if (other.content === null || other.version === null) {
      message(t("conflict.deleted"), [
        keepMine,
        [
          t("conflict.discardMine"),
          () => {
            drafts.remove(path);
            void entry.close().then(() => ctx.back());
          },
        ],
      ]);
      return;
    }
    message(t("conflict.changed"), [
      keepMine,
      [
        t("conflict.useOther"),
        () => {
          banner.replaceChildren();
          saver?.takeOther(other.version!, other.content!);
          editor?.setContent(other.content!);
        },
      ],
    ]);
  }

  /**
   * The note was renamed or moved in Helium Notes (another device, an agent) while it was edited
   * here: the editor opens again at its new address, the cursor where it was, with the edits not
   * saved yet (their draft, and the text they started from, moved there: never saved under the
   * old name, which would make it again), merged with the note as it is there if the rename
   * changed it (its own links). Its copy kept for offline reading moves too.
   */
  let following = false;
  async function followRename(to: string): Promise<void> {
    const s = saver;
    if (closed || !s || following || to === path) return;
    following = true;
    const draft = drafts.get(path);
    const base = drafts.getBase(path);
    if (draft) {
      drafts.set(to, draft);
      if (base) drafts.setBase(to, base);
    }
    const cursor = editor?.cursor();
    // Dropped here (the draft removed from the old name only): its edits are the draft moved.
    await s.discard();
    if (closed || saver !== s) return;
    await closeEditor();
    await moveNote(path, to);
    // Its draft is the next view's to open, not the drafts sent at the restart's.
    if (draft) editingNotes.add(to);
    editWhenOpened(to, { fresh: false, cursor, restore: draft !== null });
    history.replaceState(null, "", noteUrl(to));
    showToast(t("note.followedRename", { path: to }));
    ctx.restart();
  }

  /** The note being written, saved as a new note under the first free numbered name, and opened there in the editor. */
  async function saveNumbered(): Promise<void> {
    const s = saver;
    if (!s || !editor) return;
    banner.replaceChildren();
    try {
      const to = await createNumbered(path, editor.content());
      await s.discard();
      if (closed) return;
      await closeEditor();
      showToast(t("draft.savedAs", { note: noteName(to) }));
      editWhenOpened(to);
      ctx.navigate(noteUrl(to));
    } catch (err) {
      message(errorMessage(err), [], "error");
    }
  }

  /**
   * Back or Forward in the browser. Back out of the editor is Done; when the edits cannot be saved,
   * the editor stays, as with Done, and has its step again.
   */
  function onPop(): boolean {
    const pop = entry.pop();
    if (pop === "left") {
      // A dialog over the editor goes too, unanswered.
      for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
      void done(true).then(() => {
        if (editor && !closed) entry.open();
      });
    } else if (pop === "forward") {
      if (!editor && !action.hidden && action.dataset.mode === "edit") action.click();
      else void entry.close();
    }
    return pop !== null;
  }

  /** Leaves edit mode once everything is saved. `back`: with the browser's Back. */
  async function done(back = false): Promise<void> {
    if (!editor || !saver) return;
    const s = saver;
    // Already failing: ask at once (while trying once more). Otherwise give the save a moment.
    const failing = s.current === "offline" || s.current === "error";
    action.disabled = true;
    // Files still uploading: their links go into the note first.
    await Promise.allSettled([...uploads]);
    if (saver !== s) return void (action.disabled = false);
    await Promise.race([s.flush(), new Promise((r) => setTimeout(r, failing ? 0 : DONE_WAIT_MS))]);
    action.disabled = false;
    if (saver !== s) return;
    if (!saver.isSaved) {
      // The edits stay on screen and on the device. A conflict has its own banner already.
      if (saver.current !== "conflict" && !unsavedDialog) showUnsavedDialog(saver.current);
      return;
    }
    const version = saver.version;
    const text = editor.content();
    const line = editor.lineAt(topBarBottom() + 8);
    // Its line forgotten in the note's own entry too, once back on it.
    void closeEditor().then(() => !closed && forgetTargetLine());
    if (version === null) {
      // Nothing to view: Back goes on to the page before.
      if (back) return ctx.back();
      // A new note left without typing anything: it was never created.
      setAction("edit");
      setBody(h("p", { class: "muted" }, t("note.notYet")));
      return;
    }
    note = { content: text, version, modified: lastSaved ?? note?.modified };
    if (!notes.includes(path)) notes = [...notes, path];
    forgetTargetLine();
    showView();
    scrollToLine(line);
  }

  /** Replaces what is shown under the banner; the table of contents goes with the note it listed. */
  function setBody(...nodes: Node[]): void {
    toc?.destroy();
    toc = null;
    body.replaceChildren(...nodes);
  }

  /** Where the top bar ends on screen: the page scrolls under it. */
  function topBar(): HTMLElement | null {
    return content.closest(".shell")?.querySelector<HTMLElement>(".topbar") ?? null;
  }

  function topBarBottom(): number {
    return Math.max(0, topBar()?.getBoundingClientRect().bottom ?? 0);
  }

  /** The blocks of the note in view mode with the source line they start on (see showTarget). */
  function viewBlocks(): [HTMLElement, number][] {
    const article = body.querySelector("article");
    if (!article) return [];
    return own(article, "[data-line]")
      .filter((el) => !el.matches("input, ul, ol, table, thead, tbody"))
      .map((el) => [el, Number(el.dataset.line)]);
  }

  /**
   * In view mode, the source line of the first block not hidden under the top bar, so editing
   * starts where the reader was (Requirements: 5). Null at the top of the page or with no note shown.
   */
  function lineInView(): number | null {
    if (window.scrollY < 1) return null;
    const top = topBarBottom();
    for (const [el, line] of viewBlocks()) if (el.getBoundingClientRect().bottom > top) return line;
    return null;
  }

  /** In view mode, the block holding a source line (from 0): see showTarget. */
  function blockAt(line: number): HTMLElement | null {
    let target: HTMLElement | null = null;
    let best = -1;
    for (const [el, at] of viewBlocks()) {
      if (at <= line && at > best) {
        target = el;
        best = at;
      }
    }
    return target && (target.closest("pre") ?? target);
  }

  /** After editing: the block holding a source line just under the top bar, so reading goes on there. */
  function scrollToLine(line: number): void {
    const block = line > 0 ? blockAt(line) : null;
    if (!block) return window.scrollTo(0, 0);
    window.scrollTo(0, block.getBoundingClientRect().top + window.scrollY - topBarBottom() - 8);
  }

  /**
   * Drops a link to a line (`#L23`, showTarget) from the address when editing ends: the
   * line may have moved, and reading goes on where editing ended.
   */
  function forgetTargetLine(): void {
    if (/^#L\d+$/.test(location.hash)) history.replaceState(history.state, "", location.pathname + location.search);
  }

  /**
   * Leaves the editor without saving everything: shows what the server has (as far as this
   * editor knows) and offers the changes kept on the device, as when the note is opened again.
   */
  function leave(): void {
    if (saver && saver.version !== null && saver.savedContent !== null) {
      // Saved at least once while editing: that is the server's version now.
      note = { content: saver.savedContent, version: saver.version, modified: lastSaved ?? note?.modified };
      if (!notes.includes(path)) notes = [...notes, path];
    }
    void closeEditor().then(() => !closed && forgetTargetLine());
    banner.replaceChildren();
    forgetTargetLine();
    // Still offline: the kept copy again, with the edits offered (and sent once the server is back).
    // A note created offline has none: "not created yet", with its text offered, as online.
    if (offline && navigator.onLine === false && note) {
      void showOffline().then(() => window.scrollTo(0, 0));
      return;
    }
    if (note) showView();
    else {
      setAction("edit");
      setBody(h("p", { class: "muted" }, t("note.notYet")));
    }
    const draft = drafts.get(path);
    if (draft) offerDraft(draft);
    window.scrollTo(0, 0);
  }

  /** Asks first when something was written: discarding cannot be undone. */
  function confirmDiscard(): void {
    if (!editor || document.querySelector(".discard-dialog")) return;
    if (editor.content() === startText && uploads.size === 0) return void discard();
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog discard-dialog", "aria-labelledby": "discard-title", "aria-describedby": "discard-text" },
      h("h2", { id: "discard-title" }, t("discard.title")),
      h("p", { id: "discard-text" }, t("discard.text", { name })),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("note.keepEditing")),
        h("button", { type: "button", class: "danger", onclick: () => (dialog.close(), void discard()) }, t("note.discard")),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  /**
   * Leaves a new note without keeping it: stops saving, drops the draft, deletes the note if a
   * save already created it, and goes back to the page before. Files attached meanwhile stay
   * (the attachment manager lists them as unused).
   */
  async function discard(): Promise<void> {
    if (!saver) return;
    discardButton.disabled = action.disabled = true;
    await Promise.allSettled([...uploads]);
    const version = await saver.discard();
    if (version !== null) {
      try {
        // A new note given up: deleted with its history, not put in the bin.
        await api("DELETE", `/api/note?path=${enc}`, { base: version, discard: true });
      } catch (err) {
        discardButton.disabled = action.disabled = false;
        const code = err instanceof ApiError ? err.code : null;
        // Already gone is what was wanted.
        if (code !== "not_found") {
          message(
            code === "conflict"
              ? t("discard.conflict")
              : t("discard.failed", { error: errorMessage(err) }),
            [],
            "error",
          );
          leave();
          return;
        }
      }
    }
    drafts.remove(path);
    void forgetNote(path);
    await closeEditor();
    ctx.back();
  }

  /** Closes the editor; resolves once its step in the history is gone (before the address is changed). */
  function closeEditor(): Promise<void> {
    editingNotes.delete(path);
    void unlock();
    content.closest(".shell")?.classList.remove("is-editing");
    discardButton.hidden = true;
    discardButton.disabled = false;
    window.removeEventListener("online", onOnline);
    window.removeEventListener("online", markAttach);
    window.removeEventListener("offline", markAttach);
    locating?.cancel();
    saver?.dispose();
    editor?.destroy();
    toolbar?.destroy();
    editor = null;
    saver = null;
    toolbar = null;
    return entry.close();
  }

  // --- Changes made elsewhere (Requirements: 6) -------------------------------------------------

  /** The check on its way: its number, 0 for none. One left hanging while the phone slept is passed over (onVisible). */
  let checking = 0;
  let checks = 0;
  /** The other version already reported, so each check does not report it again (null: deleted). */
  let noticed: string | null | undefined;

  /**
   * When the page was last touched. Not set by coming back to the foreground: a note changed
   * while the app was away is shown at once, before reading resumes.
   */
  let lastActive = Date.now();
  const onActivity = () => void (lastActive = Date.now());
  const activityEvents = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
  for (const type of activityEvents) document.addEventListener(type, onActivity, { capture: true, passive: true });
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let widgetsTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether nothing was touched for `ms`, on screen and with nothing open over the note. */
  const idleFor = (ms: number) => Date.now() - lastActive >= ms && document.visibilityState === "visible" && !document.querySelector("dialog[open]");

  /** Something in the note that drawing it again would take away: a tick being saved, an item being typed or dragged, text selected, a video playing; or a choice offered above it. */
  function inUse(): boolean {
    if (ticking || widgetTicked(body) || choiceOffered()) return true;
    if (body.querySelector(".is-dragging, .list-edit-input, .list-add-input:focus, .video-embed iframe")) return true;
    if ([...body.querySelectorAll<HTMLInputElement>(".list-add-input")].some((input) => input.value.trim())) return true;
    const selection = getSelection();
    return !!selection && !selection.isCollapsed && body.contains(selection.anchorNode);
  }

  /**
   * Shows the other version `version` by itself once the page has been idle for a while (a moment
   * in view mode, longer in the editor), if it is still the one reported and nothing here is
   * unsaved or in use. Touching the page meanwhile only puts it off; put off for long in view
   * mode, a banner says so.
   */
  function showWhenIdle(version: string): void {
    clearTimeout(idleTimer);
    const s = saver;
    const since = Date.now();
    let said = s !== null;
    const idle = s ? IDLE_EDITING_MS : IDLE_MS;
    const attempt = () => {
      if (closed || noticed !== version || saver !== s) return;
      // This device's own save, noticed before its answer came.
      if ((s ? s.version : note?.version) === version) return void (noticed = undefined);
      if (!idleFor(idle) || (!s && inUse())) {
        if (!said && Date.now() - since >= SAY_MS && !ticking && !widgetTicked(body) && !choiceOffered()) {
          said = true;
          sayChanged();
        }
        idleTimer = setTimeout(attempt, 1000);
        return;
      }
      if (s && (s.busy || !s.isSaved)) return; // Typed meanwhile: the banner stays, with its choice.
      void showLatest().then(() => {
        const shown = saver ? saver.version : note?.version;
        if (closed) return;
        if (shown === version) showToast(t("note.updatedToOther"));
        // Not reached, or changed here meanwhile: compared again soon.
        else idleTimer = setTimeout(() => void checkForChanges(), POLL_MS);
      });
    };
    idleTimer = setTimeout(attempt, Math.max(0, lastActive + idle - since));
  }

  /** The banner saying that the note changed elsewhere, while it is the one shown. */
  let changedBanner: Element | null = null;
  function sayChanged(): void {
    message(t("note.changedElsewhere"), [[t("note.showLatest"), () => void showLatest()]]);
    changedBanner = banner.firstElementChild;
  }
  /** A banner asks something else (unsaved changes found): it is not taken away unanswered. */
  const choiceOffered = () => banner.querySelector("button") !== null && banner.firstElementChild !== changedBanner;

  /**
   * Asks the server for the note's version and compares it with the one shown or edited here.
   * When it changed, shows it by itself once the page is idle (at once, when it already is),
   * saying so and offering it meanwhile in the editor; while editing with unsaved changes,
   * reports the conflict at once and saving pauses, and nothing is replaced by itself. Not
   * while hidden or offline, while a save is on its way, or for a note that does not exist yet
   * and is not being edited. False when it could not be checked now: to be asked again.
   */
  async function checkForChanges(): Promise<boolean> {
    const s = saver;
    if (closed) return true;
    if (checking || document.visibilityState !== "visible" || navigator.onLine === false) return false;
    // List changes on their way: the version known is about to change.
    if (!s && !note) return answered;
    if (s ? s.busy || s.current === "conflict" : ticking || queuedListOps(path) > 0) return false;
    const known = s ? s.version : note!.version;
    const id = (checking = ++checks);
    let version: string | null;
    let renamed: string | null = null;
    try {
      version = await api<{ version: string }>("GET", `/api/note/version?path=${enc}`).then(
        (r) => r.version,
        (err) => {
          if (err instanceof ApiError && err.status === 404) {
            if (typeof err.data.renamed === "string") renamed = err.data.renamed;
            return null;
          }
          throw err;
        },
      );
    } catch {
      return false; // Offline or unreachable: the next check tries again.
    } finally {
      if (checking === id) checking = 0;
    }
    // Saved, edited or reloaded here meanwhile: this answer may be about an older state.
    if (closed || saver !== s || (s ? s.busy || s.version !== known : note?.version !== known || queuedListOps(path) > 0)) return false;
    if (version === known || version === noticed) return true;
    noticed = version;
    // Renamed or moved in Helium Notes: the editor follows it; view mode says where it went.
    if (renamed !== null) {
      const to: string = renamed;
      if (s) return void followRename(to), true;
      message(t("note.renamedElsewhere", { path: to }), [[t("note.openRenamed"), () => ctx.navigate(noteUrl(to))]]);
      return true;
    }
    if (s && !s.isSaved) {
      // Unsaved edits: the conflict, as a save would find it, with the other version's text.
      const other = version === null ? null : await api<Note>("GET", `/api/note?path=${enc}`).catch(() => undefined);
      if (other === undefined) return (noticed = undefined), false; // Try again at the next check.
      // Saved here meanwhile (merged with that change already, maybe): this text is older than
      // the version now edited, and merging it would take back what was saved. The next check sees.
      if (closed || saver !== s || s.busy || s.version !== known) return (noticed = undefined), false;
      if (saver === s) s.reportConflict(other ? { version: other.version, content: other.content } : { version: null, content: null });
      return true;
    }
    if (version === null) {
      // Deleted: while editing, as a conflict (keep mine creates it again); in view mode, a notice.
      if (s) s.reportConflict({ version: null, content: null });
      else message(t("note.deletedElsewhere"));
      return true;
    }
    if (s) sayChanged();
    showWhenIdle(version);
    return true;
  }

  /** Shows the latest version: in view mode, or in the editor when nothing here is unsaved. */
  async function showLatest(): Promise<void> {
    clearTimeout(idleTimer);
    banner.replaceChildren();
    noticed = undefined;
    const s = saver;
    if (!s) return reloadNote();
    const known = s.version;
    const latest = await api<Note>("GET", `/api/note?path=${enc}`).catch(() => null);
    // Saved here meanwhile: this answer may be older than what is edited now; the next check sees.
    if (!latest || saver !== s || s.busy || s.version !== known) return;
    // Typed meanwhile: the conflict, with the choice of versions.
    if (!s.isSaved) return s.reportConflict({ version: latest.version, content: latest.content });
    s.takeOther(latest.version, latest.content);
    editor?.setContent(latest.content);
  }

  /**
   * The widgets and the notes embedded here, as they are now: at once when back in the
   * foreground; after a change made elsewhere, once the page is idle, so rows do not move under a finger.
   */
  const refreshWidgets = () => {
    const article = editor ? null : body.querySelector<HTMLElement>("article");
    if (!article) return;
    fillWidgets(article, widgetOptions);
    fillEmbeds(article, embedOptions);
  };
  const refreshWidgetsWhenIdle = () => {
    clearTimeout(widgetsTimer);
    if (closed) return;
    if (idleFor(IDLE_MS)) refreshWidgets();
    else widgetsTimer = setTimeout(refreshWidgetsWhenIdle, 1000);
  };
  // Started before the note is asked for, so that no change falls between the two.
  const watching = watchChanges(() => {
    void refreshDue();
    refreshWidgetsWhenIdle();
    return checkForChanges();
  });
  // Back in the foreground, or online: results may have changed while away, and a refresh may have failed meanwhile.
  const onBack = () => {
    if (document.visibilityState !== "visible") return;
    checking = 0;
    void checkForChanges();
    refreshWidgets();
    watching.resume();
  };
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("online", onBack);
  // The file itself, in case the server missed a change made to it outside Helium Notes.
  const checkTimer = setInterval(() => void checkForChanges(), CHECK_MS);

  void showProgress(load());

  return {
    title: name,
    content,
    actions: [status, discardButton, action],
    // Home stays where it is: no rename, move or delete, only its history.
    onTitle: isHome ? { label: t("note.history"), run: showHomeDialog } : { label: isJournalEntry() ? t("rename.entryTitle") : t("rename.title"), run: showRenameDialog },
    onHide: () => void saver?.flush(true),
    edit() {
      // As tapping Edit: only in view mode, once the note (or its starting text) is loaded.
      if (!editor && !action.hidden && action.dataset.mode === "edit") action.click();
    },
    busy: () => editor !== null,
    onPop,
    dispose() {
      closed = true;
      entry.dispose();
      stopListSync();
      stopListWaiting();
      stopListQueue();
      clearSavedTick(action);
      stopDraftsSent();
      clearInterval(checkTimer);
      clearTimeout(idleTimer);
      clearTimeout(widgetsTimer);
      watching.stop();
      for (const type of activityEvents) document.removeEventListener(type, onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("online", onBack);
      // Left while editing (Back), or before a rename followed opened the editor: no longer this
      // page's to send, so the drafts sent at start (draft-sync.ts) take it from here.
      editingNotes.delete(path);
      if (saver) {
        const s = saver;
        // At once when this last save did not land (offline, or merged with a change made
        // elsewhere and not saved yet).
        // The lock is kept until then, so another tab does not open the note meanwhile.
        void s.flush(true).finally(async () => {
          s.dispose();
          await unlock();
          if (!s.isSaved) void sendDrafts();
        });
      } else void unlock();
      window.removeEventListener("online", onOnline);
      locating?.cancel();
      editor?.destroy();
      toolbar?.destroy();
      toc?.destroy();
    },
  };
}

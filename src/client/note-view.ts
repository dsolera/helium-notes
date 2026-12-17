import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage, NetworkError } from "./api";
import { addCopyButtons } from "./code-copy";
import { zoomableImages } from "./zoom";
import { drawDiagramsWhenOn } from "./diagram-switch";
import { renderMathWhenOn } from "./math-switch";
import { drawIcons } from "./icon-draw";
import { enableWhenChanged, field, h } from "./dom";
import { foldChevron } from "./fold";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { drafts, type Draft } from "./drafts";
import type { Editor, Insertion } from "./editor";
import { ATTACH_ICON, BIN_ICON, chevron, CHEVRON_ICON, DONE_ICON, EDIT_ICON, HISTORY_ICON, icon } from "./header";
import { readCookie, writeCookie } from "./device-cookie";
import { count } from "./folder-suggest";
import { linkSearch } from "../shared/query";
import { historyUrl } from "./history-view";
import { restoreError, restoreFromBin, restoredText, restoreOrphan } from "./bin-restore";
import { HOME_CONTENT, HOME_PATH } from "../shared/home";
import { entryDate, neighbourEntries } from "../shared/journal";
import { journalInfo, knownJournal } from "./journal";
import { editRequested, editWhenOpened, takeEditRequest } from "./edit-next";
import { takenMessage } from "./new-note";
import { inTurn, isNoteFile, showNoteFromFileDialog } from "./note-drop";
import { isZipFile, showZipDialog } from "./import-view";
import { withName } from "./attachment-names";
import { attachmentMarkdown, attachmentUrl, isImageName, noteFolder, noteName, noteUrl } from "../shared/links";
import { createRenderer } from "./markdown";
import { forgetNote, keepIndex, keepNote, keptIndex, keptIndexNow, keptNote, keptNoteNow, moveNote, type KeptIndex, type KeptNote } from "./offline-notes";
import { keptNoteBody } from "./offline-note-view";
import { noteItem } from "./search-view";
import { attachmentsOption, loadAttachments } from "./note-attachments";
import { ConflictError, NoteSaver, RefusedError, type Conflict, type SaveFn, type SaveState } from "./saver";
import { setTask } from "./tasks";
import { localDate } from "../shared/values";
import { articleSource, createToc, editorSource, headingAt, scrollToHeading, type Toc } from "./toc";
import { drawListWidget, fillWidgets } from "./widget-view";
import { applyListOp, listBlocks, type ListOp, type ListOpResult } from "../shared/list-block";
import { createParser, type Parser } from "../shared/markdown-parse";
import { keptWidgetsLoaded, loadKeptWidgets } from "./widget-cache";
import { locate, type Locating } from "./geolocation";
import { formatLocation } from "../shared/location";
import { formattingToolbar, type Toolbar } from "./toolbar";
import { showToast, type Toast } from "./toast";
import type { NoteEntry, View, ViewContext } from "./views";

let render: ReturnType<typeof createRenderer> | null = null;
let listParser: Parser | null = null;

/** How often an open note, while on screen, asks whether it was changed elsewhere (Requirements: 6). */
const CHECK_MS = 60_000;

/**
 * How long the page must go untouched (no tap, click, key, wheel or scroll) before a note
 * changed elsewhere is shown by itself, when nothing here is unsaved (Requirements: 6).
 */
const IDLE_MS = 30_000;

/** A location found less precisely than this (metres) is written, with a toast saying so. */
const POOR_ACCURACY_M = 100;


/* The footer under a note: its fields' icons, before their labels (or alone, folded). */
/** A clock: when the note last changed. */
const CLOCK_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

/** A folder: the folder the note is in. */
const FOLDER_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
/** Lines of text: the note's size, in words. */
const SIZE_ICON =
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
      h("a", { href: folderSearchUrl(parts.slice(0, i + 1).join("/")), "data-nav": true, "aria-label": `Search in ${parts.slice(0, i + 1).join("/")}` }, part),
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
 * results (other notes' words) or formulas' source; a list block by its items.
 */
function noteWords(article: HTMLElement): number {
  const copy = article.cloneNode(true) as HTMLElement;
  let words = 0;
  for (const widget of copy.querySelectorAll<HTMLElement>(".widget")) {
    // Its items' source, without their boxes (`- [x]`).
    if (widget.classList.contains("list-widget")) words += countWords((widget.dataset.query ?? "").replace(/^\s*[-*+]\s+\[.\]/gm, ""));
    widget.remove();
  }
  copy.querySelectorAll(".math-inline, .math-display").forEach((m) => m.remove());
  return words + countWords(copy.textContent ?? "");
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
            "aria-label": `${side === "previous" ? "Previous" : "Next"} entry: ${day}`,
          },
          ...(side === "previous" ? [icon(PREVIOUS_ICON), h("span", {}, day)] : [h("span", {}, day), icon(NEXT_ICON)]),
        )
      : h("span", { class: `journal-${side}` });
  return h("nav", { class: "journal-nav", "aria-label": "Journal" }, link(previous, "previous"), link(next, "next"));
}

/**
 * A note's last change, as the user asked for it: the short weekday (in the device's language), then the
 * local date and time, 24-hour, with seconds: "Tue 2026-12-01 18:31:50".
 */
export function lastChangedText(when: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(when);
  const date = `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`;
  return `${weekday} ${date} ${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`;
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
const FOOTER_COOKIE = "markling-footer";

/** How many notes and files the footer shows as chips under "Links to"; the search has them all. */
const LINK_CHIPS = 8;

/** The save state, in full: the Done button's tooltip and accessible name, and the banner. */
const STATUS: Record<SaveState, string> = {
  saved: "Saved",
  pending: "Saving…",
  saving: "Saving…",
  offline: "Offline. Your changes are kept on this device and saved once the server is back.",
  error: "Could not save. Your changes are kept on this device.",
  conflict: "Not saved: this note was changed somewhere else.",
};

/**
 * How long Done waits for pending changes to be saved before offering to leave without them.
 * If they are saved later, the dialog closes and Done completes.
 */
const DONE_WAIT_MS = 5000;

/** The save state, in short, next to the Done check mark. Saving shows as a dot on the icon. */
const STATUS_LABEL: Partial<Record<SaveState, string>> = {
  offline: "Offline",
  error: "Not saved",
  conflict: "Not saved",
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
 * rename or delete: its name opens a dialog with its history only. When it is missing, it is offered with its first content, in one tap.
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
    if (!body.firstChild && !closed) body.append(h("p", { class: "muted" }, "Loading…"));
  }, LOADING_DELAY_MS);
  /** The previous and next journal entries, when this note is one (once loaded). */
  const journal = h("div", { class: "journal-slot" });
  const content = h("div", { class: "note" }, journal, banner, uploadsBanner, body);

  const action = h("button", { type: "button", class: "icon-button", hidden: true });

  let note: Note | null = null;
  /** What a note that does not exist yet starts as (the blank template, once loaded). */
  let blank = `# ${name}\n\n`;
  /** Whether this note is a journal entry (named by a date in the journal folder), once loaded. */
  let isEntry = false;
  let notes: string[] = [];
  /** Every other file in the notes folder, to resolve embeds (`![[file]]`). */
  let filePaths: string[] = [];
  /** The notes linking to this one, or null when they could not be loaded. */
  let backlinks: Backlink[] | null = null;
  /** How many notes and files this one links to, or null when not known. */
  let linksTo: LinkTargets | null = null;
  /** The note's size in words, counted as it is drawn (noteWords), for its footer. */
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
  /** The version drawn from the copy kept on this device while the server is asked (drawKept), else null. */
  let provisional: string | null = null;
  /** Whether the server has answered for the note (load). */
  let answered = false;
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
      "aria-label": "Discard this new note",
      title: "Discard this new note",
      onclick: () => confirmDiscard(),
    },
    icon(BIN_ICON),
  );

  function setAction(kind: "edit" | "done"): void {
    action.hidden = false;
    action.replaceChildren(icon(kind === "edit" ? EDIT_ICON : DONE_ICON));
    action.setAttribute("aria-label", kind === "edit" ? "Edit" : "Done");
    action.title = kind === "edit" ? "Edit" : "Done";
    delete action.dataset.state;
    status.textContent = "";
    action.onclick =
      kind === "edit"
        ? // After the list changes on their way (changeList): the editor starts from the version they make.
          () => void listQueue.then(() => edit(note?.content ?? blank, note?.version ?? null, note?.content ?? blank))
        : () => void done();
  }

  function message(text: string, buttons: [string, () => void][] = [], kind = "notice"): void {
    banner.replaceChildren(
      h(
        "div",
        { class: `banner ${kind}`, role: kind === "error" ? "alert" : "status" },
        h("p", {}, text),
        buttons.length > 0 &&
          h(
            "div",
            { class: "banner-actions" },
            ...buttons.map(([label, onclick]) => h("button", { type: "button", onclick }, label)),
          ),
      ),
    );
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
    const [kept, index] = await Promise.all([keptNote(path), keptIndex(), loadKeptWidgets(path)]);
    if (kept) drawKeptCopy(kept, index);
  }

  function drawKeptCopy(kept: KeptNote, index: KeptIndex): void {
    if (answered || closed) return;
    note = { content: kept.content, version: kept.version, modified: kept.modified };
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
        api<{ notes: NoteEntry[]; files: string[] }>("GET", "/api/notes"),
        // The note is shown without them if they cannot be loaded.
        api<{ backlinks: Backlink[]; linksTo?: LinkTargets }>("GET", `/api/backlinks?path=${enc}`).catch(() => null),
        journalInfo(),
        // Its widgets' last results, drawn with the note (widget-cache.ts).
        loadKeptWidgets(path),
      ]);
      if (closed) return;
      answered = true;
      // The kept copy drawn meanwhile is still the note, linking to the same notes: it stays.
      const sameAsKept = provisional !== null && loaded?.version === provisional && sameList(notes, list.notes.map((n) => n.path)) && sameList(filePaths, list.files ?? []);
      if (!sameAsKept) provisional = null;
      note = loaded;
      notes = list.notes.map((n) => n.path);
      filePaths = list.files ?? [];
      // Kept on this device for reading offline (offline-notes.ts), with the list to resolve links.
      void (loaded ? keepNote(path, loaded, true) : forgetNote(path));
      void keepIndex(notes, filePaths);
      backlinks = links?.backlinks ?? null;
      linksTo = links?.linksTo ?? null;
      const date = journalFolder && entryDate(path, journalFolder);
      isEntry = Boolean(journalFolder && date);
      if (journalFolder && date) journal.replaceChildren(journalNav(notes, journalFolder, date));
    } catch (err) {
      answered = true;
      provisional = null;
      // Lost the server since the app checked it: the copy kept on this device, if any.
      const kept = err instanceof NetworkError ? await keptNoteBody(path, () => ctx.restart()) : null;
      if (closed) return;
      if (kept) {
        action.hidden = true;
        setBody(kept);
      } else setBody(h("p", { class: "error" }, errorMessage(err)));
      return;
    }

    const draft = drafts.get(path);
    const offered = !!draft && !(note && draft.content === note.content);
    if (draft && !offered) drafts.remove(path);
    else if (draft) offerDraft(draft);

    const editing = takeEditRequest(path);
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
    // A new note starts as the blank template: its name as the heading, or Default.md; a journal
    // entry as Journal.md, with its own date (templates.ts).
    const template = await api<{ content: string }>("GET", `/api/template?path=${enc}&title=${encodeURIComponent(name)}`).then(
      (r) => r.content,
      () => null, // Offline: the name alone.
    );
    if (template !== null) blank = template;
    if (closed) return;
    setAction("edit");
    if (draft) setBody(h("p", { class: "muted" }, "This note does not exist yet."));
    // A journal entry is saved at once with its template, so the day has its entry even when
    // nothing is typed (its saved content unknown: the editor saves what it opened with).
    // Discard still deletes it. Not without the template: that would save the name alone.
    else {
      const start = () => void edit(blank, null, isEntry && template !== null ? null : blank);
      // A note deleted or removed outside Markling: offered back first, unless asked to edit.
      if (editing || !(await offerDeleted(start))) start();
    }
  }

  /**
   * No home note (deleted or renamed outside Markling): offers to create it with its first
   * content, which opens it in view mode. Markling never writes it again by itself.
   */
  function offerHome(): void {
    action.hidden = true;
    const create = h("button", { type: "button", class: "primary" }, "Create the home note");
    const error = h("p", { class: "error", role: "alert" });
    create.addEventListener("click", async () => {
      create.disabled = true;
      error.textContent = "";
      try {
        const { version, modified } = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: HOME_CONTENT, base: null });
        if (closed) return;
        note = { content: HOME_CONTENT, version, modified };
        void keepNote(path, note, true);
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
        h("p", {}, "There is no home note. Markling shows ", h("code", {}, `${HOME_PATH}.md`), ", at the top of the notes folder, here."),
        h("p", {}, "Create it with the recently changed notes and the tags? You can edit it afterwards."),
        error,
        create,
      ),
    );
  }

  /** Unsaved edits from an earlier visit (the app was closed before they were saved). */
  function offerDraft(draft: Draft): void {
    const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(draft.updated);
    message(`This device has changes to this note from ${when} that were not saved.`, [
      [
        "Restore them",
        () => {
          banner.replaceChildren();
          // Same version as on the server: saving them is safe. Otherwise the save reports a conflict.
          const sameBase = draft.base === (note?.version ?? null);
          void edit(draft.content, draft.base, sameBase ? (note?.content ?? null) : null);
        },
      ],
      [
        "Discard",
        () => {
          drafts.remove(path);
          banner.replaceChildren();
          if (!note) void edit(blank, null, blank);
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
    article.querySelectorAll<HTMLInputElement>(".task-checkbox").forEach((b) => (b.disabled = false));
    fillWidgets(article, widgetOptions);
    body.querySelector(".note-footer")?.replaceWith(noteFooter(true));
  }

  /**
   * View mode. `kept`: the copy kept on this device, while the server is asked (drawKept): read
   * only, its widgets' last results without fetching, no backlinks yet.
   */
  function showView(kept = false): void {
    if (kept) action.hidden = true;
    else setAction("edit");
    render ??= createRenderer();
    const article = h("article", { class: "markdown" });
    // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
    article.innerHTML = render(note!.content, { path, notes, files: filePaths });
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
    addCopyButtons(article);
    zoomableImages(article);
    renderMathWhenOn(article);
    drawIcons(article);
    if (article.querySelector("pre > code[class*='language-']")) {
      import("./code-highlight").then(
        (m) => m.highlightCodeBlocks(article),
        () => {}, // Offline: code stays plain.
      );
      drawDiagramsWhenOn(article);
    }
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
    if ((!editor && !note) || document.querySelector(".rename-dialog")) return;
    const current = note;
    // The name has the focus on opening (`autofocus`: showModal would focus × in the title row).
    const nameInput = h("input", { type: "text", name: "name", value: name, required: true, autofocus: true, spellcheck: "false", autocapitalize: "sentences", enterkeyhint: "done" });
    const folderInput = h("input", {
      type: "text",
      name: "folder",
      value: folder,
      placeholder: "top of the notes folder",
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
    const submit = h("button", { type: "submit", class: "primary" }, "Rename");
    // Rename and Cancel only once the name or folder is changed (× closes it as it is).
    const cancel = h("button", { type: "button", onclick: () => dialog.close() }, "Cancel");
    const changed = enableWhenChanged([{ input: nameInput }, { input: folderInput, normalize: () => typedFolder() }], [submit, cancel]);
    const dialog = h(
      "dialog",
      { class: "dialog rename-dialog", "aria-labelledby": "rename-title" },
      h(
        "form",
        { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void rename()) },
        dialogHead("rename-title", "Rename, move or delete", () => dialog.close()),
        field("Name", nameInput),
        field("Folder", folderInput),
        along,
        // Its earlier versions (Requirements: 47), only for a note saved already: a row of its
        // own, as the action row on a phone has room for the bin, Cancel and Rename only.
        current &&
          h(
            "a",
            { href: historyUrl(path), "data-nav": true, class: "dialog-link", onclick: () => dialog.close() },
            icon(HISTORY_ICON),
            h("span", { class: "dialog-link-text" }, "History"),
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
              "aria-label": "Delete note…",
              title: "Delete note…",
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
      if (!newName) return void (error.textContent = "The name cannot be empty.");
      if (newName.includes("/")) return void (error.textContent = "A name cannot contain /: to move the note, change its folder.");
      if (newName.startsWith(".") || newFolder.split("/").some((s) => s.startsWith("."))) {
        return void (error.textContent = "Names starting with a dot are hidden from Markling.");
      }
      const to = newFolder ? `${newFolder}/${newName}` : newName;
      if (to === path) return void dialog.close();
      submit.disabled = true;
      error.textContent = "";
      // While editing: the version the editor saved last, once everything typed is saved.
      const base = editor ? await savedVersion() : current!.version;
      if (base === undefined) {
        changed();
        return void (error.textContent = "The latest changes are not saved yet, so the note cannot be renamed. Try again once they are.");
      }
      const fresh = !discardButton.hidden;
      if (base === null) {
        // A new note not created yet: nothing to rename on the server, only where it will be.
        if (notes.some((p) => p.toLowerCase() === to.toLowerCase())) {
          changed();
          return void (error.textContent = takenMessage(notes.find((p) => p.toLowerCase() === to.toLowerCase())!));
        }
        dialog.close();
        closeEditor();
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
        const what =
          (noteFolder(result.path) === folder ? "Renamed" : noteName(result.path) === name ? "Moved" : "Renamed and moved") +
          (m ? ` with ${m} ${m === 1 ? "attachment" : "attachments"}` : "");
        showToast(n ? `${what}. Links updated in ${n} ${n === 1 ? "note" : "notes"}.` : `${what}. No other note linked to it.`);
        dialog.close();
        if (editor) {
          // Everything was saved: the editor opens again on the note as it is now.
          const cursor = editor.cursor();
          closeEditor();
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
              ? "This note was changed somewhere else. Close this, open the note again and retry."
              : code === "invalid_name"
                ? "Markling cannot use that name."
                : errorMessage(err);
      }
    }

    suggestFolders(folderInput, folderOptions(notes));
    content.append(dialog);
    dialog.showModal();
    nameInput.focus();
    nameInput.select();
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
          h("span", { class: "dialog-link-text" }, "History"),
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
    const submit = h("button", { type: "button", class: "danger", onclick: () => void remove() }, "Delete");
    const where = folder ? ` in ${folder}` : "";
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
      h("h2", { id: "delete-title" }, "Delete this note?"),
      h(
        "div",
        { id: "delete-text" },
        h("p", {}, `"${name}"${where} will be moved to the bin.`),
        linking > 0 &&
          h(
            "p",
            {},
            `${linking} ${linking === 1 ? "note links" : "notes link"} to it. ${linking === 1 ? "Its link" : "Their links"} will show as missing.`,
          ),
        drafts.get(path) && h("p", {}, "The unsaved changes this device kept for it are deleted too."),
      ),
      extra,
      error,
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"),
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
            closeEditor();
            dialog.close();
            showToast(`Deleted "${name}"${where}.`);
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
        closeEditor();
        drafts.remove(path);
        void forgetNote(path);
        dialog.close();
        const d = result.deleted?.length ?? 0;
        const k = result.kept?.length ?? 0;
        showToast(
          `Deleted "${name}"${where}${d ? ` and ${d} ${d === 1 ? "attachment" : "attachments"}` : ""}.` +
            (k ? ` ${k} ${k === 1 ? "attachment was" : "attachments were"} kept: another note uses ${k === 1 ? "it" : "them"} now.` : ""),
          result.bin ? { action: { label: "Undo", run: () => void undoDelete(result.bin!) } } : {},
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
            ? "This note was changed somewhere else, so it was not deleted. Close this, open the note again and check."
            : code === "not_found"
              ? "This note is no longer there: it was deleted or moved somewhere else."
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
      showToast(restoreError(err), { action: { label: "Bin", href: "/settings/bin" } });
    }
  }

  /**
   * A link to a note that was deleted (in the bin) or removed outside Markling (its history
   * kept): offers it back, a new note in its place, or its history (Requirements: 47). False when
   * there is nothing to offer (offline too): the new note opens as before.
   */
  async function offerDeleted(start: () => void): Promise<boolean> {
    const found = await api<{ id?: string; orphan?: boolean }>("GET", `/api/bin/find?path=${enc}`).catch(() => null);
    if (closed || !found) return false;
    action.hidden = true;
    const restore = h("button", { type: "button", class: "primary" }, "Restore");
    const create = h("button", { type: "button" }, "Create a new note");
    const problem = h("p", { class: "error", role: "alert" });
    restore.addEventListener("click", async () => {
      restore.disabled = true;
      problem.textContent = "";
      try {
        if (found.orphan) {
          const restored = await restoreOrphan(path);
          showToast(`Restored "${noteName(restored)}".`);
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
        h("p", {}, found.orphan ? `"${name}" was removed outside Markling. Its history is kept.` : `"${name}" is in the bin.`),
        h(
          "div",
          { class: "deleted-actions" },
          restore,
          create,
          h("a", { href: historyUrl(path, found.id), "data-nav": true }, found.orphan ? "Open its history" : "Open in the bin"),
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
   * at the top of the notes folder, Size in words), then "Linked from" with the notes linking to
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
      const text = lastChangedText(when);
      const space = text.lastIndexOf(" ");
      fields.append(
        field(
          "changed",
          CLOCK_ICON,
          "Changed",
          h(
            "time",
            { datetime: when.toISOString() },
            text.slice(0, space + 1),
            // The seconds are left out while folded.
            h("span", { class: "note-field-clock" }, text.slice(space + 1, -3), h("span", { class: "note-field-seconds" }, text.slice(-3))),
          ),
        ),
      );
    }
    if (folder) fields.append(field("folder", FOLDER_ICON, "Folder", folderPath(folder)));
    fields.append(field("size", SIZE_ICON, "Size", count(words, "word")));

    const open = readCookie(FOOTER_COOKIE) !== "folded";
    const toggle = h(
      "button",
      { type: "button", class: "note-footer-toggle", "aria-expanded": String(open), "aria-label": "Details", title: "Details" },
      foldChevron(),
    );
    // Its first row is the fold's row (fold.ts): a click anywhere on it but a folder's link
    // opens or folds the footer; the chevron's button is the control for the keyboard.
    const head = h("div", { class: "note-footer-head fold-row" }, fields, toggle);
    const footer = h("footer", { class: `note-footer${open ? "" : " folded"}`, "aria-label": "About this note" }, head);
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
        "Search",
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
      footer.append(group("Linked from", backlinks.length, "to", h("ul", { class: "item-list" }, ...items)));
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
          "Links to",
          chips.length,
          "from",
          h(
            "ul",
            { class: "note-chips" },
            ...shown.map((c) => h("li", {}, h("a", { href: c.href, "data-nav": true, title: c.title }, icon(c.svg), h("span", {}, c.name)))),
            ...(more > 0 ? [h("li", {}, h("a", { href: `/search?q=${encodeURIComponent(linkSearch("from", path))}`, "data-nav": true, class: "note-chips-more" }, `+${more} more`))] : []),
          ),
        ),
      );
    }
    return footer;
  }

  /** Query widgets in view mode. A task ticked in one may be in this very note: show it as saved. */
  /** Fix… on a widget showing an error: the editor opens at its block, with the Widget dialog. */
  let fixLine: number | null = null;
  /** Renamed while editing: where the cursor was, to put it back there (showRenameDialog). */
  let resumeAt: { line: number; column: number } | null = null;
  const widgetOptions = {
    path,
    onNoteChanged: (changed: string) => void (changed === path && reloadNote()),
    onFix: (line: number) => {
      // As tapping Edit: only in view mode, once the note is loaded (not its kept copy alone).
      if (editor || action.hidden || action.getAttribute("aria-label") !== "Edit") return;
      fixLine = line;
      action.click();
    },
    onListOp: (el: HTMLElement, block: number, op: ListOp) => changeList(el, block, op),
  };

  /** Changes to list blocks sent and not answered yet, sent one after the other (changeList). */
  let listQueue: Promise<void> = Promise.resolve();
  let listPending = 0;
  /** The note as the server last had it, before the changes being sent; null when none are. */
  let listConfirmed: Note | null = null;
  /** Whether a change in the current run failed: the note goes back to listConfirmed. */
  let listFailed: unknown = null;
  /** Names this view's list changes, so a run of them makes one version in the history. */
  const listEditId = "list-" + Math.random().toString(36).slice(2, 12);

  /**
   * A change to a list block from view mode (Requirements: 49): made at once on the note shown,
   * the list drawn again in place (a ticked item moves at once; the add field keeps the focus),
   * then sent to the server, which makes it on the file as it is then (list-block.ts). Changes are
   * sent in order; once all are answered, a note the server has otherwise (changed elsewhere
   * meanwhile) is drawn again, and a failed run puts the note back as the server has it, with why.
   * Null (nothing done) while editing or before the server has answered for the note.
   */
  function changeList(el: HTMLElement, block: number, op: ListOp): ListOpResult | null {
    if (!note || editor || closed || provisional !== null) return null;
    listParser ??= createParser();
    const before = note.content;
    const result = applyListOp(listParser, before, block, op);
    if (!result.ok) {
      void reloadNote();
      return null;
    }
    if (result.content === before) return result;
    listConfirmed ??= note;
    note = { ...note, content: result.content };
    redrawList(el, block, before, result.content);
    listPending++;
    listQueue = listQueue.then(async () => {
      try {
        const saved = await api<{ content: string; version: string; modified: number }>("POST", `/api/note/list?path=${enc}`, { block, edit: listEditId, ...op });
        if (--listPending > 0 || listFailed) return finishList();
        const shown = note!.content;
        note = { content: saved.content, version: saved.version, modified: saved.modified };
        listConfirmed = null;
        void keepNote(path, note, false);
        // Changed elsewhere too: the note as the server has it.
        if (saved.content !== shown && !editor && !closed) redraw();
      } catch (err) {
        listPending--;
        listFailed ??= err;
        finishList();
      }
    });
    return result;
  }

  /** At the end of a run of list changes where one failed: the note as the server has it, and why. */
  function finishList(): void {
    if (listPending > 0 || !listFailed) return;
    const err = listFailed;
    listFailed = null;
    if (listConfirmed) note = listConfirmed;
    listConfirmed = null;
    if (!editor && !closed) redraw();
    if (err instanceof ApiError && (err.status === 409 || err.status === 404)) showToast("The list changed somewhere else: here it is as it is now.");
    else message(`The list could not be saved: ${errorMessage(err)}`, [], "error");
    // Changes sent after the one that failed may have been made: the note as the server has it.
    void reloadNote();
  }

  /** The note drawn again where the reader is. */
  function redraw(): void {
    const y = window.scrollY;
    showView();
    window.scrollTo(0, y);
  }

  /**
   * A list block drawn again after a change, in place, and the source lines of what follows it
   * in the note moved by the lines it gained or lost, so ticking a task below it, or a link to a
   * line, still finds the right line.
   */
  function redrawList(el: HTMLElement, block: number, before: string, after: string): void {
    const token = listBlocks(listParser!.parse(after, {}))[block];
    if (!token) return redraw();
    el.dataset.query = token.content;
    const delta = after.split("\n").length - before.split("\n").length;
    const from = Number(el.dataset.line);
    const article = el.closest("article");
    if (delta && article) {
      for (const node of article.querySelectorAll<HTMLElement>("[data-line]")) {
        const line = Number(node.dataset.line);
        if (Number.isInteger(line) && line > from) node.dataset.line = String(line + delta);
      }
    }
    drawListWidget(el, widgetOptions);
  }

  /**
   * Shows the note's latest version where the reader is, after a task in it was ticked from a
   * widget. Not while editing: the editor has its own copy, and saves report any conflict.
   */
  async function reloadNote(): Promise<void> {
    if (editor || closed) return;
    try {
      const latest = await api<Note>("GET", `/api/note?path=${enc}`);
      void keepNote(path, latest, false);
      if (editor || closed) return;
      const y = window.scrollY;
      note = latest;
      showView();
      window.scrollTo(0, y);
    } catch {
      // The note stays as shown; the next visit loads it.
    }
  }

  /** Checks or unchecks a task in view mode and saves the note (Requirements: 11). */
  async function toggleTask(article: HTMLElement, box: HTMLInputElement): Promise<void> {
    // After the list changes on their way (changeList), so the save starts from their version.
    if (listPending > 0) await listQueue;
    const next = note && setTask(note.content, Number(box.dataset.line), box.checked, localDate(new Date()));
    if (!note || next === null) {
      box.checked = !box.checked;
      return;
    }
    const boxes = [...article.querySelectorAll<HTMLInputElement>(".task-checkbox")];
    boxes.forEach((b) => (b.disabled = true));
    try {
      const { version, modified } = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: next, base: note.version });
      // In progress or cancelled before: drawn differently, so drawn again (as for a done date).
      const boxOnly = !box.dataset.state && next === setTask(note.content, Number(box.dataset.line), box.checked);
      note = { content: next, version, modified };
      void keepNote(path, note, false);
      if (boxOnly) {
        // The note's own widgets may list this task: show them as saved (the index already is).
        fillWidgets(article, widgetOptions);
        boxes.forEach((b) => (b.disabled = false));
      } else {
        // A done date was added or removed, or the state was drawn differently: draw the note again, where it was.
        const y = window.scrollY;
        showView();
        window.scrollTo(0, y);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        message("This note was changed somewhere else. Here is the latest version; check the task again if needed.");
        await load();
      } else {
        box.checked = !box.checked;
        boxes.forEach((b) => (b.disabled = false));
        message(errorMessage(err), [], "error");
      }
    }
  }

  const save: SaveFn = async (text, base, keepalive) => {
    try {
      // `edit`: this editor's saves within history.interval make one version (Requirements: 47).
      const saved = await api<{ version: string; modified?: number }>("PUT", `/api/note?path=${enc}`, { content: text, base, edit: editId }, { keepalive });
      lastSaved = saved.modified ?? Date.now();
      void keepNote(path, { content: text, version: saved.version, modified: saved.modified }, false);
      return saved;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const data = err.data as { version?: string | null; content?: string | null };
        throw new ConflictError({ version: data.version ?? null, content: data.content ?? null });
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
      showToast(accuracy === undefined ? "Finding your location…" : `Finding your location, ±${Math.round(accuracy)} m so far…`, {
        duration: null,
        action:
          accuracy === undefined
            ? { label: "Cancel", run: () => locating?.cancel() }
            : { label: `Use\n±${Math.round(accuracy)} m`, run: () => locating?.use() },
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
            ? `Location added, but only to within ${Math.round(accuracy)} m`
            : `Location added (±${Math.round(accuracy)} m)`,
        );
      } else if ("error" in result) {
        showToast(
          result.error === "denied"
            ? "Markling may not use this device's location: allow it in the browser's settings for this site."
            : "Could not find this device's location. Check that location is on, or try again outdoors.",
          { duration: null },
        );
      } else progress.dismiss();
      at.release();
    });
  }

  function attachFiles(dropped: File[], at: Insertion): void {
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
        const count = files.length > 1 ? ` (${i + 1} of ${files.length})` : "";
        uploadsBanner.replaceChildren();
        progress = showToast(`Attaching "${file.name}"${count}…`, { duration: null });
        try {
          const query = `note=${encodeURIComponent(path)}&name=${encodeURIComponent(file.name)}`;
          // The server says where it went: `Attachments/`, or the folder of that name already there.
          const { path: attached, name: saved } = await api<{ path: string; name: string }>("POST", `/api/attachment?${query}`, file);
          if (!filePaths.includes(attached)) filePaths = [...filePaths, attached];
          at.insert(attachmentMarkdown(saved, noteName(noteFolder(attached))), isImageName(saved));
        } catch (err) {
          failed.push(`"${file.name}": ${errorMessage(err)}`);
        }
      }
      done();
      progress?.dismiss();
      uploadsBanner.replaceChildren(
        ...(failed.length
          ? [
              h(
                "div",
                { class: "banner error", role: "alert" },
                h("p", {}, failed.length === 1 ? `Could not attach ${failed[0]}` : "Could not attach:"),
                failed.length > 1 && h("ul", {}, ...failed.map((f) => h("li", {}, f))),
                h("div", { class: "banner-actions" }, h("button", { type: "button", onclick: () => uploadsBanner.replaceChildren() }, "OK")),
              ),
            ]
          : []),
      );
    })();
    uploads.add(job);
    void job.finally(() => uploads.delete(job));
  }

  /** `fresh`: a new note, which Discard deletes (a note that does not exist yet is always one). */
  async function edit(text: string, base: string | null, saved: string | null, fresh = base === null): Promise<void> {
    if (editor) return;
    editId = Math.random().toString(36).slice(2, 12);
    // Where the reader was, to open the editor there (before the note is replaced), or the
    // widget whose Fix… was tapped.
    const fix = fixLine;
    fixLine = null;
    const resume = resumeAt;
    resumeAt = null;
    const line = fix ?? (fresh ? null : lineInView());
    setBody(h("p", { class: "muted" }, "Loading the editor…"));
    let createEditor: typeof import("./editor").createEditor;
    try {
      ({ createEditor } = await import("./editor"));
    } catch (err) {
      setBody(h("p", { class: "error" }, errorMessage(err)));
      return;
    }
    if (closed) return;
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
    });
    // The toolbar first: it gives the editor the place of its Find bar.
    toolbar = formattingToolbar(content.closest(".shell") ?? document.body, (action) => editor?.run(action));
    editor = createEditor(host, text, (changed) => {
      saver!.change(changed);
      toc?.refresh();
    }, {
      onFiles: attachFiles,
      onLocate: insertLocation,
      onHistory: (undo, redo) => toolbar?.setHistory(undo, redo),
      onTable: (table) => toolbar?.setTable(table),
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
    // A restored draft, or edits whose base is unknown: save them now (or find the conflict).
    if (saved !== text) saver.change(text);
    // A new note: write after what its template put there (the heading), not before it.
    // Otherwise the cursor goes to the line that was at the top in view mode. On touch screens the
    // note scrolls in its own box under the top bar; elsewhere the page scrolls under it.
    if (resume) editor.focusCursor(resume);
    else if (line === null) editor.focus(fresh);
    else editor.focusLine(line, (matchMedia("(pointer: coarse)").matches ? 0 : topBarBottom()) + 8);
    if (fix !== null) editor.configureWidget(fix);
  }

  /** The dialog shown when Done cannot save; closed by itself if a retry saves meanwhile. */
  let unsavedDialog: HTMLDialogElement | null = null;

  /** The save state, on the Done button: a dot while saving, a short label when not saved. */
  function showState(state: SaveState): void {
    const label = STATUS_LABEL[state];
    action.dataset.state = state;
    action.replaceChildren(...(label ? [h("span", { class: "save-label" }, label)] : []), icon(DONE_ICON));
    action.title = state === "saved" ? "Done" : `Done. ${STATUS[state]}`;
    action.setAttribute("aria-label", action.title);
    status.textContent = state === "pending" ? "" : STATUS[state];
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
      h("h2", { id: "unsaved-title" }, offline ? "Can't reach the server" : "Can't save this note"),
      h(
        "p",
        { id: "unsaved-text" },
        offline
          ? "Your changes are kept on this device. While the note stays open, they are saved as soon as the server is back."
          : "The server did not accept the changes. They are kept on this device.",
      ),
      h("p", {}, "If you leave, Markling offers to restore them the next time you open this note."),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", onclick: () => (dialog.close(), leave()) }, "Leave"),
        h("button", { type: "button", class: "primary", autofocus: true, onclick: () => dialog.close() }, "Keep editing"),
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

  function showConflict(other: Conflict): void {
    const keepMine: [string, () => void] = [
      "Keep my version",
      () => {
        banner.replaceChildren();
        void saver?.overwrite(other.version);
      },
    ];
    if (other.content === null || other.version === null) {
      message("This note was deleted somewhere else while you were editing it.", [
        keepMine,
        [
          "Discard mine",
          () => {
            drafts.remove(path);
            history.back();
          },
        ],
      ]);
      return;
    }
    message("This note was changed somewhere else while you were editing it. Your version is kept on this device.", [
      keepMine,
      [
        "Use the other version",
        () => {
          banner.replaceChildren();
          saver?.takeOther(other.version!, other.content!);
          editor?.setContent(other.content!);
        },
      ],
    ]);
  }

  /** Leaves edit mode once everything is saved. */
  async function done(): Promise<void> {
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
    closeEditor();
    if (version === null) {
      // A new note left without typing anything: it was never created.
      setAction("edit");
      setBody(h("p", { class: "muted" }, "This note does not exist yet."));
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
    return [...article.querySelectorAll<HTMLElement>("[data-line]")]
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
    closeEditor();
    banner.replaceChildren();
    forgetTargetLine();
    if (note) showView();
    else {
      setAction("edit");
      setBody(h("p", { class: "muted" }, "This note does not exist yet."));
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
      h("h2", { id: "discard-title" }, "Discard this note?"),
      h("p", { id: "discard-text" }, `"${name}" and what you wrote in it are deleted. This cannot be undone.`),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Keep editing"),
        h("button", { type: "button", class: "danger", onclick: () => (dialog.close(), void discard()) }, "Discard"),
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
              ? "This note was changed somewhere else, so it was not discarded."
              : `The note could not be discarded: ${errorMessage(err)}`,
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
    closeEditor();
    ctx.back();
  }

  function closeEditor(): void {
    content.closest(".shell")?.classList.remove("is-editing");
    discardButton.hidden = true;
    discardButton.disabled = false;
    window.removeEventListener("online", onOnline);
    locating?.cancel();
    saver?.dispose();
    editor?.destroy();
    toolbar?.destroy();
    editor = null;
    saver = null;
    toolbar = null;
  }

  // --- Changes made elsewhere (Requirements: 6) -------------------------------------------------

  /** A check is on its way. */
  let checking = false;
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

  /**
   * Shows the other version `version` by itself once the page has been idle for a while, if it
   * is still the one reported and nothing here is unsaved, nor open over the note (a dialog).
   * Touching the page meanwhile only puts it off.
   */
  function showWhenIdle(version: string): void {
    clearTimeout(idleTimer);
    const s = saver;
    idleTimer = setTimeout(
      () => {
        if (closed || noticed !== version || saver !== s) return;
        if (Date.now() - lastActive < IDLE_MS || document.visibilityState !== "visible" || document.querySelector("dialog[open]")) {
          return showWhenIdle(version);
        }
        if (s && (s.busy || !s.isSaved)) return; // Typed meanwhile: the banner stays, with its choice.
        void showLatest().then(() => {
          const shown = saver ? saver.version : note?.version;
          if (!closed && shown === version) showToast("Updated to the version changed somewhere else.");
        });
      },
      Math.max(0, lastActive + IDLE_MS - Date.now()),
    );
  }

  /**
   * Asks the server for the note's version and compares it with the one shown or edited here.
   * When it changed, says so and offers to show it, and shows it by itself once the page has
   * been idle for a while (at once, when it already is); while editing with unsaved changes,
   * reports the conflict at once and saving pauses, and nothing is replaced by itself. Not
   * while hidden or offline, while a save is on its way, or for a note that does not exist yet
   * and is not being edited.
   */
  async function checkForChanges(): Promise<void> {
    const s = saver;
    if (closed || checking || document.visibilityState !== "visible" || navigator.onLine === false) return;
    // List changes on their way: the version known is about to change.
    if (s ? s.busy || s.current === "conflict" : !note || listPending > 0) return;
    const known = s ? s.version : note!.version;
    checking = true;
    let version: string | null;
    try {
      version = await api<{ version: string }>("GET", `/api/note/version?path=${enc}`).then(
        (r) => r.version,
        (err) => {
          if (err instanceof ApiError && err.status === 404) return null;
          throw err;
        },
      );
    } catch {
      return; // Offline or unreachable: the next check tries again.
    } finally {
      checking = false;
    }
    // Saved, edited or reloaded here meanwhile: this answer may be about an older state.
    if (closed || saver !== s || (s ? s.busy || s.version !== known : note?.version !== known || listPending > 0)) return;
    if (version === known || version === noticed) return;
    noticed = version;
    if (s && !s.isSaved) {
      // Unsaved edits: the conflict, as a save would find it, with the other version's text.
      const other = version === null ? null : await api<Note>("GET", `/api/note?path=${enc}`).catch(() => undefined);
      if (other === undefined) return void (noticed = undefined); // Try again at the next check.
      if (saver === s) s.reportConflict(other ? { version: other.version, content: other.content } : { version: null, content: null });
      return;
    }
    if (version === null) {
      // Deleted: while editing, as a conflict (keep mine creates it again); in view mode, a notice.
      if (s) s.reportConflict({ version: null, content: null });
      else message("This note was deleted somewhere else. What is shown here is the last version this device saw.");
      return;
    }
    message("This note was changed somewhere else.", [["Show the latest", () => void showLatest()]]);
    showWhenIdle(version);
  }

  /** Shows the latest version: in view mode, or in the editor when nothing here is unsaved. */
  async function showLatest(): Promise<void> {
    clearTimeout(idleTimer);
    banner.replaceChildren();
    noticed = undefined;
    const s = saver;
    if (!s) return reloadNote();
    const latest = await api<Note>("GET", `/api/note?path=${enc}`).catch(() => null);
    if (!latest || saver !== s) return;
    // Typed meanwhile: the conflict, with the choice of versions.
    if (!s.isSaved) return s.reportConflict({ version: latest.version, content: latest.content });
    s.takeOther(latest.version, latest.content);
    editor?.setContent(latest.content);
  }

  /**
   * Back in the foreground: check the note, and refresh its widgets (their results may have
   * changed meanwhile; the note itself is not replaced).
   */
  const refreshWidgets = () => {
    const article = editor ? null : body.querySelector<HTMLElement>("article");
    if (article) fillWidgets(article, widgetOptions);
  };
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    void checkForChanges();
    refreshWidgets();
  };
  // Back online: results may have changed while away, and a refresh may have failed meanwhile.
  const onBackOnline = () => {
    void checkForChanges();
    refreshWidgets();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onBackOnline);
  const checkTimer = setInterval(() => void checkForChanges(), CHECK_MS);

  void load();

  return {
    title: name,
    content,
    actions: [status, discardButton, action],
    // Home stays where it is: no rename, move or delete, only its history.
    onTitle: isHome ? { label: "History", run: showHomeDialog } : { label: "Rename, move or delete", run: showRenameDialog },
    onHide: () => void saver?.flush(true),
    edit() {
      // As tapping Edit: only in view mode, once the note (or its starting text) is loaded.
      if (!editor && !action.hidden && action.getAttribute("aria-label") === "Edit") action.click();
    },
    dispose() {
      closed = true;
      clearInterval(checkTimer);
      clearTimeout(idleTimer);
      for (const type of activityEvents) document.removeEventListener(type, onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onBackOnline);
      if (saver) {
        const s = saver;
        void s.flush(true).finally(() => s.dispose());
      }
      window.removeEventListener("online", onOnline);
      locating?.cancel();
      editor?.destroy();
      toolbar?.destroy();
      toc?.destroy();
    },
  };
}

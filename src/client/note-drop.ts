/**
 * Markdown files dropped into the app become notes (Requirements: 29), and ZIP files can be
 * imported (Requirements: 39; import-view.ts asks, and in the editor offers Attach too). Dropped anywhere on a
 * page (view mode, Home, search…), or into the editor, or picked with the editor's attachment
 * button, a `.md` file is not attached: the "New note from file" dialog offers to create a note
 * with its text, named as the file, in the open note's folder. In the editor, Create is "Create
 * and link": the editor stays open and a wikilink to the new note goes where the file was
 * dropped; or the text can be inserted there instead. The note keeps the file's modification time.
 *
 * While files are dragged over a page (not over the editor, which attaches them), an outline
 * says what a drop does; a drop never makes the browser leave Helium Notes to open the file.
 */
import { formatSize } from "../shared/format";
import { joinList, t } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage, NetworkError } from "./api";
import { field, h } from "./dom";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { noteFolder, notePathFromUrl, noteUrl, shortestWikilink, NAME_CHARACTERS, noteNameAllowed } from "../shared/links";
import { HOME_PATH } from "../shared/home";
import { defaultNoteName } from "./new-note";
import { isZipFile, showZipDialog } from "./import-view";
import { showToast } from "./toast";
import type { NoteEntry, ViewContext } from "./views";

/** Largest note the server saves (MAX_NOTE_BYTES in server/notes.ts). */
const MAX_NOTE_BYTES = 5 * 1024 * 1024;

/** Whether a file is a note's: a Markdown file, `.md`. */
export function isNoteFile(file: File): boolean {
  return /\.md$/i.test(file.name);
}

/**
 * The note's name from the file's: without `.md`, with no `/` or `\` (a folder is chosen in the
 * dialog), none of the characters a name cannot contain (noteNameAllowed), no leading dots (hidden from Helium Notes) and no spaces at the ends. Empty when nothing
 * is left.
 */
export function noteNameFromFile(fileName: string): string {
  return fileName
    .normalize("NFC")
    .replace(/\.md$/i, "")
    .replace(/[/\\]/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    // Between letters or digits a dash (`10:30`), elsewhere nothing (`Garden: plan`).
    .replace(/(?<=[\p{L}\p{N}])[#[\]|<>:"?*]+(?=[\p{L}\p{N}])/gu, "-")
    .replace(/[#[\]|<>:"?*]/g, "")
    .replace(/^[\s.]+/, "")
    .trim();
}

/** The file's text as a note keeps it: without a byte order mark, with LF line endings. */
export function noteText(raw: string): string {
  return raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

/**
 * `name`, or with the first number that is free in `folder` (`Ideas 2`): `taken` holds the
 * notes' paths in lower case, as Helium Notes counts names differing only in case as the same.
 */
export function freeName(name: string, folder: string, taken: ReadonlySet<string>): string {
  const path = (n: string) => (folder ? `${folder}/${n}` : n).toLowerCase();
  if (!taken.has(path(name))) return name;
  for (let n = 2; ; n++) if (!taken.has(path(`${name} ${n}`))) return `${name} ${n}`;
}

interface DialogOptions {
  /** The folder offered at first: the open note's. */
  folder: string;
  /** In the editor: inserts the files' text where they were dropped, instead of creating notes. */
  insert?: (text: string) => void;
  /**
   * In the editor: the notes created are linked where the files were dropped, from the note
   * being edited (`from`), instead of being opened. `block`: one link per line, for several.
   */
  link?: { from: string; insert: (text: string, block: boolean) => void };
  /** Called once the dialog is closed, whatever was chosen. */
  onClose?: () => void;
}

/** One file of the dialog: its name field and the line under it (the name taken, an error). */
interface Row {
  file: File;
  input: HTMLInputElement;
  hint: HTMLElement;
  /** The name proposed, from the file and the folder; one typed by hand is left as it is. */
  proposed: string;
}

/**
 * The "New note from file" dialog: a name for each file (from the file's, numbered when a note
 * there has it), one folder for them all, Create, and, in the editor, Insert here. Files too
 * large for a note are named and left out.
 */
export function showNoteFromFileDialog(ctx: ViewContext, picked: File[], options: DialogOptions): void {
  const tooLarge = picked.filter((f) => f.size > MAX_NOTE_BYTES);
  const files = picked.filter((f) => f.size <= MAX_NOTE_BYTES);
  if (!files.length) {
    showToast(t("drop.tooLarge", { count: tooLarge.length, names: joinList(tooLarge.map((f) => t("delete.name", { name: f.name }))), size: formatSize(MAX_NOTE_BYTES) }));
    options.onClose?.();
    return;
  }

  let taken = new Set<string>();
  const folderInput = h("input", {
    type: "text",
    name: "folder",
    value: options.folder,
    placeholder: t("common.topFolder"),
    autocapitalize: "sentences",
    spellcheck: "false",
    enterkeyhint: "done",
    autocomplete: "off",
  });
  const folder = () => folderInput.value.trim().replace(/^\/+|\/+$/g, "");
  const now = new Date();
  const rows: Row[] = files.map((file) => {
    const fromFile = noteNameFromFile(file.name) || defaultNoteName(now);
    const input = h("input", { type: "text", name: "name", value: fromFile, required: true, spellcheck: "false", autocomplete: "off", enterkeyhint: "done" });
    const hint = h("p", { class: "field-hint" });
    const row: Row = { file, input, hint, proposed: fromFile };
    input.addEventListener("input", () => (hint.textContent = ""));
    return row;
  });

  /** Numbers the names a note in the folder (or an earlier file) already has, unless typed by hand. */
  function propose(): void {
    const used = new Set(taken);
    for (const row of rows) {
      const original = noteNameFromFile(row.file.name) || defaultNoteName(now);
      if (row.input.value !== row.proposed) {
        used.add((folder() ? `${folder()}/${row.input.value.trim()}` : row.input.value.trim()).toLowerCase());
        continue;
      }
      const name = freeName(original, folder(), used);
      used.add((folder() ? `${folder()}/${name}` : name).toLowerCase());
      row.proposed = name;
      row.input.value = name;
      row.hint.textContent = name === original ? "" : t("drop.taken", { name: original });
    }
  }
  folderInput.addEventListener("input", propose);

  const error = h("p", { class: "error", role: "alert" });
  const n = files.length;
  const submit = h(
    "button",
    { type: "submit", class: "primary" },
    options.link ? (n === 1 ? t("drop.createLink") : t("drop.createLinkN", { count: n })) : n === 1 ? t("templates.create") : t("drop.createN", { count: n }),
  );
  const insert = options.insert && h("button", { type: "button", onclick: () => void insertHere() }, t("drop.insertHere"));
  const single = files.length === 1;
  const dialog = h(
    "dialog",
    { class: "dialog new-note-dialog note-file-dialog", "aria-labelledby": "note-file-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void create()) },
      dialogHead("note-file-title", single ? t("drop.title") : t("drop.titleN", { count: files.length }), () => dialog.close()),
      h(
        "p",
        { class: "muted" },
        [
          single
            ? options.link
              ? t("drop.becomesLinked", { name: files[0]!.name })
              : t("drop.becomes", { name: files[0]!.name })
            : options.link
              ? t("drop.eachBecomesLinked")
              : t("drop.eachBecomes"),
          options.insert ? (single ? t("drop.orInsertIts") : t("drop.orInsertTheir")) : "",
        ]
          .filter(Boolean)
          .join(" "),
      ),
      ...rows.map((row) => h("div", {}, field(single ? t("rename.name") : row.file.name, row.input), row.hint)),
      field(t("rename.folder"), folderInput),
      tooLarge.length > 0 &&
        h("p", { class: "muted" }, t("drop.leftOut", { size: formatSize(MAX_NOTE_BYTES), names: joinList(tooLarge.map((f) => t("delete.name", { name: f.name }))) })),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), insert || null, submit),
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    options.onClose?.();
  });

  // The notes there, to tell which names are taken; without them the server still refuses one.
  const notes = api<{ notes: NoteEntry[] }>("GET", "/api/notes").then(({ notes }) => notes.map((n) => n.path));
  let known: string[] | null = null;
  suggestFolders(folderInput, notes.then(folderOptions));
  void notes.then(
    (paths) => {
      known = paths;
      taken = new Set(paths.map((p) => p.toLowerCase()));
      propose();
    },
    () => {},
  );

  const busy = (on: boolean) => {
    submit.disabled = on;
    if (insert) insert.disabled = on;
  };

  async function insertHere(): Promise<void> {
    busy(true);
    try {
      const texts = await Promise.all(files.map(async (f) => noteText(await f.text()).replace(/\n+$/, "")));
      options.insert!(texts.join("\n\n"));
      dialog.close();
    } catch (err) {
      busy(false);
      error.textContent = t("drop.unreadable", { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The notes created so far: kept when one fails, so pressing again links them all. */
  const created: string[] = [];

  async function create(): Promise<void> {
    error.textContent = "";
    const where = folder();
    if (where.split("/").some((s) => s.startsWith("."))) return void (error.textContent = t("rename.dotName"));
    for (const row of rows) {
      const name = row.input.value.trim();
      const problem = !name
        ? t("rename.emptyName")
        : name.includes("/")
          ? t("drop.slashInName")
          : name.startsWith(".")
            ? t("rename.dotName")
            : !noteNameAllowed(name)
              ? t("rename.nameCharacters", { characters: NAME_CHARACTERS })
              : null;
      if (problem) {
        row.hint.textContent = problem;
        row.input.focus();
        return;
      }
    }
    busy(true);
    try {
      for (const row of [...rows]) {
        const content = noteText(await row.file.text());
        let name = row.input.value.trim();
        // Taken meanwhile (or in another case the list missed): the next free number.
        for (let attempt = 0; ; attempt++) {
          const path = where ? `${where}/${name}` : name;
          try {
            const saved = await api<{ path: string }>("PUT", `/api/note?path=${encodeURIComponent(path)}`, {
              content,
              base: null,
              modified: row.file.lastModified || undefined,
            });
            created.push(saved.path);
            break;
          } catch (err) {
            if (!(err instanceof ApiError && err.code === "conflict") || attempt > 20) throw err;
            taken.add(path.toLowerCase());
            name = freeName(row.input.value.trim(), where, taken);
          }
        }
        // Done: not created again if a later file fails and Create is pressed once more.
        rows.splice(rows.indexOf(row), 1);
        row.input.closest("div")?.remove();
      }
    } catch (err) {
      busy(false);
      const failed = rows[0]?.file.name ?? "";
      error.textContent =
        err instanceof NetworkError
          ? t("drop.offline")
          : err instanceof ApiError && err.code === "invalid_path"
            ? t("drop.invalidName", { name: failed })
            : err instanceof ApiError && err.code === "too_large"
              ? t("drop.tooLarge", { count: 1, names: t("delete.name", { name: failed }), size: formatSize(MAX_NOTE_BYTES) })
              : t("attach.failedFile", { name: failed, error: errorMessage(err) });
      if (created.length) showToast(t("drop.someCreated", { count: created.length }));
      return;
    }
    dialog.close();
    if (options.link) {
      // Each as its shortest link from the note being edited, as the link suggestions write it;
      // without the list of notes, the whole path, which always resolves.
      const all = known ? [...known, ...created] : null;
      const links = created.map((p) => `[[${all ? shortestWikilink(p, options.link!.from, all) : p}]]`);
      options.link.insert(links.join("\n"), links.length > 1);
      showToast(created.length === 1 ? t("drop.createdLinked", { name: created[0]! }) : t("drop.createdLinkedN", { count: created.length }));
    } else if (created.length === 1) ctx.navigate(noteUrl(created[0]!));
    else {
      const first = created[0]!;
      showToast(where ? t("drop.createdIn", { count: created.length, folder: where }) : t("drop.created", { count: created.length }), {
        action: { label: t("attachments.open"), run: () => ctx.navigate(noteUrl(first)) },
      });
    }
  }

  document.body.append(dialog);
  dialog.showModal();
  const first = rows[0]!.input;
  first.focus();
  first.select();
}

/**
 * Runs dialogs one after another (a drop of Markdown files and a ZIP file asks about each in
 * turn): each step gets the function that starts the next. `done` runs after the last.
 */
export function inTurn(steps: ((next: () => void) => void)[], done: () => void = () => {}): void {
  const run = (i: number) => (i < steps.length ? steps[i]!(() => run(i + 1)) : done());
  run(0);
}

/** Whether a drag carries files (not text or a link dragged within the page). */
function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

/** Over the editor, which attaches dropped files itself (and passes `.md` files here). */
function overEditor(event: DragEvent): boolean {
  return event.target instanceof Element && event.target.closest(".cm-editor") !== null;
}

/**
 * Catches files dragged over the app and dropped outside the editor: `.md` files open the
 * dialog, in the open note's folder (the top for Home and the other pages), and a ZIP file asks
 * whether to import it (import-view.ts), one after the other; other files are not attached from
 * here, and a toast says where they go. Only while `signedIn()`; a drop never makes
 * the browser open the file instead of the app.
 */
export function watchNoteDrops(ctx: ViewContext, signedIn: () => boolean): void {
  const overlay = h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, t("drop.overlay")));
  let depth = 0;
  const hide = () => {
    depth = 0;
    overlay.remove();
  };
  window.addEventListener("dragenter", (event) => {
    if (!carriesFiles(event)) return;
    depth++;
    if (signedIn() && !document.querySelector("dialog[open]") && !overlay.isConnected) document.body.append(overlay);
  });
  window.addEventListener("dragleave", () => {
    if (depth > 0 && --depth === 0) hide();
  });
  window.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    // The editor shows where the file goes; the outline would hide it.
    overlay.hidden = overEditor(event);
    if (event.defaultPrevented) return;
    event.preventDefault(); // Allows the drop here: otherwise the browser opens the file.
    if (event.dataTransfer) event.dataTransfer.dropEffect = signedIn() && !document.querySelector("dialog[open]") ? "copy" : "none";
  });
  window.addEventListener("dragend", hide);
  window.addEventListener("drop", (event) => {
    hide();
    if (!carriesFiles(event)) return;
    if (event.defaultPrevented) return; // Taken by the editor.
    event.preventDefault();
    if (!signedIn() || document.querySelector("dialog[open]")) return;
    const files = [...(event.dataTransfer?.files ?? [])];
    const notes = files.filter(isNoteFile);
    const zips = files.filter((f) => !isNoteFile(f) && isZipFile(f));
    if (notes.length + zips.length < files.length) {
      showToast(
        notes.length + zips.length
          ? t("drop.onlyMdZip")
          : t("drop.attachInEditor"),
      );
    }
    const open = notePathFromUrl(location.pathname);
    const folder = open && open !== HOME_PATH ? noteFolder(open) : "";
    inTurn([
      ...(notes.length ? [(next: () => void) => showNoteFromFileDialog(ctx, notes, { folder, onClose: next })] : []),
      ...zips.map((zip) => (next: () => void) => showZipDialog(zip, { onClose: next })),
    ]);
  });
}

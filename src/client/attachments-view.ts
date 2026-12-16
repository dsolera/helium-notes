/**
 * The attachment manager (Requirements: 30), at `/settings/attachments`: every file in the notes
 * folder that is not a note, with the notes using it. Filter by name, show only the unused ones,
 * sort by name, size or date. Missing lists the files notes link to that are not there, each with
 * links to those notes at the line of the link. A file opens a dialog with its preview, the notes using it, and
 * Rename (name and folder: the server moves it and updates the links to it) or Delete.
 * `?file=path` opens that file's dialog at once: search results and widgets link here.
 * `?show=all`, `?show=unused` or `?show=missing` opens on that list (All without it), and choosing a list
 * puts it there; the menu's Attachments row links to `?show=missing` while files are missing.
 */
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { enableWhenChanged, field, h } from "./dom";
import { count, suggestFolders, type FolderOption } from "./folder-suggest";
import { showToast } from "./toast";
import { restoreError, restoreFromBin, restoredText } from "./bin-restore";
import { BIN_ICON, icon } from "./header";
import { attachmentsFolderOf, attachmentUrl, fileUrl, isAttachmentsFolder, isImageName, noteFolder, noteUrl } from "../shared/links";
import type { NoteEntry, View } from "./views";

interface Attachment {
  path: string;
  name: string;
  folder: string;
  size: number;
  modified: number;
  usedIn: { path: string; name: string; folder: string }[];
}

/** A file notes link to that is not in the notes folder (search-index.ts, missingFiles). */
interface MissingFile {
  path: string;
  name: string;
  folder: string;
  usedIn: { path: string; name: string; folder: string; line: number }[];
}

type Sort = "name" | "size" | "modified";

/** What the list shows: every file, the unused ones, or the missing ones. */
type Mode = "all" | "unused" | "missing";

const SORTS: [Sort, string][] = [
  ["name", "By folder and name"],
  ["size", "Largest first"],
  ["modified", "Latest first"],
];

/** 1.2 MB, 340 KB, 12 bytes. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** The extension, for the tile of a file that is not shown as an image: PDF, TXT. */
function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : "FILE";
}

/** A small square: the image itself (loaded when scrolled to), or the file's extension. */
function tile(file: Attachment): HTMLElement {
  return isImageName(file.name)
    ? h("img", { class: "attachment-tile", src: fileUrl(file.path), alt: "", loading: "lazy", decoding: "async" })
    : h("span", { class: "attachment-tile attachment-ext", "aria-hidden": "true" }, extension(file.name));
}

export function attachmentsView(): View {
  const params = new URLSearchParams(location.search);
  let files: Attachment[] = [];
  let missing: MissingFile[] = [];
  let noteFolders: string[] = [];
  let mode: Mode = "all";
  let sort: Sort = "name";

  const banner = h("div", { class: "banners" });
  const filter = h("input", {
    type: "search",
    class: "search-input",
    placeholder: "Filter by name or folder",
    "aria-label": "Filter by name or folder",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const allButton = h("button", { type: "button", "aria-pressed": "true" }, "All");
  const unusedButton = h("button", { type: "button", "aria-pressed": "false" }, "Unused");
  const missingButton = h("button", { type: "button", "aria-pressed": "false" }, "Missing");
  const sortSelect = h("select", { class: "attachment-sort", "aria-label": "Sort" }, ...SORTS.map(([v, label]) => h("option", { value: v }, label)));
  const summary = h("p", { class: "search-status muted", role: "status" }, "Loading…");
  const list = h("ul", { class: "item-list attachment-list", "aria-label": "Attachments" });

  /** Which list the buttons show as chosen. */
  function markMode(value: Mode): void {
    mode = value;
    allButton.setAttribute("aria-pressed", String(value === "all"));
    unusedButton.setAttribute("aria-pressed", String(value === "unused"));
    missingButton.setAttribute("aria-pressed", String(value === "missing"));
    // Missing files have no size or date: they are listed by folder and name.
    sortSelect.hidden = value === "missing";
  }

  function setMode(value: Mode): void {
    markMode(value);
    // In the address, so a reload or a link keeps the list: `?show=all`, `unused` or `missing`.
    const url = new URL(location.href);
    url.searchParams.set("show", value);
    history.replaceState(history.state, "", url.pathname + url.search);
    show();
  }
  // Opened at a list: from the address, or the menu's Attachments row while files are missing.
  const initial = params.get("show");
  if (initial === "all" || initial === "unused" || initial === "missing") markMode(initial);
  allButton.addEventListener("click", () => setMode("all"));
  unusedButton.addEventListener("click", () => setMode("unused"));
  missingButton.addEventListener("click", () => setMode("missing"));
  filter.addEventListener("input", () => show());
  sortSelect.addEventListener("change", () => {
    sort = sortSelect.value as Sort;
    show();
  });

  /** A confirmation in a toast; an error in a banner above the list, until the next message. */
  function notice(text: string, kind: "notice" | "error" = "notice"): void {
    if (kind === "notice") {
      banner.replaceChildren();
      showToast(text);
      return;
    }
    banner.replaceChildren(h("div", { class: "banner error", role: "alert" }, h("p", {}, text)));
  }

  async function load(): Promise<void> {
    try {
      const [listed, notes] = await Promise.all([
        api<{ files: Attachment[]; missing: MissingFile[] }>("GET", "/api/attachments"),
        api<{ notes: NoteEntry[] }>("GET", "/api/notes").catch(() => ({ notes: [] as NoteEntry[] })),
      ]);
      files = listed.files;
      missing = listed.missing;
      noteFolders = [...new Set(notes.notes.map((n) => noteFolder(n.path)).filter(Boolean))];
    } catch (err) {
      summary.textContent = "";
      notice(errorMessage(err), "error");
      return;
    }
    show();
  }

  function show(): void {
    const unused = files.filter((f) => f.usedIn.length === 0);
    const words = filter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (f: { path: string }) => words.every((w) => f.path.toLowerCase().includes(w));
    unusedButton.textContent = `Unused (${unused.length})`;
    allButton.textContent = `All (${files.length})`;
    missingButton.textContent = `Missing (${missing.length})`;
    if (mode === "missing") return showMissing(missing.filter(matches));
    const shown = (mode === "unused" ? unused : files).filter(matches);
    const order: Record<Sort, (a: Attachment, b: Attachment) => number> = {
      name: (a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name),
      size: (a, b) => b.size - a.size || a.path.localeCompare(b.path),
      modified: (a, b) => b.modified - a.modified || a.path.localeCompare(b.path),
    };
    shown.sort(order[sort]);
    const total = (list: Attachment[]) => formatSize(list.reduce((sum, f) => sum + f.size, 0));
    summary.textContent = !files.length
      ? "No attachments yet. Files attached to notes, and any other file in the notes folder, show up here."
      : `${files.length} ${files.length === 1 ? "file" : "files"}, ${total(files)}` +
        (unused.length ? `. ${unused.length} unused, ${total(unused)}.` : ". Every file is used.");
    list.replaceChildren(
      ...shown.map((file) =>
        h(
          "li",
          {},
          h(
            "a",
            {
              href: attachmentUrl(file.path),
              class: "attachment-row",
              onclick: (e: MouseEvent) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                showFile(file);
              },
            },
            tile(file),
            h(
              "span",
              { class: "attachment-info" },
              h("span", { class: "item-head" }, h("span", { class: "item-name" }, file.name), file.folder && h("span", { class: "item-folder" }, file.folder)),
              h(
                "span",
                { class: "item-text" },
                `${formatSize(file.size)} · `,
                file.usedIn.length
                  ? `Used in ${file.usedIn.map((n) => n.name).join(", ")}`
                  : h("span", { class: "attachment-unused" }, "Unused"),
              ),
            ),
          ),
        ),
      ),
    );
    if (files.length && !shown.length) list.append(h("li", { class: "muted attachment-none" }, "No file matches."));
  }

  /**
   * The files notes link to that are not there: moved or deleted outside Markling, or a link
   * typed wrong. Each with the notes linking to it, opening at the line of the link, to fix it
   * there (or put the file back).
   */
  function showMissing(shown: MissingFile[]): void {
    const notes = new Set(missing.flatMap((f) => f.usedIn.map((n) => n.path))).size;
    summary.textContent = !missing.length
      ? "No missing files: every image and file linked from a note is there."
      : `${missing.length} missing ${missing.length === 1 ? "file" : "files"}, linked from ${notes} ${notes === 1 ? "note" : "notes"}. Open a note to fix its link, or put the file back.`;
    shown.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
    list.replaceChildren(
      ...shown.map((file) =>
        h(
          "li",
          {},
          h(
            "div",
            { class: "attachment-row attachment-missing" },
            h("span", { class: "attachment-tile attachment-ext", "aria-hidden": "true" }, "?"),
            h(
              "span",
              { class: "attachment-info" },
              h("span", { class: "item-head" }, h("span", { class: "item-name" }, file.name), file.folder && h("span", { class: "item-folder" }, file.folder)),
              // Each note a full-height touch target, side by side as long as they fit.
              h(
                "span",
                { class: "item-text attachment-links" },
                h("span", {}, "Linked from"),
                ...file.usedIn.map((n) => h("a", { href: `${noteUrl(n.path)}#L${n.line + 1}`, "data-nav": true, title: n.path }, n.name)),
              ),
            ),
          ),
        ),
      ),
    );
    if (missing.length && !shown.length) list.append(h("li", { class: "muted attachment-none" }, "No file matches."));
  }

  /** One file: preview, details, the notes using it, and Rename, move or delete. */
  function showFile(file: Attachment): void {
    if (document.querySelector(".attachment-dialog")) return;
    // The name has the focus on opening (`autofocus`: showModal would focus × in the title row).
    const name = h("input", { type: "text", name: "name", value: file.name, required: true, autofocus: true, spellcheck: "false", autocapitalize: "off", enterkeyhint: "done" });
    const folder = h("input", {
      type: "text",
      name: "folder",
      value: file.folder,
      placeholder: "top of the notes folder",
      autocapitalize: "sentences",
      spellcheck: "false",
      enterkeyhint: "done",
    });
    // The folders holding files, with how many, and `Attachments/` of every note folder that has
    // no attachments folder yet (one named `attachments` counts).
    const inFolder = new Map<string, number>();
    for (const f of files) if (f.folder) inFolder.set(f.folder, (inFolder.get(f.folder) ?? 0) + 1);
    const missing = ["", ...noteFolders]
      .filter((f) => ![...inFolder.keys()].some((k) => isAttachmentsFolder(k, f)))
      .map((f) => attachmentsFolderOf(f));
    const folders: FolderOption[] = [...new Set([...inFolder.keys(), ...missing])]
      .sort((a, b) => a.localeCompare(b))
      .map((f) => ({ folder: f, ...(inFolder.has(f) ? { detail: count(inFolder.get(f)!, "file") } : {}) }));
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "submit", class: "primary" }, "Rename");
    // Rename and Cancel only once the name or folder is changed (× closes it as it is).
    const cancel = h("button", { type: "button", onclick: () => dialog.close() }, "Cancel");
    const changed = enableWhenChanged([{ input: name }, { input: folder, normalize: (v) => v.trim().replace(/^\/+|\/+$/g, "") }], [submit, cancel]);
    const used = file.usedIn.length;
    const dialog = h(
      "dialog",
      { class: "dialog attachment-dialog", "aria-labelledby": "attachment-title" },
      h(
        "form",
        { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void rename()) },
        dialogHead("attachment-title", file.name, () => dialog.close()),
        isImageName(file.name) && h("img", { class: "attachment-preview", src: fileUrl(file.path), alt: file.name }),
        h(
          "p",
          { class: "muted attachment-details" },
          `${formatSize(file.size)}, changed ${dateFormat.format(file.modified)}. `,
          h("a", { href: fileUrl(file.path), target: "_blank", rel: "noopener" }, "Open"),
        ),
        used
          ? h(
              "div",
              { class: "attachment-used" },
              h("p", {}, `Used in ${used} ${used === 1 ? "note" : "notes"}:`),
              h(
                "ul",
                {},
                ...file.usedIn.map((n) =>
                  h(
                    "li",
                    {},
                    h("a", { href: noteUrl(n.path), "data-nav": true, onclick: () => dialog.close() }, n.name),
                    n.folder && h("span", { class: "item-folder" }, ` ${n.folder}`),
                  ),
                ),
              ),
            )
          : h("p", { class: "attachment-unused-note" }, "No note uses it."),
        field("Name", name),
        field("Folder", folder),
        error,
        h(
          "div",
          { class: "dialog-actions" },
          h(
            "button",
            {
              type: "button",
              class: "danger icon-only dialog-aside",
              "aria-label": "Delete file…",
              title: "Delete file…",
              onclick: () => (dialog.close(), confirmDelete(file)),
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
      const newName = name.value.trim();
      const newFolder = folder.value.trim().replace(/^\/+|\/+$/g, "");
      if (!newName) return void (error.textContent = "The name cannot be empty.");
      if (newName.includes("/")) return void (error.textContent = "A name cannot contain /: to move the file, change its folder.");
      if (newName.startsWith(".") || newFolder.split("/").some((s) => s.startsWith("."))) {
        return void (error.textContent = "Names starting with a dot are hidden from Markling.");
      }
      if (/\.md$/i.test(newName)) return void (error.textContent = "A .md file would become a note: choose another extension.");
      const to = newFolder ? `${newFolder}/${newName}` : newName;
      if (to === file.path) return void dialog.close();
      submit.disabled = true;
      error.textContent = "";
      try {
        const result = await api<{ path: string; updated: string[] }>("POST", "/api/attachment/rename", { path: file.path, to });
        dialog.close();
        const n = result.updated.length;
        const what = noteFolder(result.path) === file.folder ? "Renamed" : newName === file.name ? "Moved" : "Renamed and moved";
        notice(n ? `${what} "${file.name}". Links updated in ${n} ${n === 1 ? "note" : "notes"}.` : `${what} "${file.name}".`);
        await load();
      } catch (err) {
        changed();
        const code = err instanceof ApiError ? err.code : null;
        error.textContent =
          code === "exists"
            ? `There is already a file called "${newName}" ${newFolder ? `in ${newFolder}` : "at the top of the notes folder"}.`
            : code === "invalid_name"
              ? 'Markling cannot use that name. Avoid < > : " | ? * and names starting with a dot.'
              : code === "not_found"
                ? "This file is no longer there: it was deleted or moved somewhere else."
                : errorMessage(err);
      }
    }

    suggestFolders(folder, folders);
    content.append(dialog);
    dialog.showModal();
  }

  /** Puts a deleted file back from the bin. */
  async function undo(id: string): Promise<void> {
    try {
      const result = await restoreFromBin(id);
      if (!result) return;
      notice(restoredText(result));
      await load();
    } catch (err) {
      notice(restoreError(err), "error");
    }
  }

  /** Asks before deleting, saying how many notes will show a missing link. Cancel is the default. */
  function confirmDelete(file: Attachment): void {
    const used = file.usedIn.length;
    const error = h("p", { class: "error", role: "alert" });
    const remove = h("button", { type: "button", class: "danger" }, "Delete");
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "delete-file-title", "aria-describedby": "delete-file-text" },
      h("h2", { id: "delete-file-title" }, "Delete this file?"),
      h(
        "div",
        { id: "delete-file-text" },
        h("p", {}, `"${file.name}"${file.folder ? ` in ${file.folder}` : ""} will be moved to the bin.`),
        used > 0 &&
          h(
            "p",
            {},
            `${used} ${used === 1 ? "note uses" : "notes use"} it (${file.usedIn.map((n) => n.name).join(", ")}). ${used === 1 ? "Its link" : "Their links"} will show as missing.`,
          ),
      ),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      error.textContent = "";
      try {
        const { bin } = await api<{ bin?: string }>("DELETE", "/api/attachment?path=" + encodeURIComponent(file.path));
        dialog.close();
        banner.replaceChildren();
        // Undo: back from the bin (Requirements: 47).
        showToast(`Deleted "${file.name}".`, bin ? { action: { label: "Undo", run: () => void undo(bin) } } : {});
        await load();
      } catch (err) {
        remove.disabled = false;
        error.textContent =
          err instanceof ApiError && err.code === "not_found" ? "This file is no longer there: it was deleted or moved somewhere else." : errorMessage(err);
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  const content = h(
    "section",
    { class: "attachments" },
    banner,
    h("div", { class: "search-form" }, filter),
    h("div", { class: "attachment-controls" }, h("div", { class: "segmented", role: "group", "aria-label": "Show" }, allButton, unusedButton, missingButton), sortSelect),
    summary,
    list,
  );

  void load().then(() => {
    // From a search result or a widget: open that file.
    const wanted = params.get("file");
    if (!wanted) return;
    history.replaceState(null, "", "/settings/attachments");
    const file = files.find((f) => f.path === wanted);
    if (file) showFile(file);
    else if (missing.some((f) => f.path === wanted)) {
      filter.value = wanted;
      setMode("missing");
    } else notice(`"${wanted}" is no longer there: it was deleted or moved somewhere else.`, "error");
  });

  return { title: "Attachments", content };
}

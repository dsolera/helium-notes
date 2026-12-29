/**
 * The attachment manager (Requirements: 30), at `/settings/attachments`: every file in the notes
 * folder that is not a note, with the notes using it. Filter by name, show only the unused ones,
 * sort by name, size or date. Missing lists the files notes link to that are not there, each with
 * links to those notes at the line of the link, and Upload, which puts a file picked where they
 * expect it. A file opens a dialog with its preview, the notes using it, and
 * Rename (name and folder: the server moves it and updates the links to it) or Delete. The
 * extension is beside the name, not in its field, and changes only once tapped.
 * `?file=path` opens that file's dialog at once: search results and widgets link here.
 * `?show=all`, `?show=unused` or `?show=missing` opens on that list (All without it), and choosing a list
 * puts it there; the menu's Attachments row links to `?show=missing` while files are missing.
 */
import { t } from "../shared/i18n";
import { formatDate, formatNumber, formatSize } from "../shared/format";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { messageBanner } from "./banner";
import { enableWhenChanged, field, h } from "./dom";
import { countFiles, suggestFolders, type FolderOption } from "./folder-suggest";
import { showToast } from "./toast";
import { restoreError, restoreFromBin, restoredText } from "./bin-restore";
import { BIN_ICON, EDIT_ICON, icon, SEARCH_ICON, UPLOAD_ICON } from "./header";
import { attachmentsFolderOf, attachmentUrl, fileUrl, isAttachmentsFolder, isImageName, joinFileName, noteFolder, noteUrl, splitFileName } from "../shared/links";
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

const SORTS: [Sort, () => string][] = [
  ["name", () => t("attachments.sortName")],
  ["size", () => t("attachments.sortSize")],
  ["modified", () => t("attachments.sortModified")],
];


/** The extension, for the tile of a file that is not shown as an image: PDF, TXT. */
function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : "FILE";
}

/** The extension as compared when a missing file is uploaded: in any case, `.jpeg` as `.jpg`. */
export function sameExtension(a: string, b: string): boolean {
  const key = (name: string) => splitFileName(name).ext.toLowerCase().replace(/^\.jpeg$/, ".jpg");
  return key(a) === key(b);
}

/**
 * Whether a missing file can be uploaded: one with an extension, and not a note's. Without one it
 * is most likely a note that is gone (`![[Old plan]]`), which counts as a file until it exists.
 */
export function canUpload(name: string): boolean {
  const { ext } = splitFileName(name);
  return ext !== "" && ext.toLowerCase() !== ".md";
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
  /** The missing files being uploaded, by path: their Upload stays off when the list is drawn again. */
  const uploading = new Set<string>();
  let mode: Mode = "all";
  let sort: Sort = "name";

  const banner = h("div", { class: "banners" });
  const filter = h("input", {
    type: "search",
    class: "search-input",
    placeholder: t("attachments.filter"),
    "aria-label": t("attachments.filter"),
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const allButton = h("button", { type: "button", "aria-pressed": "true" }, t("attachments.all"));
  const unusedButton = h("button", { type: "button", "aria-pressed": "false" }, t("attachments.unused"));
  const missingButton = h("button", { type: "button", "aria-pressed": "false" }, t("attachments.missing"));
  const sortSelect = h("select", { class: "attachment-sort", "aria-label": t("widget.sort") }, ...SORTS.map(([v, label]) => h("option", { value: v }, label())));
  const summary = h("p", { class: "search-status muted", role: "status" }, t("common.loading"));
  const list = h("ul", { class: "item-list attachment-list", "aria-label": t("attachments.title") });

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
    banner.replaceChildren(messageBanner("error", text));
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
    unusedButton.textContent = t("attachments.unusedCount", { count: unused.length });
    allButton.textContent = t("attachments.allCount", { count: files.length });
    missingButton.textContent = t("attachments.missingCount", { count: missing.length });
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
      ? t("attachments.none")
      : unused.length
        ? t("attachments.summaryUnused", { files: countFiles(files.length), size: total(files), unused: t("attachments.unusedSize", { count: unused.length, size: total(unused) }) })
        : t("attachments.summaryAllUsed", { files: countFiles(files.length), size: total(files) });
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
                  ? t("attachments.usedIn", { notes: file.usedIn.map((n) => n.name).join(", ") })
                  : h("span", { class: "attachment-unused" }, t("attachments.unused")),
              ),
            ),
          ),
        ),
      ),
    );
    if (files.length && !shown.length) list.append(h("li", { class: "muted attachment-none" }, t("attachments.noMatch")));
  }

  /**
   * The files notes link to that are not there: moved or deleted outside Helium Notes, or a link
   * typed wrong. Each with the notes linking to it, opening at the line of the link, to fix it
   * there, and Upload, to put the file back.
   */
  function showMissing(shown: MissingFile[]): void {
    const notes = new Set(missing.flatMap((f) => f.usedIn.map((n) => n.path))).size;
    summary.textContent = !missing.length
      ? t("attachments.noMissing")
      : t("attachments.missingSummary", { files: t("attachments.missingFiles", { count: missing.length }), notes: t("attachments.linkedFromNotes", { count: notes }) });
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
                h("span", {}, t("footer.linkedFrom")),
                ...file.usedIn.map((n) => h("a", { href: `${noteUrl(n.path)}#L${n.line + 1}`, "data-nav": true, title: n.path }, n.name)),
              ),
            ),
            canUpload(file.name) &&
              h(
                "button",
                {
                  type: "button",
                  class: "attachment-upload",
                  "aria-label": t("attachments.uploadFile", { name: file.name }),
                  title: t("attachments.uploadFile", { name: file.name }),
                  disabled: uploading.has(file.path),
                  onclick: () => pickMissing(file),
                },
                // Phones show the icon, wider screens the word (styles.css).
                icon(UPLOAD_ICON),
                h("span", { class: "attachment-upload-word" }, t("attachments.upload")),
              ),
          ),
        ),
      ),
    );
    if (missing.length && !shown.length) list.append(h("li", { class: "muted attachment-none" }, t("attachments.noMatch")));
  }

  /** Asks for the file to put where `file` is missing: of its type, whatever its own name. */
  function pickMissing(file: MissingFile): void {
    if (navigator.onLine === false) return void showToast(t("attachments.offline"));
    const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    const input = h("input", { type: "file", hidden: true, accept: /^\.jpe?g$/.test(ext) ? ".jpg,.jpeg" : ext });
    input.addEventListener("change", () => {
      const picked = input.files?.[0];
      input.remove();
      if (picked) void upload(file, picked);
    });
    input.addEventListener("cancel", () => input.remove());
    // Some browsers only open the picker for an input that is in the page.
    document.body.append(input);
    input.click();
  }

  /** Uploads `picked` as the missing `file`, at the path the notes link to. */
  async function upload(file: MissingFile, picked: File): Promise<void> {
    // A picker can be told to show every file: another type would be served as what it is not.
    if (!sameExtension(picked.name, file.name)) {
      return notice(t("attachments.otherType", { picked: picked.name, name: file.name, extension: splitFileName(file.name).ext }), "error");
    }
    banner.replaceChildren();
    uploading.add(file.path);
    show();
    const progress = showToast(t("attach.attaching", { name: file.name }), { duration: null });
    try {
      const { updated } = await api<{ path: string; updated: string[] }>("POST", "/api/attachment?path=" + encodeURIComponent(file.path), picked);
      const done = t("attachments.uploaded", { name: file.name });
      notice(updated.length ? `${done} ${t("rename.linksUpdated", { count: updated.length })}` : done);
    } catch (err) {
      progress.dismiss();
      const code = err instanceof ApiError ? err.code : null;
      notice(
        code === "exists"
          ? t("attachments.alreadyThere", { name: file.name })
          : code === "invalid_path"
            ? t("attachments.invalidName", { characters: '< > : " | ? *' })
            : errorMessage(err),
        "error",
      );
    } finally {
      uploading.delete(file.path);
    }
    await load();
  }

  /** One file: preview, details, the notes using it, and Rename, move or delete. */
  function showFile(file: Attachment): void {
    if (document.querySelector(".attachment-dialog")) return;
    const original = splitFileName(file.name);
    // The name has the focus on opening (`autofocus`: showModal would focus × in the title row).
    const name = h("input", { type: "text", name: "name", value: original.base, required: true, autofocus: true, spellcheck: "false", autocapitalize: "off", enterkeyhint: "done" });
    // The extension, fixed beside the name so that no typing there loses it; a tap makes it a field.
    const extension = h("input", { type: "text", name: "extension", value: original.ext.slice(1), spellcheck: "false", autocapitalize: "off", autocomplete: "off", enterkeyhint: "done" });
    const extensionField = h("label", { class: "field attachment-extension" }, h("span", {}, t("attachments.extension")), extension);
    const extensionHint = h("p", { class: "field-hint", id: "attachment-extension-hint", role: "status" });
    const extensionButton = h(
      "button",
      {
        type: "button",
        class: "attachment-extension-button",
        "aria-label": t("attachments.changeExtension", { extension: original.ext }),
        title: t("attachments.changeExtension", { extension: original.ext }),
        onclick: () => {
          extensionButton.replaceWith(extensionField);
          extensionHint.textContent = t("attachments.extensionHint");
          extension.setAttribute("aria-describedby", extensionHint.id);
          extension.focus();
          extension.select();
        },
      },
      h("span", {}, original.ext),
      icon(EDIT_ICON),
    );
    /** The file name as the two fields say; without an extension to begin with, the name is all of it. */
    const fileName = () => joinFileName(name.value, original.ext && `.${extension.value.trim().replace(/^\.+/, "")}`, original.base);
    const folder = h("input", {
      type: "text",
      name: "folder",
      value: file.folder,
      placeholder: t("common.topFolder"),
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
      .map((f) => ({ folder: f, ...(inFolder.has(f) ? { detail: countFiles(inFolder.get(f)!) } : {}) }));
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "submit", class: "primary" }, t("rename.rename"));
    // Rename and Cancel only once the name or folder is changed (× closes it as it is).
    const cancel = h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel"));
    const changed = enableWhenChanged([{ input: name, normalize: fileName }, { input: extension, normalize: fileName }, { input: folder, normalize: (v) => v.trim().replace(/^\/+|\/+$/g, "") }], [submit, cancel]);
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
          t("attachments.sizeChanged", { size: formatSize(file.size), date: formatDate(file.modified) }),
          " ",
          h("a", { href: fileUrl(file.path), target: "_blank", rel: "noopener" }, t("attachments.open")),
        ),
        used
          ? h(
              "div",
              { class: "attachment-used" },
              h("p", {}, t("attachments.usedInCount", { count: used })),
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
          : h("p", { class: "attachment-unused-note" }, t("attachments.noNoteUses")),
        h("div", {}, h("div", { class: "attachment-name-row" }, field(t("rename.name"), name), original.ext !== "" && extensionButton), extensionHint),
        field(t("rename.folder"), folder),
        error,
        h(
          "div",
          { class: "dialog-actions" },
          h(
            "button",
            {
              type: "button",
              class: "danger icon-only dialog-aside",
              "aria-label": t("attachments.deleteButton"),
              title: t("attachments.deleteButton"),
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
      const newName = fileName();
      const newFolder = folder.value.trim().replace(/^\/+|\/+$/g, "");
      if (!name.value.trim()) return void (error.textContent = t("rename.emptyName"));
      if (newName.includes("/")) return void (error.textContent = t("attachments.slashInName"));
      if (newName.startsWith(".") || newFolder.split("/").some((s) => s.startsWith("."))) {
        return void (error.textContent = t("rename.dotName"));
      }
      if (/\.md$/i.test(newName)) return void (error.textContent = t("attachments.mdName"));
      if (original.ext && !splitFileName(newName).ext) return void (error.textContent = t("attachments.badExtension"));
      const to = newFolder ? `${newFolder}/${newName}` : newName;
      if (to === file.path) return void dialog.close();
      submit.disabled = true;
      error.textContent = "";
      try {
        const result = await api<{ path: string; updated: string[] }>("POST", "/api/attachment/rename", { path: file.path, to });
        dialog.close();
        const n = result.updated.length;
        const what = noteFolder(result.path) === file.folder ? "renamed" : newName === file.name ? "moved" : "renamedMoved";
        const done =
          what === "renamed" ? t("attachments.renamed", { name: file.name }) : what === "moved" ? t("attachments.moved", { name: file.name }) : t("attachments.renamedMoved", { name: file.name });
        notice(n ? `${done} ${t("rename.linksUpdated", { count: n })}` : done);
        await load();
      } catch (err) {
        changed();
        const code = err instanceof ApiError ? err.code : null;
        error.textContent =
          code === "exists"
            ? newFolder
              ? t("attachments.existsIn", { name: newName, folder: newFolder })
              : t("attachments.existsTop", { name: newName })
            : code === "invalid_name"
              ? t("attachments.invalidName", { characters: '< > : " | ? *' })
              : code === "not_found"
                ? t("attachments.notFound")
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
    const remove = h("button", { type: "button", class: "danger" }, t("delete.delete"));
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "delete-file-title", "aria-describedby": "delete-file-text" },
      h("h2", { id: "delete-file-title" }, t("attachments.deleteTitle")),
      h(
        "div",
        { id: "delete-file-text" },
        h("p", {}, t("delete.toBin", { note: file.folder ? t("delete.nameInFolder", { name: file.name, folder: file.folder }) : t("delete.name", { name: file.name }) })),
        used > 0 && h("p", {}, t("attachments.usedBy", { count: used, notes: file.usedIn.map((n) => n.name).join(", ") })),
      ),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("common.cancel")), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      error.textContent = "";
      try {
        const { bin } = await api<{ bin?: string }>("DELETE", "/api/attachment?path=" + encodeURIComponent(file.path));
        dialog.close();
        banner.replaceChildren();
        // Undo: back from the bin (Requirements: 47).
        showToast(t("delete.deleted", { note: t("delete.name", { name: file.name }) }), bin ? { action: { label: t("common.undo"), run: () => void undo(bin) } } : {});
        await load();
      } catch (err) {
        remove.disabled = false;
        error.textContent =
          err instanceof ApiError && err.code === "not_found" ? t("attachments.notFound") : errorMessage(err);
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
    h("div", { class: "search-form" }, icon(SEARCH_ICON), filter),
    h("div", { class: "attachment-controls" }, h("div", { class: "segmented", role: "group", "aria-label": t("widget.show") }, allButton, unusedButton, missingButton), sortSelect),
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
    } else notice(t("attachments.wantedGone", { name: wanted }), "error");
  });

  return { title: t("attachments.title"), content };
}

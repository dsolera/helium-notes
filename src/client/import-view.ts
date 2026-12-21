/**
 * Importing notes from a ZIP file (Requirements: 39; server/import.ts): the Import row of the
 * Storage page (storage-view.ts), the question asked when files in the archive are here already
 * with other content (keep the one here, or use the imported one, for each) or when a Markling
 * download brings history versions or bin entries (both ticked), and what was done.
 * A ZIP file dropped in the app asks first whether to import it, or, while editing, to attach it
 * instead (showZipDialog, from note-drop.ts and the editor).
 */
import { joinList, t } from "../shared/i18n";
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { formatNumber, formatSize } from "../shared/format";
import { note, row } from "./rows";
import { showToast } from "./toast";
import { isDemo } from "./demo";

interface Skipped {
  name: string;
  reason: string;
}

interface ImportResult {
  added: number;
  replaced: number;
  kept: number;
  unchanged: number;
  /** Versions added to histories, entries added to the bin (a Markling download's). */
  versions: number;
  binEntries: number;
  /** Notes kept as they were here whose imported text went to the bin. */
  binned: number;
  skipped: Skipped[];
}

/** A file here already with other content: in the notes folder, or a template (from a Markling download). */
interface Conflict {
  id: string;
  area: "notes" | "templates";
  path: string;
}

/** `POST /api/import`: the check, and the result when nothing needed asking. */
interface ImportCheck {
  id?: string;
  new: number;
  unchanged: number;
  conflicts: Conflict[];
  skipped: Skipped[];
  root: string | null;
  /** A Markling download: only its notes and templates are imported. */
  markling: boolean;
  /** A Markling download's history: versions to add, for how many notes. */
  history: { notes: number; versions: number; unchanged: number };
  /** A Markling download's bin: entries to add, those older than bin.keep-days (skipped). */
  bin: { entries: number; unchanged: number; expired: number };
  result?: ImportResult;
}

const marklingNote = () => t("import.marklingNote");

/** Largest ZIP file the server imports (MAX_IMPORT_BYTES in server/import.ts). */
const MAX_IMPORT_BYTES = 1024 * 1024 * 1024;

/** How a conflict is named in the dialog: a note's path, or `Template Meeting`. */
const label = (c: Conflict) => (c.area === "templates" ? t("import.template", { name: c.path.replace(/\.md$/, "") }) : c.path);

function importError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "not_zip") return typeof err.data.message === "string" ? err.data.message : t("import.notZip");
    if (err.code === "too_large") return t("import.tooLarge", { size: formatSize(MAX_IMPORT_BYTES) });
    if (err.code === "no_space") return t("import.noSpace", { size: formatSize(Number(err.data.needed)) });
    if (err.code === "not_found") return t("import.gone");
  }
  return errorMessage(err);
}

/** One line on what an import did: `3 added, 1 replaced, 2 kept, 5 already here.` */
function describe(r: ImportResult): string {
  const parts = [
    r.added && t("import.added", { count: r.added }),
    r.replaced && t("import.replaced", { count: r.replaced }),
    r.kept && t("import.kept", { count: r.kept }),
    r.unchanged && t("import.unchanged", { count: r.unchanged }),
    r.versions && t("import.versions", { count: r.versions }),
    r.binEntries && t("import.binEntries", { count: r.binEntries }),
    r.binned && t("import.binned", { count: r.binned }),
    r.skipped.length && t("import.skipped", { count: r.skipped.length }),
  ].filter((p): p is string => Boolean(p));
  return parts.length ? t("import.sentence", { parts: joinList(parts, "unit") }) : t("import.empty");
}

/** The result: a toast, or a dialog listing what was skipped and why. */
function showResult(r: ImportResult, markling: boolean): void {
  if (!r.skipped.length) {
    showToast(markling ? t("import.doneMarkling", { result: describe(r) }) : t("import.done", { result: describe(r) }));
    return;
  }
  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog import-dialog", "aria-labelledby": "import-result-title" },
    h("h2", { id: "import-result-title" }, t("import.doneTitle")),
    markling && h("p", {}, marklingNote()),
    h("p", {}, describe(r)),
    h("p", {}, t("import.notImported", { count: r.skipped.length })),
    h(
      "ul",
      { class: "import-list" },
      ...r.skipped.map((s) => h("li", {}, h("span", { class: "import-path" }, s.name), h("span", { class: "import-reason" }, s.reason))),
    ),
    h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "primary", autofocus: true, onclick: () => dialog.close() }, t("common.ok"))),
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * The files here already with other content, each with its choice: keep the one here (the
 * default: nothing is lost unless chosen, and a note's imported text goes to the bin) or use the
 * imported one; and, for a Markling download with them, whether to add its history and its bin
 * (both ticked). Import sends the choices; Cancel, Escape or a tap outside deletes the upload and
 * changes nothing.
 */
function showImportDialog(check: ImportCheck & { id: string }, done: (r: ImportResult, markling: boolean) => void): void {
  const n = check.conflicts.length;
  const historyBox = check.history.versions > 0 ? h("input", { type: "checkbox", checked: true }) : null;
  const binBox = check.bin.entries > 0 ? h("input", { type: "checkbox", checked: true }) : null;
  const extras =
    (historyBox || binBox) &&
    h(
      "div",
      { class: "import-extras" },
      historyBox &&
        h(
          "label",
          { class: "dialog-check" },
          historyBox,
          h("span", {}, t("import.addHistory", { versions: t("import.earlierVersions", { count: check.history.versions }), notes: t("import.ofNotes", { count: check.history.notes }) })),
        ),
      binBox &&
        h(
          "label",
          { class: "dialog-check" },
          binBox,
          h(
            "span",
            {},
            check.bin.expired
              ? t("import.addBinExpired", { entries: t("import.deletedEntries", { count: check.bin.entries }), expired: t("import.olderOnes", { count: check.bin.expired }), option: "bin.keep-days" })
              : t("import.addBin", { entries: t("import.deletedEntries", { count: check.bin.entries }) }),
          ),
        ),
    );
  const error = h("p", { class: "error", role: "alert" });
  const choices = check.conflicts.map((conflict) => {
    const select = h(
      "select",
      { "aria-label": t("import.whichToKeep", { name: label(conflict) }) },
      h("option", { value: "keep" }, t("import.keepCurrent")),
      h("option", { value: "replace" }, t("import.useImported")),
    );
    return { conflict, select };
  });
  const setAll = (value: string) => choices.forEach((c) => (c.select.value = value));
  const others = check.new + check.unchanged;
  const submit = h("button", { type: "button", class: "primary", onclick: () => void run() }, t("import.import"));
  let finished = false;

  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog import-dialog", "aria-labelledby": "import-title" },
    h("h2", { id: "import-title" }, n === 0 ? t("import.marklingTitle") : t("import.conflictsTitle", { count: n })),
    check.markling && h("p", {}, marklingNote()),
    n > 0 &&
      h(
        "p",
        {},
        [t("import.conflictsText", { count: n }), others ? t("import.othersImported", { count: others }) : ""].filter(Boolean).join(" "),
      ),
    n === 0 &&
      h(
        "p",
        {},
        check.new
          ? t("import.newImported", { count: check.new })
          : t("import.allHere"),
      ),
    extras,
    n > 1 &&
      h(
        "div",
        { class: "import-all" },
        h("button", { type: "button", class: "small-button", onclick: () => setAll("keep") }, t("import.keepAll")),
        h("button", { type: "button", class: "small-button", onclick: () => setAll("replace") }, t("import.useAll")),
      ),
    n > 0 && h("ul", { class: "import-list" }, ...choices.map((c) => h("li", { class: "import-choice" }, h("span", { class: "import-path" }, label(c.conflict)), c.select))),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("common.cancel")), submit),
  );

  async function run(): Promise<void> {
    submit.disabled = true;
    error.textContent = "";
    submit.textContent = t("import.importing");
    try {
      const replace = choices.filter((c) => c.select.value === "replace").map((c) => c.conflict.id);
      const { result } = await api<{ result: ImportResult }>("POST", `/api/import/${check.id}`, {
        replace,
        history: historyBox?.checked ?? false,
        bin: binBox?.checked ?? false,
      });
      finished = true;
      dialog.close();
      done(result, check.markling);
    } catch (err) {
      submit.disabled = false;
      submit.textContent = t("import.import");
      error.textContent = importError(err);
    }
  }

  dialog.addEventListener("close", () => {
    dialog.remove();
    if (!finished) void api("DELETE", `/api/import/${check.id}`).catch(() => {});
  });
  document.body.append(dialog);
  dialog.showModal();
}

/** Whether a file is a ZIP file, by its name or its type. */
export function isZipFile(file: File): boolean {
  return /\.zip$/i.test(file.name) || /^application\/(x-)?zip(-compressed)?$/.test(file.type);
}

interface ImportHooks {
  /** What is happening, while the file is uploaded and checked; null once it is done. */
  status: (text: string | null) => void;
  /** Why it failed. */
  failed: (message: string) => void;
  /** What was done, once imported (after the conflict dialog, if any). */
  done: (r: ImportResult, markling: boolean) => void;
}

/** Uploads a ZIP file and imports it: at once, or after the conflict dialog. */
async function importZip(file: File, hooks: ImportHooks): Promise<void> {
  hooks.status(t("import.uploading", { name: file.name, size: formatSize(file.size) }));
  try {
    const check = await api<ImportCheck>("POST", "/api/import", file);
    hooks.status(null);
    if (check.result) hooks.done(check.result, check.markling);
    else if (check.id) showImportDialog({ ...check, id: check.id }, hooks.done);
  } catch (err) {
    hooks.status(null);
    hooks.failed(importError(err));
  }
}

/** Imports a dropped ZIP file, saying how it goes in toasts, and the result as from the Storage page. */
function importDropped(file: File): void {
  let progress: ReturnType<typeof showToast> | null = null;
  void importZip(file, {
    status: (text) => {
      progress?.dismiss();
      progress = text === null ? null : showToast(text, { duration: null });
    },
    failed: (message) => showToast(message, { duration: null }),
    done: showResult,
  });
}

/**
 * The question asked when a ZIP file is dropped: Import (as the Storage page's Import notes),
 * and, while editing, Attach (to this note, as any other file). `onClose` is called once the
 * dialog is gone, whatever was chosen; `attach` before it.
 */
export function showZipDialog(file: File, options: { attach?: () => void; onClose?: () => void }): void {
  // A demo imports nothing (Requirements: 56): the editor attaches the file, elsewhere a toast says why.
  if (isDemo()) {
    if (options.attach) options.attach();
    else showToast(t("demo.notAvailable"));
    options.onClose?.();
    return;
  }
  const tooLarge = file.size > MAX_IMPORT_BYTES;
  let chosen: (() => void) | null = null;
  const choose = (run: () => void) => {
    chosen = run;
    dialog.close();
  };
  const importButton = h(
    "button",
    { type: "button", class: "primary", disabled: tooLarge, onclick: () => choose(() => importDropped(file)) },
    t("import.import"),
  );
  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog zip-drop-dialog", "aria-labelledby": "zip-drop-title" },
    h("h2", { id: "zip-drop-title" }, options.attach ? t("import.orAttachTitle") : t("import.zipTitle")),
    h(
      "p",
      {},
      options.attach ? t("import.zipTextAttach", { name: file.name, size: formatSize(file.size) }) : t("import.zipText", { name: file.name, size: formatSize(file.size) }),
    ),
    tooLarge && h("p", { class: "error" }, t("import.zipTooLarge", { size: formatSize(MAX_IMPORT_BYTES) })),
    h(
      "div",
      { class: "dialog-actions" },
      h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")),
      options.attach && h("button", { type: "button", onclick: () => choose(options.attach!) }, t("import.attach")),
      importButton,
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    const run = chosen as (() => void) | null;
    run?.();
    options.onClose?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  (tooLarge ? (dialog.querySelector("button") as HTMLButtonElement) : importButton).focus();
}

/** The Import row: a button choosing a ZIP file, uploaded and checked at once. */
export function importRow(): HTMLElement {
  const hint = t("import.rowHint");
  const status = note(hint);
  const input = h("input", { type: "file", accept: ".zip,application/zip,application/x-zip-compressed", hidden: true });
  const button = h("button", { type: "button", class: "small-button", onclick: () => input.click() }, t("import.importButton"));
  const finish = (r: ImportResult, markling: boolean) => {
    status.replaceChildren(t("import.last", { result: describe(r) }));
    showResult(r, markling);
  };
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = ""; // The same file can be chosen again.
    if (!file) return;
    button.disabled = true;
    await importZip(file, {
      status: (text) => status.replaceChildren(text ?? hint),
      failed: (message) => status.replaceChildren(h("span", { class: "error" }, message)),
      done: finish,
    });
    button.disabled = false;
  });
  return row(t("import.rowTitle"), status, h("span", {}, input, button));
}

/**
 * Importing notes from a ZIP file (Requirements: 39; server/import.ts): the Import row of the
 * Storage page (storage-view.ts), the question asked when files in the archive are here already
 * with other content (keep the one here, or use the imported one, for each) or when a Markling
 * download brings history versions or bin entries (both ticked), and what was done.
 * A ZIP file dropped in the app asks first whether to import it, or, while editing, to attach it
 * instead (showZipDialog, from note-drop.ts and the editor).
 */
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { formatSize } from "./attachments-view";
import { note, row } from "./rows";
import { showToast } from "./toast";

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

const MARKLING_NOTE = "A Markling download: its notes and templates are imported, with its history and bin if it has them, not its settings or password.";

/** Largest ZIP file the server imports (MAX_IMPORT_BYTES in server/import.ts). */
const MAX_IMPORT_BYTES = 1024 * 1024 * 1024;
const MAX_IMPORT_TEXT = "1 GB at most";

/** How a conflict is named in the dialog: a note's path, or `Template Meeting`. */
const label = (c: Conflict) => (c.area === "templates" ? `Template ${c.path.replace(/\.md$/, "")}` : c.path);

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function importError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "not_zip") return typeof err.data.message === "string" ? err.data.message : "This is not a ZIP file.";
    if (err.code === "too_large") return `The ZIP file is too large (${MAX_IMPORT_TEXT}).`;
    if (err.code === "no_space") return `The server has not enough free space for it (${formatSize(Number(err.data.needed))} to write).`;
    if (err.code === "not_found") return "This import is no longer on the server. Choose the file again.";
  }
  return errorMessage(err);
}

/** One line on what an import did: `3 added, 1 replaced, 2 kept, 5 already here.` */
function describe(r: ImportResult): string {
  const parts = [
    r.added && `${r.added.toLocaleString()} added`,
    r.replaced && `${r.replaced.toLocaleString()} replaced`,
    r.kept && `${r.kept.toLocaleString()} kept as they were`,
    r.unchanged && `${r.unchanged.toLocaleString()} already here`,
    r.versions && `${plural(r.versions, "earlier version", "earlier versions")} added`,
    r.binEntries && `${plural(r.binEntries, "entry", "entries")} added to the bin`,
    r.binned && `${plural(r.binned, "imported note", "imported notes")} not used put in the bin`,
    r.skipped.length && `${r.skipped.length.toLocaleString()} skipped`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(", ")}.` : "The ZIP file has no notes or attachments.";
}

/** The result: a toast, or a dialog listing what was skipped and why. */
function showResult(r: ImportResult, markling: boolean): void {
  if (!r.skipped.length) {
    showToast(markling ? `Imported a Markling download: ${describe(r)}` : `Imported: ${describe(r)}`);
    return;
  }
  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog import-dialog", "aria-labelledby": "import-result-title" },
    h("h2", { id: "import-result-title" }, "Import done"),
    markling && h("p", {}, MARKLING_NOTE),
    h("p", {}, describe(r)),
    h("p", {}, r.skipped.length === 1 ? "This file was not imported:" : "These files were not imported:"),
    h(
      "ul",
      { class: "import-list" },
      ...r.skipped.map((s) => h("li", {}, h("span", { class: "import-path" }, s.name), h("span", { class: "import-reason" }, s.reason))),
    ),
    h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "primary", autofocus: true, onclick: () => dialog.close() }, "OK")),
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
          h("span", {}, `Add its history: ${plural(check.history.versions, "earlier version", "earlier versions")} of ${plural(check.history.notes, "note", "notes")}`),
        ),
      binBox &&
        h(
          "label",
          { class: "dialog-check" },
          binBox,
          h(
            "span",
            {},
            `Add its bin: ${plural(check.bin.entries, "deleted entry", "deleted entries")}` +
              (check.bin.expired ? ` (${plural(check.bin.expired, "older one", "older ones")}, past bin.keep-days, left out)` : ""),
          ),
        ),
    );
  const error = h("p", { class: "error", role: "alert" });
  const choices = check.conflicts.map((conflict) => {
    const select = h(
      "select",
      { "aria-label": `${label(conflict)}: which to keep` },
      h("option", { value: "keep" }, "Keep current"),
      h("option", { value: "replace" }, "Use imported"),
    );
    return { conflict, select };
  });
  const setAll = (value: string) => choices.forEach((c) => (c.select.value = value));
  const others = check.new + check.unchanged;
  const submit = h("button", { type: "button", class: "primary", onclick: () => void run() }, "Import");
  let finished = false;

  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog import-dialog", "aria-labelledby": "import-title" },
    h("h2", { id: "import-title" }, n === 0 ? "Import a Markling download" : n === 1 ? "1 file is here already" : `${n.toLocaleString()} files are here already`),
    check.markling && h("p", {}, MARKLING_NOTE),
    n > 0 &&
      h(
        "p",
        {},
        `${n === 1 ? "It is" : "They are"} here with other content: choose which to keep. A note's imported text not used goes to the bin.` +
          (others ? ` The other ${plural(others, "file is", "files are")} imported either way.` : ""),
      ),
    n === 0 &&
      h(
        "p",
        {},
        check.new
          ? `Its ${plural(check.new, "new file is", "new files are")} imported; nothing here is replaced.`
          : "Its notes and attachments are all here already.",
      ),
    extras,
    n > 1 &&
      h(
        "div",
        { class: "import-all" },
        h("button", { type: "button", class: "small-button", onclick: () => setAll("keep") }, "Keep all current"),
        h("button", { type: "button", class: "small-button", onclick: () => setAll("replace") }, "Use all imported"),
      ),
    n > 0 && h("ul", { class: "import-list" }, ...choices.map((c) => h("li", { class: "import-choice" }, h("span", { class: "import-path" }, label(c.conflict)), c.select))),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"), submit),
  );

  async function run(): Promise<void> {
    submit.disabled = true;
    error.textContent = "";
    submit.textContent = "Importing…";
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
      submit.textContent = "Import";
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
  hooks.status(`Uploading and checking ${file.name} (${formatSize(file.size)})…`);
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
  const tooLarge = file.size > MAX_IMPORT_BYTES;
  let chosen: (() => void) | null = null;
  const choose = (run: () => void) => {
    chosen = run;
    dialog.close();
  };
  const importButton = h(
    "button",
    { type: "button", class: "primary", disabled: tooLarge, onclick: () => choose(() => importDropped(file)) },
    "Import",
  );
  const dialog = h(
    "dialog",
    { class: "dialog confirm-dialog zip-drop-dialog", "aria-labelledby": "zip-drop-title" },
    h("h2", { id: "zip-drop-title" }, options.attach ? "Import or attach?" : "Import this ZIP file?"),
    h(
      "p",
      {},
      `"${file.name}" (${formatSize(file.size)}): its notes and attachments can be merged into the notes folder; you choose for the files already here.` +
        (options.attach ? " Or attach it to this note, as a file." : ""),
    ),
    tooLarge && h("p", { class: "error" }, `It is too large to import (${MAX_IMPORT_TEXT}).`),
    h(
      "div",
      { class: "dialog-actions" },
      h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"),
      options.attach && h("button", { type: "button", onclick: () => choose(options.attach!) }, "Attach"),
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
  const HINT = "A ZIP file of notes and attachments, merged into the notes folder. You choose for files already here.";
  const status = note(HINT);
  const input = h("input", { type: "file", accept: ".zip,application/zip,application/x-zip-compressed", hidden: true });
  const button = h("button", { type: "button", class: "small-button", onclick: () => input.click() }, "Import…");
  const finish = (r: ImportResult, markling: boolean) => {
    status.replaceChildren(`Last import: ${describe(r)}`);
    showResult(r, markling);
  };
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = ""; // The same file can be chosen again.
    if (!file) return;
    button.disabled = true;
    await importZip(file, {
      status: (text) => status.replaceChildren(text ?? HINT),
      failed: (message) => status.replaceChildren(h("span", { class: "error" }, message)),
      done: finish,
    });
    button.disabled = false;
  });
  return row("Import notes", status, h("span", {}, input, button));
}

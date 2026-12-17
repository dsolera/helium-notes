/**
 * The Storage page (Requirements: 39), `/settings/storage`: rarely used, so not in the menu, but
 * opened from the Account page (Data) and from Settings (History and bin).
 */
import { api, errorMessage } from "./api";
import { formatSize } from "./attachments-view";
import { readCookie, writeCookie } from "./device-cookie";
import { h } from "./dom";
import { importRow } from "./import-view";
import { group, note, row } from "./rows";
import type { View, ViewContext } from "./views";

export const STORAGE_PAGE = "/settings/storage";

interface StoragePart {
  bytes: number;
  files: number;
}

/** `GET /api/storage` (server/usage.ts). */
export interface StorageUsage {
  notes: StoragePart;
  attachments: StoragePart;
  history: StoragePart;
  bin: StoragePart;
  other: StoragePart;
}

/** The cookie remembering what this device adds to the download: `history`, `bin`, both comma-separated. */
const EXPORT_COOKIE = "markling-export";

/**
 * The Storage page: the space used in the data folder, split between notes, attachments, history,
 * bin and the rest, measured after the page shows (a walk of the whole folder); the data folder to
 * download as a ZIP file (server/export.ts), and notes to import from one (import-view.ts).
 */
export function storageView(_ctx: ViewContext): View {
  const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const size = (bytes: number, cls = "") => h("span", { class: `storage-size ${cls}`.trim() }, formatSize(bytes));
  const measuring = row("Space used", note("Measuring…"));
  // A plain link, not fetch: the browser saves the file as it arrives, without holding it in memory.
  // The history and the bin only when ticked (remembered on this device): they can be large.
  const chosen = new Set((readCookie(EXPORT_COOKIE) ?? "").split(","));
  const link = h("a", { download: "", class: "button-link small-button" }, "Download");
  const historyBox = h("input", { type: "checkbox", checked: chosen.has("history") });
  const binBox = h("input", { type: "checkbox", checked: chosen.has("bin") });
  const historySize = h("span", { class: "muted export-size" });
  const binSize = h("span", { class: "muted export-size" });
  const update = () => {
    const parts = [historyBox.checked && "history", binBox.checked && "bin"].filter(Boolean) as string[];
    link.href = "/api/export" + (parts.length ? "?" + parts.map((p) => `${p}=1`).join("&") : "");
    writeCookie(EXPORT_COOKIE, parts.length ? parts.join(",") : null);
  };
  historyBox.addEventListener("change", update);
  binBox.addEventListener("change", update);
  update();
  const download = row(
    "Download data folder",
    h(
      "div",
      {},
      note("A ZIP file, to keep a copy or move Markling. The search index, password and logins are left out."),
      h("label", { class: "dialog-check" }, historyBox, h("span", {}, "Include history ", historySize)),
      h("label", { class: "dialog-check" }, binBox, h("span", {}, "Include the bin ", binSize)),
    ),
    link,
  );
  const content = h(
    "div",
    { class: "settings storage" },
    h("p", { class: "settings-intro" }, "Everything Markling keeps is in its data folder. Download it to keep a copy or move Markling; import notes from another app or a Markling download."),
    group("Data folder", [measuring]),
    group("Download and import", [download, importRow()]),
  );
  void api<StorageUsage>("GET", "/api/storage").then(
    ({ notes, attachments, history, bin, other }) => {
      historySize.textContent = `(${formatSize(history.bytes)})`;
      binSize.textContent = `(${formatSize(bin.bytes)})`;
      measuring.replaceWith(
        row("Notes", note(plural(notes.files, "note", "notes")), size(notes.bytes)),
        row("Attachments", note(plural(attachments.files, "file", "files")), size(attachments.bytes)),
        row("History", note("Earlier versions of notes"), size(history.bytes)),
        row("Bin", note("Deleted notes and files"), size(bin.bytes)),
        row("Other", note("Index, templates, settings, sessions"), size(other.bytes)),
        row("Total", null, size(notes.bytes + attachments.bytes + history.bytes + bin.bytes + other.bytes, "storage-total")),
      );
    },
    (err) => measuring.querySelector(".settings-note")!.replaceChildren(h("span", { class: "error" }, errorMessage(err))),
  );
  return { title: "Storage", content };
}

/**
 * The Storage page (Requirements: 39), `/settings/storage`: rarely used, so not in the menu, but
 * opened from the Account page (Data) and from Settings (History and bin).
 */
import { t } from "../shared/i18n";
import { api, errorMessage } from "./api";
import { formatNumber, formatSize } from "../shared/format";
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
  /** `storage.limit` in bytes, set in config.yaml only; null when off. */
  limit: number | null;
}

/**
 * The Storage page: the space used in the data folder, split between notes, attachments, history,
 * bin and the rest, measured after the page shows (a walk of the whole folder); the data folder to
 * download as a ZIP file (server/export.ts), and notes to import from one (import-view.ts).
 */
export function storageView(_ctx: ViewContext): View {
  const size = (bytes: number, cls = "") => h("span", { class: `storage-size ${cls}`.trim() }, formatSize(bytes));
  const measuring = row(t("storage.spaceUsed"), note(t("storage.measuring")));
  // A plain link, not fetch: the browser saves the file as it arrives, without holding it in memory.
  // The history and the bin only when ticked (unticked whenever the page opens): they can be large.
  const link = h("a", { download: "", class: "button-link small-button" }, t("storage.download"));
  const historyBox = h("input", { type: "checkbox" });
  const binBox = h("input", { type: "checkbox" });
  const historySize = h("span", { class: "muted export-size" });
  const binSize = h("span", { class: "muted export-size" });
  const update = () => {
    const parts = [historyBox.checked && "history", binBox.checked && "bin"].filter(Boolean) as string[];
    link.href = "/api/export" + (parts.length ? "?" + parts.map((p) => `${p}=1`).join("&") : "");
  };
  historyBox.addEventListener("change", update);
  binBox.addEventListener("change", update);
  update();
  const download = row(
    t("storage.downloadTitle"),
    h(
      "div",
      {},
      note(t("storage.downloadHint")),
      h("label", { class: "dialog-check" }, historyBox, h("span", {}, t("storage.includeHistory"), " ", historySize)),
      h("label", { class: "dialog-check" }, binBox, h("span", {}, t("storage.includeBin"), " ", binSize)),
    ),
    link,
  );
  // Past the storage limit: said at the top, as files can no longer be attached.
  const alert = h("div", { class: "banner error", role: "alert", hidden: true });
  const content = h(
    "div",
    { class: "settings storage" },
    h("p", { class: "settings-intro" }, t("storage.intro")),
    alert,
    group(t("storage.dataFolder"), [measuring]),
    group(t("storage.downloadImport"), [download, importRow()]),
  );
  void api<StorageUsage>("GET", "/api/storage").then(
    ({ notes, attachments, history, bin, other, limit }) => {
      const total = notes.bytes + attachments.bytes + history.bytes + bin.bytes + other.bytes;
      historySize.textContent = `(${formatSize(history.bytes)})`;
      binSize.textContent = `(${formatSize(bin.bytes)})`;
      measuring.replaceWith(
        row(t("settings.groupNotes"), note(t("count.notes", { count: notes.files })), size(notes.bytes)),
        row(t("attachments.title"), note(t("count.files", { count: attachments.files })), size(attachments.bytes)),
        row(t("note.history"), note(t("storage.historyHint")), size(history.bytes)),
        row(t("menu.bin"), note(t("storage.binHint")), size(bin.bytes)),
        row(t("storage.other"), note(t("storage.otherHint")), size(other.bytes)),
        row(t("storage.total"), null, size(total, "storage-total")),
        ...(limit === null ? [] : [limitRow(total, limit)]),
      );
      if (limit !== null && total >= limit) {
        alert.replaceChildren(h("p", {}, t("storage.overLimit", { used: formatSize(total), limit: formatSize(limit) })));
        alert.hidden = false;
      }
    },
    (err) => measuring.querySelector(".settings-note")!.replaceChildren(h("span", { class: "error" }, errorMessage(err))),
  );
  return { title: t("storage.title"), content };
}

/** The storage limit (`storage.limit`, read only: set in config.yaml) and how much of it is used. */
function limitRow(total: number, limit: number): HTMLElement {
  const over = total >= limit;
  const percent = formatNumber(Math.round((total / limit) * 100));
  return row(
    t("storage.limit"),
    note(over ? h("span", { class: "error" }, t("storage.limitOver", { percent })) : t("storage.limitHint", { percent })),
    h("span", { class: "storage-size" }, formatSize(limit)),
  );
}

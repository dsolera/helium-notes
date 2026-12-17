/**
 * The attachments a note uses, offered in its Delete and Rename dialogs (note-view.ts): delete
 * those only it uses along with it (unticked), or move them with it to its new folder (ticked).
 * The list comes from `GET /api/attachments?note=…`; the server checks again when it acts.
 */
import { t } from "../shared/i18n";
import { api } from "./api";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { isAttachmentsFolder, noteFolder, noteName } from "../shared/links";

/** A file in the list, as `GET /api/attachments` answers it (the part used here). */
export interface NoteFile {
  path: string;
  usedIn: { path: string }[];
}

/** The files only `note` uses, sorted, and how many others it uses that other notes use too. */
export function splitAttachments(files: readonly NoteFile[], note: string): { own: string[]; shared: number } {
  const used = files.filter((f) => f.usedIn.some((u) => u.path === note));
  const own = used.filter((f) => f.usedIn.every((u) => u.path === note)).map((f) => f.path);
  return { own: own.sort((a, b) => a.localeCompare(b)), shared: used.length - own.length };
}

/**
 * How a file is named in the list: its name, and its folder unless it is the attachments folder
 * next to the note, where attaching puts files (`photo.png`, `seed-list.txt in Projects/files`).
 */
export function fileLabel(file: string, note: string): { name: string; folder: string } {
  const folder = noteFolder(file);
  return { name: noteName(file), folder: isAttachmentsFolder(folder, noteFolder(note)) ? "" : folder || t("common.topFolder") };
}


/** The files `note` uses only, and how many it shares, or null when they cannot be listed (offline). */
export async function loadAttachments(note: string): Promise<{ own: string[]; shared: number } | null> {
  try {
    const { files } = await api<{ files: NoteFile[] }>("GET", `/api/attachments?note=${encodeURIComponent(note)}`);
    return splitAttachments(files, note);
  } catch {
    return null;
  }
}

/**
 * The option for a dialog: a checkbox ("Also delete the 2 attachments only this note uses"), the
 * files in a list that opens below it, and a line on those other notes use too, which stay.
 * Null when the note uses no file of its own.
 */
export function attachmentsOption(
  verb: "delete" | "move",
  found: { own: string[]; shared: number },
  note: string,
  checked: boolean,
): { element: HTMLElement; box: HTMLInputElement } | null {
  const { own, shared } = found;
  if (!own.length) return null;
  const box = h("input", { type: "checkbox", checked });
  const items = own.map((file) => {
    const { name, folder } = fileLabel(file, note);
    return h("li", {}, name, folder && h("span", { class: "muted" }, " ", t("attachmentsOption.inFolder", { folder })));
  });
  const element = h(
    "div",
    { class: "dialog-files" },
    h("label", { class: "dialog-check" }, box, h("span", {}, verb === "delete" ? t("attachmentsOption.alsoDelete", { count: own.length }) : t("attachmentsOption.alsoMove", { count: own.length }))),
    h("details", {}, h("summary", { class: "fold-row" }, h("span", {}, t("attachmentsOption.which", { count: own.length })), foldChevron()), h("ul", {}, ...items)),
    shared > 0 && h("p", { class: "muted" }, verb === "move" ? t("attachmentsOption.sharedStayWhere", { count: shared }) : t("attachmentsOption.sharedStay", { count: shared })),
  );
  return { element, box };
}

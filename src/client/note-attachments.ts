/**
 * The attachments a note uses, offered in its Delete and Rename dialogs (note-view.ts): delete
 * those only it uses along with it (unticked), or move them with it to its new folder (ticked).
 * The list comes from `GET /api/attachments?note=…`; the server checks again when it acts.
 */
import { api } from "./api";
import { h } from "./dom";
import { icon } from "./header";
import { noteFolder, noteName } from "../shared/links";

/** A chevron pointing right, turned down while the list is open. */
const CHEVRON_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>';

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
 * How a file is named in the list: its name, and its folder unless it is the `attachments` folder
 * next to the note, where attaching puts files (`photo.png`, `seed-list.txt in projects/files`).
 */
export function fileLabel(file: string, note: string): { name: string; folder: string } {
  const folder = noteFolder(file);
  const home = noteFolder(note) ? `${noteFolder(note)}/attachments` : "attachments";
  return { name: noteName(file), folder: folder === home ? "" : folder || "top of the notes folder" };
}

/** "the attachment", "the 2 attachments". */
function theAttachments(n: number): string {
  return n === 1 ? "the attachment" : `the ${n} attachments`;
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
    return h("li", {}, name, folder && h("span", { class: "muted" }, ` in ${folder}`));
  });
  const element = h(
    "div",
    { class: "dialog-files" },
    h("label", { class: "dialog-check" }, box, h("span", {}, `Also ${verb} ${theAttachments(own.length)} only this note uses`)),
    h("details", {}, h("summary", {}, icon(CHEVRON_ICON), h("span", {}, own.length === 1 ? "Which one" : "Which ones")), h("ul", {}, ...items)),
    shared > 0 &&
      h(
        "p",
        { class: "muted" },
        `${shared} more ${shared === 1 ? "is" : "are"} used by other notes too, and ${shared === 1 ? "stays" : "stay"}${verb === "move" ? " where " + (shared === 1 ? "it is" : "they are") : ""}.`,
      ),
  );
  return { element, box };
}

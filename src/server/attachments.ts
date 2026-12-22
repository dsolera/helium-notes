/**
 * Attaching files to notes (Requirements: 29): what a file attached from the editor is called.
 * It goes to the `Attachments` folder next to the note (`notes/Projects/Attachments/` for
 * `Projects/Plan`), or the one already there with that name in another case (`attachments`),
 * under its own name, with a number added when that name is taken.
 */
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENTS_FOLDER } from "../shared/links";

/** Largest attachment accepted: phone videos are big, but anything larger is a mistake. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

/**
 * The name of the attachments folder in `folder` of the notes folder: `Attachments`, unless a
 * folder with that name in another case is already there (`attachments`, the name until 0.46.6),
 * which is kept rather than adding a second one beside it.
 */
export async function attachmentsDirName(notesDir: string, folder: string): Promise<string> {
  const entries: Dirent[] = await readdir(join(notesDir, folder), { withFileTypes: true }).catch(() => []);
  const dirs = entries.filter((e) => e.isDirectory() && e.name.toLowerCase() === ATTACHMENTS_FOLDER.toLowerCase()).map((e) => e.name);
  return dirs.includes(ATTACHMENTS_FOLDER) ? ATTACHMENTS_FOLDER : (dirs.sort()[0] ?? ATTACHMENTS_FOLDER);
}

/** Longest file name kept, in characters, extension included. */
const MAX_NAME = 120;

/**
 * A safe file name from the name the browser sent: its last segment (no folders), without
 * control characters and the characters Windows and SMB shares refuse (`<>:"|?*`, replaced with
 * `-`), without leading dots (hidden from Helium Notes) or trailing dots and spaces, shortened to
 * MAX_NAME characters keeping the extension. Null when nothing usable is left.
 */
export function attachmentName(raw: string): string | null {
  let name = raw.split(/[/\\]/).pop() ?? "";
  name = name
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"|?*]/g, "-")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  if (!name) return null;
  const chars = [...name];
  if (chars.length > MAX_NAME) {
    const { base, ext } = splitExtension(name);
    const extChars = [...ext];
    name = [...base].slice(0, Math.max(1, MAX_NAME - extChars.length)).join("").trimEnd() + ext;
  }
  return name;
}

/**
 * Whether `to` is a path an attachment may be renamed or moved to: a path inside the notes
 * folder (no empty, `.`, `..` or hidden segments) whose file name is already safe (attachmentName
 * leaves it as it is) and is not a note's. Folders are created as needed.
 */
export function validAttachmentPath(to: string): boolean {
  if (!to || to.length > 1000 || /[\\\0]/.test(to)) return false;
  const segments = to.split("/");
  const name = segments.at(-1)!;
  return (
    segments.every((s) => s !== "" && s.trim() === s && !s.startsWith(".")) && attachmentName(name) === name && !isNoteName(name)
  );
}

/** Whether the name is a note's (`.md`): attached, it would become a note. */
export function isNoteName(name: string): boolean {
  return /\.md$/i.test(name);
}

/** `photo.jpg` → `photo`, `.jpg`; a name without an extension keeps it all. */
function splitExtension(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { base: name.slice(0, dot), ext: name.slice(dot) } : { base: name, ext: "" };
}

/** The name with a number, for when the name is taken: `photo.jpg`, 2 → `photo 2.jpg`. */
export function numberedName(name: string, n: number): string {
  if (n < 2) return name;
  const { base, ext } = splitExtension(name);
  return `${base} ${n}${ext}`;
}

/**
 * Attaching files to notes (Requirements: 29): what a file attached from the editor is called.
 * It goes to the `attachments` folder next to the note (`notes/projects/attachments/` for
 * `projects/Plan`), under its own name, with a number added when that name is taken.
 */

/** Largest attachment accepted: phone videos are big, but anything larger is a mistake. */
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

/** The folder, inside the notes folder, holding the attachments of the notes in `folder`. */
export const ATTACHMENTS_DIR = "attachments";

/** Longest file name kept, in characters, extension included. */
const MAX_NAME = 120;

/**
 * A safe file name from the name the browser sent: its last segment (no folders), without
 * control characters and the characters Windows and SMB shares refuse (`<>:"|?*`, replaced with
 * `-`), without leading dots (hidden from Markling) or trailing dots and spaces, shortened to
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

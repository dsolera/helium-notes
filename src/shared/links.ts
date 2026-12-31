/** Note paths and links. A note path is relative to the notes folder, with `/`, without `.md`. */

/** The note's name: its file name without `.md`. */
export function noteName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The folder holding the note, "" at the top of the notes folder. */
export function noteFolder(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/**
 * The folder next to a note where attaching puts its files (Requirements: 29). One already there
 * with the name in another case (`attachments`, the name until 0.46.6) is taken as it: see
 * isAttachmentsFolder.
 */
export const ATTACHMENTS_FOLDER = "Attachments";

/** Whether `path` is the attachments folder of the notes in `folder`, its name in any case. */
export function isAttachmentsFolder(path: string, folder: string): boolean {
  return noteFolder(path) === folder && noteName(path).toLowerCase() === ATTACHMENTS_FOLDER.toLowerCase();
}

/** The attachments folder of the notes in `folder`, by the name `dir` (the default one unless given). */
export function attachmentsFolderOf(folder: string, dir = ATTACHMENTS_FOLDER): string {
  return folder ? `${folder}/${dir}` : dir;
}

/**
 * First path segments that are not notes: the server's own paths and the app's own pages
 * (settings, search, the journal calendar, OAuth's consent page).
 * Lowercase and exact, so a note called "Settings" still gets `/Settings`.
 */
export const RESERVED_SEGMENTS = new Set(["api", "fonts", "settings", "search", "calendar", "share", "oauth", "_bun", "~"]);

/** Prefix that always means "a note": used for notes whose first segment is reserved. */
const EXPLICIT = "/~/";

/**
 * The app URL that shows a note: its path at the root, each segment URL-encoded
 * (`/Projects/Garden%20plan`). A note whose first segment is reserved (a top-level folder named
 * `api`, say) gets the explicit form `/~/api/Note`.
 */
export function noteUrl(path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return RESERVED_SEGMENTS.has(path.split("/")[0]!) ? EXPLICIT + encoded : "/" + encoded;
}

/** The note path from an app URL, or null for the home page and the app's own pages. */
export function notePathFromUrl(pathname: string): string | null {
  let rest: string;
  if (pathname.startsWith(EXPLICIT)) rest = pathname.slice(EXPLICIT.length);
  else {
    rest = pathname.slice(1);
    if (RESERVED_SEGMENTS.has(rest.split("/")[0]!)) return null;
  }
  try {
    const path = rest.split("/").map(decodeURIComponent).join("/");
    return path ? path : null;
  } catch {
    return null;
  }
}

/** The search page listing the notes with a tag (and tags nested under it): `/search?q=%23garden`. */
export function tagUrl(tag: string): string {
  return "/search?q=" + encodeURIComponent("#" + tag);
}

/**
 * The search page listing the notes with an attribute of this value: `/search?q=status%3Aactive`.
 * A value with spaces is quoted (`with:"Anna B"`).
 */
export function attributeUrl(name: string, value: string): string {
  const v = /[\s"]/.test(value) ? `"${value.replaceAll('"', "")}"` : value;
  return "/search?q=" + encodeURIComponent(`${name.toLowerCase()}:${v}`);
}

/** The search page with this query: `/search?q=is%3Aopen`. */
export function searchUrl(query: string): string {
  return "/search?q=" + encodeURIComponent(query);
}

/** The query of a link to a search (`[[?is:open #garden]]`), from its target; null for any other link, "" for `?` alone. */
export function searchLinkQuery(target: string): string | null {
  const t = target.trim();
  return t.startsWith("?") ? t.slice(1).trim() : null;
}

/** What a note's or a new folder's name given in Helium Notes cannot contain (nameAllowed), as messages list it. */
export const NAME_CHARACTERS = '# [ ] | < > : " ? *';

/**
 * Whether Helium Notes gives a note this path's name (Requirements: 1): not one with a character a
 * wikilink cannot hold (`#`, `|`, `[`, `]`), or that Windows and SMB shares refuse in a file's name
 * (`<>:"|?*` and control characters), as attachments' names. A note already named so, by another
 * tool, an import or an earlier version, is read, edited and moved as any other.
 */
export function noteNameAllowed(path: string): boolean {
  return nameAllowed(noteName(path));
}

/** The same for one name, a note's or a folder's. */
export function nameAllowed(name: string): boolean {
  return !/[#[\]|<>:"?*\u0000-\u001f\u007f]/.test(name);
}

/**
 * Whether the folders of `path` are there, as far as `known` (the paths of notes and files) tells,
 * or have a name Helium Notes may give a new one (nameAllowed). The server looks on the disk.
 */
export function foldersAllowed(path: string, known: readonly string[]): boolean {
  const segments = path.split("/");
  return segments.slice(0, -1).every((segment, i) => {
    if (nameAllowed(segment)) return true;
    const folder = segments.slice(0, i + 1).join("/").toLowerCase() + "/";
    return known.some((p) => p.toLowerCase().startsWith(folder));
  });
}

/** The attachment manager with one file's dialog open: `/settings/attachments?file=…`. */
export function attachmentUrl(path: string): string {
  return "/settings/attachments?file=" + encodeURIComponent(path);
}

/** The API URL of a file (an attachment) in the notes folder. */
export function fileUrl(path: string): string {
  return "/api/file?path=" + encodeURIComponent(path);
}

/** Where a wikilink points: an existing note, or the path a new note would get. */
export interface LinkTarget {
  path: string;
  exists: boolean;
}

/**
 * The note part of a wikilink target, as written: without `#heading`, a leading `/` or `.md`.
 * Empty for a link to a heading of the same note (`[[#Heading]]`).
 */
export function wikilinkPath(target: string): string {
  let t = target.split("#")[0]!.trim().replace(/^\/+/, "");
  if (t.toLowerCase().endsWith(".md")) t = t.slice(0, -3);
  return t;
}

/** The heading part of a wikilink target (`Ideas#Next steps` → `Next steps`), "" without one. */
export function wikilinkHeading(target: string): string {
  const i = target.indexOf("#");
  return i < 0 ? "" : target.slice(i + 1).trim();
}

/**
 * A heading's anchor, the address of its section (`/Garden plan#raised-beds`): its text in
 * lowercase, spaces as `-`, only letters, digits, `-` and `_` kept (any script), as GitHub does.
 * "section" when nothing is left. Two headings with the same text get `-1`, `-2`… after the
 * first (markdown.ts).
 */
export function headingSlug(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
  return slug || "section";
}

/**
 * Resolves a wikilink target (`Ideas`, `Work/Ideas`, `Ideas.md`, `Ideas#Heading`) the way
 * Obsidian does (Requirements: Links):
 * - with a folder, the note at that path, or the only note whose path ends with it;
 * - with a name only, the note with that name; when several have it, the one in the linking
 *   note's folder, otherwise the one nearest the top of the notes folder.
 * Matching ignores case when there is no exact match. A missing note goes in the link's folder,
 * or at the top of the notes folder.
 */
export function resolveWikilink(target: string, from: string, notes: readonly string[]): LinkTarget {
  const t = wikilinkPath(target);
  if (!t) return { path: from, exists: true };
  const found = findByName(t, [noteFolder(from)], notes);
  return found ? { path: found, exists: true } : { path: t, exists: false };
}

/**
 * The path among `paths` that a name or partial path `t` reaches, the way wikilinks resolve
 * (resolveWikilink): with a folder, the path itself or the only one ending with it; with a name
 * only, the one with that name. When several match, the one in the first of `preferred` folders
 * that has one, otherwise the one nearest the top. Exact case first, then ignoring case.
 */
function findByName(t: string, preferred: readonly string[], paths: readonly string[]): string | undefined {
  const pick = (match: (path: string, lower: boolean) => boolean): string | undefined => {
    for (const lower of [false, true]) {
      const found = paths.filter((n) => match(lower ? n.toLowerCase() : n, lower));
      if (found.length === 1) return found[0];
      if (found.length > 1) {
        return (
          preferred.map((folder) => found.find((n) => noteFolder(n) === folder)).find((n) => n !== undefined) ??
          [...found].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))[0]
        );
      }
    }
    return undefined;
  };

  const key = (lower: boolean) => (lower ? t.toLowerCase() : t);
  return t.includes("/")
    ? pick((n, lower) => n === key(lower)) ?? pick((n, lower) => n.endsWith("/" + key(lower)))
    : pick((n, lower) => noteName(n) === key(lower));
}

/** The file part of an embed target (`![[target]]`), as written: trimmed, without a leading `/`. */
export function embedPath(target: string): string {
  return target.trim().replace(/^\/+/, "");
}

/**
 * Resolves an embed, `![[seedlings.png]]` or `![[Projects/attachments/seedlings.png]]`, among
 * the files of the notes folder (paths with their extensions), with the rules of wikilinks
 * (resolveWikilink): the only file with that name; when several have it, the one in the
 * embedding note's folder, then in its `Attachments/` folder (where attaching puts files, its name in any case,
 * Requirements: 29), otherwise the one nearest the top. With a folder, the file at that path or
 * the only one ending with it. A missing file keeps the path as written.
 */
export function resolveEmbed(target: string, from: string, files: readonly string[]): LinkTarget {
  const t = embedPath(target);
  const folder = noteFolder(from);
  const attachments = [ATTACHMENTS_FOLDER, ATTACHMENTS_FOLDER.toLowerCase()].map((dir) => attachmentsFolderOf(folder, dir));
  const found = t ? findByName(t, [folder, ...attachments], files) : undefined;
  return found ? { path: found, exists: true } : { path: t, exists: false };
}

/**
 * The note an embed names, `![[Ideas]]` or `![[Ideas#Next steps]]`, when no file has that name:
 * found as a wikilink finds it (resolveWikilink), and shown as a link to it. A file always wins.
 * Not found when it reaches a file or no note at all: it is then a file, there or missing.
 */
export function resolveEmbedNote(target: string, from: string, files: readonly string[], notes: readonly string[]): LinkTarget {
  if (resolveEmbed(target, from, files).exists) return { path: wikilinkPath(target), exists: false };
  return resolveWikilink(target, from, notes);
}

/**
 * The attachment a wikilink reaches, `[[report.pdf]]` or `[[docs/report.pdf|the report]]`, as
 * Obsidian links to files: its target has an extension and a file has that name, found as an
 * embed finds it (resolveEmbed). The file wins over a note of the same name (`report.pdf.md`),
 * unless the link names the note with `.md` (`[[report.pdf.md]]`). Null when it reaches no file: it is then a link to a note (resolveWikilink).
 */
export function resolveWikilinkFile(target: string, from: string, files: readonly string[]): string | null {
  // `[[report.pdf.md]]` names the note: wikilinkPath drops the `.md`, so look before it does.
  if (/\.md$/i.test(target.split("#")[0]!.trim())) return null;
  const t = wikilinkPath(target);
  if (!/.\.[^.\s]+$/.test(noteName(t))) return null;
  const found = resolveEmbed(t, from, files);
  return found.exists ? found.path : null;
}

/**
 * The shortest wikilink target that resolves to `target` from the note at `from`: its name, or
 * its name with as many folders as it takes (`Work/Ideas`), or its whole path. With
 * `resolveEmbed` and the files, the same for an embed (`![[seedlings.png]]`). One starting with
 * `?` gets a `/` before it, or it would be a link to a search.
 */
export function shortestWikilink(
  target: string,
  from: string,
  notes: readonly string[],
  resolve: (target: string, from: string, paths: readonly string[]) => LinkTarget = resolveWikilink,
): string {
  const written = (t: string) => (t.startsWith("?") ? "/" + t : t);
  const segments = target.split("/");
  for (let k = 1; k < segments.length; k++) {
    const candidate = segments.slice(-k).join("/");
    const found = resolve(candidate, from, notes);
    if (found.exists && found.path === target) return written(candidate);
  }
  return written(target);
}

/**
 * Resolves a relative Markdown link or image source against the note's folder. Returns the path
 * inside the notes folder, or null for links that are not relative (other protocols, absolute
 * paths, anchors) or that would leave the notes folder.
 */
export function resolveRelative(href: string, from: string): string | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/") || href.startsWith("#")) return null;
  let path = href.split(/[?#]/)[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep it as written.
  }
  const parts = noteFolder(from) ? noteFolder(from).split("/") : [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.length ? parts.join("/") : null;
}

/** Whether an address, as a note writes it, is on another site: `https://…`, or `//…`, which the browser completes. */
export function isExternal(address: string): boolean {
  try {
    const url = new URL(address, "http://own.invalid/");
    return /^https?:$/.test(url.protocol) && url.host !== "own.invalid";
  } catch {
    return false; // No address: nothing loads.
  }
}

/** Extensions shown as images (`![…](…)`) when attached; other files get a plain link. */
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp"]);

/** Whether a file is shown as an image, by its extension. */
export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
}

/** What ends a file's name as its extension: 1 to 10 letters or digits, one a letter at least, or a compressed tar's two. */
const EXTENSION = /^(.+?)(\.tar\.(?:gz|bz2|xz|zst|lz|lz4|lzma)|\.(?=\d*[a-z])[a-z\d]{1,10})$/i;

/**
 * An attachment's name and its extension, dot included, as its Rename dialog shows them apart
 * (Requirements: 30): `photo.jpg` → `photo`, `.jpg`; `site.tar.gz` → `site`, `.tar.gz`. A name
 * without an extension is all name: `README`, `Report v1.2`.
 */
export function splitFileName(name: string): { base: string; ext: string } {
  const match = EXTENSION.exec(name);
  return match ? { base: match[1]!, ext: match[2]! } : { base: name, ext: "" };
}

/**
 * The file name for a `base` typed beside its extension. One typed with the name too, in any
 * case, is not doubled (`plan.svg` and `.svg` → `plan.svg`), unless the base is still the
 * `original` one: `scan.pdf.pdf` keeps its name.
 */
export function joinFileName(base: string, ext: string, original: string): string {
  const name = base.trim();
  const doubled = ext !== "" && name !== original && name.length > ext.length && name.toLowerCase().endsWith(ext.toLowerCase());
  return (doubled ? name.slice(0, -ext.length) : name) + ext;
}

/**
 * The Markdown inserted for a file just attached to a note (Requirements: 29), relative to the
 * note, in the attachments folder `dir` the server put it in: `![seedlings](Attachments/seedlings.png)`
 * for an image (its name without the extension as the alternative text),
 * `[seed list.txt](Attachments/seed%20list.txt)` for any other file.
 * Spaces and the characters that would end or break the link are percent-encoded, other
 * characters (accents) are kept, as Obsidian writes them.
 */
export function attachmentMarkdown(name: string, dir = ATTACHMENTS_FOLDER): string {
  const href = dir + "/" + name.replace(/[\s()<>[\]#?%\\]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
  const image = isImageName(name);
  const text = (image ? name.slice(0, name.lastIndexOf(".")) : name).replace(/([[\]\\])/g, "\\$1");
  return `${image ? "!" : ""}[${text}](${href})`;
}

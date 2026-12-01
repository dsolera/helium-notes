/**
 * The name a file gets when it has none of its own (Requirements: 29): a pasted image, or a file
 * shared or picked as "image.jpg", "file" or "blob". Short, without spaces (so its link needs no
 * escaping), with the local date and time: `img-20261201-1430.png`, `file-20261201-1430.pdf`. The
 * server adds a number when the name is taken. Files with a real name keep it, camera names too.
 */

/** Names that say nothing about the file: none, or a generic word with an extension at most. */
const NAMELESS = /^(?:image|img|file|blob|photo|picture|pasted image|untitled|unknown|download)?(?:\.\w+)?$/i;

export function isNameless(name: string): boolean {
  return NAMELESS.test(name.trim());
}

/** The extension: the one the name has, or one from the type ("image/jpeg" → jpg), or bin. */
function extension(name: string, type: string): string {
  const own = /\.(\w+)$/.exec(name.trim())?.[1];
  if (own) return own.toLowerCase();
  const sub = /^[\w-]+\/([\w.+-]+)/.exec(type)?.[1]?.toLowerCase();
  if (!sub) return "bin";
  const known: Record<string, string> = { jpeg: "jpg", "svg+xml": "svg", plain: "txt", quicktime: "mov" };
  return known[sub] ?? (sub.replace(/^x-/, "").replace(/\W.*$/, "") || "bin");
}

export function automaticName(name: string, type: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  const kind = type.startsWith("image/") ? "img" : "file";
  return `${kind}-${stamp}.${extension(name, type)}`;
}

/** The file as it is, or renamed when it has no name of its own. */
export function withName(file: File, now = new Date()): File {
  if (!isNameless(file.name)) return file;
  return new File([file], automaticName(file.name, file.type, now), { type: file.type });
}

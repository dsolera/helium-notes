/** Finding by words, in "Find a setting" (settings-index.ts) and in Help (help.ts). */

/** Lower case, without accents: "Schrift größer" and "schrift grosser" alike but for ß. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Whether every word typed is in `text`, in any order, ignoring case and accents: anywhere in it
 * from three characters on (compound words), at the start of a word when shorter ("ai", "ip").
 * Syntax (`==`, `$$`) is found anywhere, however short.
 */
export function matchesWords(text: string, query: string): boolean {
  const inside = plain(text);
  const starts = " " + inside.replace(/[^\p{L}\p{N}]+/gu, " ");
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => (/^[\p{L}\p{N}]{1,2}$/u.test(word) ? starts.includes(" " + word) : inside.includes(word)));
}

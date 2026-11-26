/**
 * The search query syntax (Requirements: 23), parsed into terms. It knows nothing about how they
 * are searched: the server turns the terms into an index query (search-index.ts). For now:
 *
 * - `word`: notes containing a word that starts with it (`gard` finds "garden");
 * - `"exact phrase"`: notes containing these words in this order (an unclosed quote runs to the end);
 * - `#tag`: notes with this hashtag, or one nested under it (`#project` also finds `#project/x`);
 * - `-` before any of them: notes without it.
 *
 * Every term must match. Later kinds (`name:value`, `due<…`, `is:task`) become new term kinds;
 * until then they are searched as words.
 */
export type Term =
  | { kind: "word"; text: string; negated: boolean }
  | { kind: "phrase"; text: string; negated: boolean }
  | { kind: "tag"; tag: string; negated: boolean };

/** What a hashtag may contain (as in markdown-parse.ts). */
const TAG_CHARS = /^[\p{L}\p{N}_/-]+/u;

export function parseQuery(input: string): Term[] {
  const terms: Term[] = [];
  let i = 0;
  while (i < input.length) {
    if (/\s/.test(input[i]!)) {
      i++;
      continue;
    }
    let negated = false;
    if (input[i] === "-" && i + 1 < input.length && !/\s/.test(input[i + 1]!)) {
      negated = true;
      i++;
    }
    if (input[i] === '"') {
      const end = input.indexOf('"', i + 1);
      const text = input.slice(i + 1, end < 0 ? input.length : end).trim();
      if (text) terms.push({ kind: "phrase", text, negated });
      i = end < 0 ? input.length : end + 1;
      continue;
    }
    if (input[i] === "#") {
      const tag = TAG_CHARS.exec(input.slice(i + 1))?.[0].replace(/[/-]+$/, "");
      if (tag && /\D/.test(tag)) {
        terms.push({ kind: "tag", tag: tag.toLowerCase(), negated });
        i += 1 + tag.length;
        // Anything glued to the tag (`#tag,`) is dropped with it.
        while (i < input.length && !/\s/.test(input[i]!)) i++;
        continue;
      }
    }
    let end = i;
    while (end < input.length && !/\s/.test(input[end]!)) end++;
    terms.push({ kind: "word", text: input.slice(i, end), negated });
    i = end;
  }
  return terms;
}

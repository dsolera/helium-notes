/**
 * The search query syntax (Requirements: 23), parsed into terms. It knows nothing about how they
 * are searched: the server turns the terms into an index query (search-index.ts). For now:
 *
 * - `word`: notes containing a word that starts with it (`gard` finds "garden");
 * - `"exact phrase"`: notes containing these words in this order (an unclosed quote runs to the end);
 * - `#tag`: notes with this hashtag, or one nested under it (`#project` also finds `#project/x`);
 *   `#garden,work` (or `#garden,#work`): with any of these tags;
 * - `name:value`: an attribute with this value (`status:waiting`, `with:"Anna B"`);
 * - `name<value`, `<=`, `>`, `>=`: an attribute compared with the value, as a date, a number or
 *   text (`due<2026-12-31`, `due<today+7`, `due:tomorrow`, `servings>2`);
 * - `has:name`: an attribute with any value;
 * - `is:task`, `is:open`, `is:done`: tasks instead of notes (open or done ones); `is:doing`: in
 *   progress (`[/]`, also open), `is:cancelled` (`[-]`);
 * - `is:note`: every note (`is:note sort=modified` in a widget: the latest notes);
 * - `is:broken`: notes with a link or image whose file is gone, or a relative link to a missing
 *   note; `is:unresolved`: notes with a wikilink to a note that does not exist (yet);
 * - `is:tagged`: notes with at least one tag;
 * - `folder:path`: notes, files and tasks in this folder or one under it (`folder:work` also finds
 *   `work/clients`; `folder:"My stuff"` with spaces); `folder:/`: those at the top of the notes folder;
 * - `-` before any of them: without it; alone, everything else (`-#tag`: every note without the
 *   tag, and every file; `-is:done`: every task not done; `-is:note` lists files);
 *
 * Every term must match. A value starting with `//` is not an attribute: `https://…` is a word.
 */
export type Term =
  | { kind: "word"; text: string; negated: boolean }
  | { kind: "phrase"; text: string; negated: boolean }
  /** Any of `tags` (one, or the alternatives of `#garden,work`). */
  | { kind: "tag"; tags: string[]; negated: boolean }
  | { kind: "attribute"; name: string; op: Comparison; value: string; negated: boolean }
  | { kind: "has"; name: string; negated: boolean }
  | { kind: "is"; what: IsWhat; negated: boolean }
  /** Inside the notes folder, without slashes at the ends; "" for its top (`folder:/`). */
  | { kind: "folder"; folder: string; negated: boolean };

/** What `is:` selects. */
export const IS_VALUES = ["task", "open", "done", "doing", "cancelled", "note", "broken", "unresolved", "tagged"] as const;
export type IsWhat = (typeof IS_VALUES)[number];

export type Comparison = "=" | "<" | "<=" | ">" | ">=";

/** `name` and an operator at the start of a term: `status:`, `due<=`. */
const ATTRIBUTE_START = /^(\p{L}[\p{L}\p{N}_-]*)(<=|>=|<|>|:)/u;

/**
 * An attribute term at the start of `text` (`status:active`, `with:"Anna B"`, `due<today`), with
 * the number of characters it takes; null when `text` does not start with one.
 */
function attributeTerm(text: string, negated: boolean): { term: Term; length: number } | null {
  const m = ATTRIBUTE_START.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length);
  let value: string;
  let length: number;
  if (rest.startsWith('"')) {
    const end = rest.indexOf('"', 1);
    value = rest.slice(1, end < 0 ? rest.length : end).trim();
    length = m[0].length + (end < 0 ? rest.length : end + 1);
  } else {
    value = /^\S*/.exec(rest)![0];
    length = m[0].length + value.length;
  }
  if (!value || value.startsWith("//")) return null;
  const name = m[1]!.toLowerCase();
  const op = m[2] === ":" ? "=" : (m[2] as Comparison);
  if (op === "=" && name === "has" && /^\p{L}[\p{L}\p{N}_-]*$/u.test(value)) {
    return { term: { kind: "has", name: value.toLowerCase(), negated }, length };
  }
  if (op === "=" && name === "is" && (IS_VALUES as readonly string[]).includes(value.toLowerCase())) {
    return { term: { kind: "is", what: value.toLowerCase() as IsWhat, negated }, length };
  }
  if (op === "=" && name === "folder") {
    return { term: { kind: "folder", folder: value.replace(/^\/+|\/+$/g, ""), negated }, length };
  }
  return { term: { kind: "attribute", name, op, value, negated }, length };
}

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
        const tags = [tag.toLowerCase()];
        i += 1 + tag.length;
        // Alternatives: `#garden,work` or `#garden,#work`, any of them.
        for (;;) {
          const m = /^,#?([\p{L}\p{N}_/-]+)/u.exec(input.slice(i));
          const next = m?.[1]!.replace(/[/-]+$/, "");
          if (!m || !next || !/\D/.test(next)) break;
          if (!tags.includes(next.toLowerCase())) tags.push(next.toLowerCase());
          i += m[0].length;
        }
        terms.push({ kind: "tag", tags, negated });
        // Anything else glued to the tag (`#tag,` or `#tag.`) is dropped with it.
        while (i < input.length && !/\s/.test(input[i]!)) i++;
        continue;
      }
    }
    const attribute = attributeTerm(input.slice(i), negated);
    if (attribute) {
      terms.push(attribute.term);
      i += attribute.length;
      continue;
    }
    let end = i;
    while (end < input.length && !/\s/.test(input[end]!)) end++;
    terms.push({ kind: "word", text: input.slice(i, end), negated });
    i = end;
  }
  return terms;
}

/**
 * How notes found by a search are ordered (query widgets' `sort`, the search page's `&sort=`):
 * best match first, by name, or the most recently changed first. Tasks always go by due date.
 */
export const SORTS = ["relevance", "name", "modified"] as const;
export type Sort = (typeof SORTS)[number];

/** A sort from an address or a widget, or null when it is not one. */
export function parseSort(value: string | null | undefined): Sort | null {
  return SORTS.find((s) => s === value) ?? null;
}

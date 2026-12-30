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
 * - `changed:today`, `changed>today-7`, `changed<2026-01-01`: notes (and the tasks in them) whose
 *   file last changed on, after or before a date, by the file's modification time; a built-in,
 *   not an attribute (a note's own `[changed: …]` cannot be searched);
 * - `has:name`: an attribute with any value;
 * - `is:task`, `is:open`, `is:done`: tasks instead of notes (open or done ones); `is:doing`: in
 *   progress (`[/]`, also open), `is:cancelled` (`[-]`);
 * - `is:note`: every note (`is:note sort=modified` in a widget: the latest notes);
 * - `is:broken`: notes with a link or image whose file is gone, or a relative link to a missing
 *   note; `is:unresolved`: notes with a wikilink to a note that does not exist (yet);
 * - `is:tagged`: notes with at least one tag;
 * - `near:45.464,9.19`: notes and tasks with a `[location: …]` within a kilometre of that place;
 *   `near:45.464,9.19,500m` (or `,2km`, or `,300` in metres) within that distance;
 *   `near:here` (`near:here,2km`): around this device, which the client puts in before asking;
 * - `folder:path`: notes, files and tasks in this folder or one under it (`folder:Work` also finds
 *   `Work/Clients`; `folder:"My stuff"` with spaces); `folder:/`: those at the top of the notes folder;
 * - `in:"Garden plan"`: that note alone, or with a task term the tasks in it, named as a
 *   `[[wikilink]]` would name it, by name or path; `in:this`: see `this` below;
 * - `links-to:"Garden plan"`: notes linking to that note (or attachment: `links-to:report.pdf`),
 *   named as a `[[wikilink]]` would name it, by name or path; `linked-from:"Garden plan"`: the
 *   notes and files it links to. `this` in a query widget, here and in `in:`: the note it is in,
 *   which the client puts in before asking (withThisNote);
 * - `-` before any of them: without it; alone, everything else (`-#tag`: every note without the
 *   tag, and every file; `-is:done`: every task not done; `-is:note` lists files);
 *
 * - `OR` (in capitals, on its own) between two terms: either of them (`#garden OR #work`,
 *   `status:waiting OR status:blocked`). It joins only the terms beside it, so the other terms
 *   still apply to both: `is:open #garden OR #work` is the open tasks with either tag;
 * - `( … )`: the terms inside, all of them, as one term, to put several on one side of an `OR`
 *   (`(#garden is:open) OR #work`) or to leave them out together (`-(#garden is:done)`). A `(`
 *   with no `)` to close it is part of a word.
 *
 * Every term must match. A value starting with `//` is not an attribute: `https://…` is a word.
 * Lowercase `or`, and `"OR"` in quotes, are words; an `OR` with no term on one side is dropped.
 */
import { formatLocation, parseLocation, type Location } from "./location";

export type Term =
  | { kind: "word"; text: string; negated: boolean }
  | { kind: "phrase"; text: string; negated: boolean }
  /** Any of `tags` (one, or the alternatives of `#garden,work`). */
  | { kind: "tag"; tags: string[]; negated: boolean }
  | { kind: "attribute"; name: string; op: Comparison; value: string; negated: boolean }
  | { kind: "has"; name: string; negated: boolean }
  | { kind: "is"; what: IsWhat; negated: boolean }
  /** Inside the notes folder, without slashes at the ends; "" for its top (`folder:/`). */
  | { kind: "folder"; folder: string; negated: boolean }
  /** `in:`: the note `note` names, as a wikilink does, and its tasks; `this` until the client fills it in. */
  | { kind: "in"; note: string; negated: boolean }
  /**
   * `links-to:` (direction `to`: notes linking to `target`) or `linked-from:` (`from`: what
   * `target` links to), `target` named as in a wikilink; `this` until the client fills it in.
   */
  | { kind: "links"; direction: "to" | "from"; target: string; negated: boolean }
  /** A `location` attribute within `radius` metres of a place; `here`: this device, not known yet. */
  | { kind: "near"; place: Location | "here"; radius: number; negated: boolean }
  /** Terms joined by `OR`: at least two, any of them (never another `any`: a chain is one). */
  | { kind: "any"; terms: Term[]; negated: boolean }
  /** `( … )`: at least two terms, all of them; only where it is not the same as its terms alone. */
  | { kind: "all"; terms: Term[]; negated: boolean };

/** What `is:` selects. */
export const IS_VALUES = ["task", "open", "done", "doing", "cancelled", "note", "broken", "unresolved", "tagged"] as const;
export type IsWhat = (typeof IS_VALUES)[number];

/**
 * `is:` values that filter notes (by their links, or by having a tag) rather than choosing what
 * is searched.
 */
export const LINK_FILTERS: ReadonlySet<string> = new Set(["broken", "unresolved", "tagged"]);

/** The terms inside an `OR` or a group, each negated when an odd number of `-` apply to it. */
export function leaves(t: Term, negated = false): Term[] {
  if (t.kind === "any" || t.kind === "all") return t.terms.flatMap((x) => leaves(x, negated !== t.negated));
  return [negated ? { ...t, negated: !t.negated } : t];
}

/** Whether a term makes the search one of tasks: `is:task`, `is:open`, `-is:done`, not `-is:task`. */
export function choosesTasks(t: Term): boolean {
  return t.kind === "is" && !LINK_FILTERS.has(t.what) && t.what !== "note" && !(t.negated && t.what === "task");
}

/**
 * Whether a search finds tasks rather than notes and files: one of its terms, anywhere (inside an
 * `OR` or a group too), chooses tasks, as the server decides (search-index.ts). The Widget dialog
 * shows a task search's settings only.
 */
export function searchesTasks(query: string): boolean {
  return parseQuery(query).flatMap((t) => leaves(t)).some(choosesTasks);
}

export type Comparison = "=" | "<" | "<=" | ">" | ">=";

/** `near:` without a distance: a kilometre, a walk. */
export const NEAR_RADIUS_M = 1000;

/**
 * The value of `near:` (`45.464,9.19`, `45.464,9.19,500m`, `here`, `here,2km`); null when it is
 * not one, so `near:the station` stays an attribute called `near`. Distances in metres, or with
 * `m` or `km`; above zero, at most half the Earth's circumference.
 */
export function parseNear(value: string): { place: Location | "here"; radius: number } | null {
  const m = /^(here|-?[\d.]+,-?[\d.]+)(?:,(\d+(?:\.\d+)?)(m|km)?)?$/i.exec(value.replace(/\s+/g, ""));
  if (!m) return null;
  const place = m[1]!.toLowerCase() === "here" ? "here" : parseLocation(m[1]!);
  if (!place) return null;
  const radius = m[2] === undefined ? NEAR_RADIUS_M : Number(m[2]) * (m[3]?.toLowerCase() === "km" ? 1000 : 1);
  return radius > 0 && radius <= 20_000_000 ? { place, radius } : null;
}

/** Writes a `near:` term back, with `here` replaced by `place` (the client, before searching). */
export function nearValue(place: Location, radius: number): string {
  const at = formatLocation(place).replace(" ", "");
  return radius === NEAR_RADIUS_M ? at : `${at},${radius >= 1000 && radius % 1000 === 0 ? `${radius / 1000}km` : `${radius}m`}`;
}

/** The name of the term for one note (an attribute of this name cannot be searched). */
export const IN_NOTE = "in";
/** The link terms' names (an attribute of either name cannot be searched). */
export const LINKS_TO = "links-to";
export const LINKED_FROM = "linked-from";

/** A note's path as the value of `in:`, `links-to:` or `linked-from:`: in quotes when it has spaces. */
export function linkTermValue(path: string): string {
  return /[\s()]/.test(path) ? `"${path}"` : path;
}

/** The search for the notes linking to `path` (`to`), or for what it links to (`from`). */
export function linkSearch(direction: "to" | "from", path: string): string {
  return `${direction === "to" ? LINKS_TO : LINKED_FROM}:${linkTermValue(path)}`;
}

/** `in:this`, `links-to:this` and `linked-from:this` as terms of their own (in parentheses too). */
const THIS_NOTE = /(^|[\s(])(-?(?:in|links-to|linked-from):)this(?=[\s)]|$)/gi;

/** Whether the query names `this` note, in `in:` or a link term. */
export function hasThisNote(query: string): boolean {
  return new RegExp(THIS_NOTE.source, "i").test(query);
}

/** The query with `path` in place of `this` in `in:` and its link terms (a query widget's own note). */
export function withThisNote(query: string, path: string): string {
  return query.replace(THIS_NOTE, (_all, space: string, prefix: string) => `${space}${prefix}${linkTermValue(path)}`);
}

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
  if (op === "=" && name === "near") {
    const near = parseNear(value);
    if (near) return { term: { kind: "near", ...near, negated }, length };
  }
  if (op === "=" && (name === LINKS_TO || name === LINKED_FROM)) {
    return { term: { kind: "links", direction: name === LINKS_TO ? "to" : "from", target: value, negated }, length };
  }
  if (op === "=" && name === IN_NOTE) {
    return { term: { kind: "in", note: value, negated }, length };
  }
  if (op === "=" && name === "folder") {
    return { term: { kind: "folder", folder: value.replace(/^\/+|\/+$/g, ""), negated }, length };
  }
  return { term: { kind: "attribute", name, op, value, negated }, length };
}

/** What a hashtag may contain (as in markdown-parse.ts). */
const TAG_CHARS = /^[\p{L}\p{N}_/-]+/u;

export function parseQuery(input: string): Term[] {
  const items: (Term | "OR")[] = [];
  let i = 0;
  while (i < input.length) {
    if (/\s/.test(input[i]!)) {
      i++;
      continue;
    }
    // `OR` alone: joins the terms on either side.
    if (/^OR(?=[\s(]|$)/.test(input.slice(i, i + 3))) {
      items.push("OR");
      i += 2;
      continue;
    }
    let negated = false;
    if (input[i] === "-" && i + 1 < input.length && !/\s/.test(input[i + 1]!)) {
      negated = true;
      i++;
    }
    if (input[i] === "(") {
      const close = closingParen(input, i);
      if (close >= 0) {
        const group = groupTerm(parseQuery(input.slice(i + 1, close)), negated);
        if (group) items.push(group);
        i = close + 1;
        continue;
      }
    }
    if (input[i] === '"') {
      const end = input.indexOf('"', i + 1);
      const text = input.slice(i + 1, end < 0 ? input.length : end).trim();
      if (text) items.push({ kind: "phrase", text, negated });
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
        items.push({ kind: "tag", tags, negated });
        // Anything else glued to the tag (`#tag,` or `#tag.`) is dropped with it.
        while (i < input.length && !/\s/.test(input[i]!)) i++;
        continue;
      }
    }
    const attribute = attributeTerm(input.slice(i), negated);
    if (attribute) {
      items.push(attribute.term);
      i += attribute.length;
      continue;
    }
    let end = i;
    while (end < input.length && !/\s/.test(input[end]!)) end++;
    items.push({ kind: "word", text: input.slice(i, end), negated });
    i = end;
  }
  return joinAlternatives(items);
}

/**
 * Where the `(` at `start` is closed, or -1 when it is not: nested parentheses counted, quoted
 * text skipped (an unclosed quote runs to the end, as in a term).
 */
function closingParen(input: string, start: number): number {
  let depth = 0;
  for (let i = start; i < input.length; i++) {
    const c = input[i]!;
    if (c === '"') {
      const end = input.indexOf('"', i + 1);
      if (end < 0) return -1;
      i = end;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/** The terms of a `( … )` as one term: a single one as itself, none as nothing. */
function groupTerm(terms: Term[], negated: boolean): Term | null {
  if (!terms.length) return null;
  if (terms.length > 1) return { kind: "all", terms, negated };
  const only = terms[0]!;
  return negated ? { ...only, negated: !only.negated } : only;
}

/** Terms with `OR` between them made one `any` term; an `OR` without a term on both sides is dropped. */
function joinAlternatives(items: (Term | "OR")[]): Term[] {
  const terms: Term[] = [];
  let joining = false;
  for (const item of items) {
    if (item === "OR") {
      joining = terms.length > 0;
      continue;
    }
    const last = terms.at(-1);
    if (joining && last) {
      const alternatives = (t: Term) => (t.kind === "any" && !t.negated ? t.terms : [t]);
      terms[terms.length - 1] = { kind: "any", terms: [...alternatives(last), ...alternatives(item)], negated: false };
    } else terms.push(item);
    joining = false;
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

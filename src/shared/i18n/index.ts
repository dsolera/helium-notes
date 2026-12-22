/**
 * The interface's text (Requirements: 54). Every sentence, label and message the interface shows
 * comes from a catalog: English (en.ts) is the source, and a translation must have every one of
 * its keys (TypeScript checks, and i18n.test.ts checks the placeholders). Code asks for text by
 * key: `t("footer.linkedFrom", { count: 3 })`.
 *
 * - **Placeholders** are named, in braces: `Restored {name}.` Their values are given by name, and
 *   TypeScript knows which each message takes. Numbers are written in the form chosen for numbers
 *   (shared/format.ts). Sentences are whole in the catalog: never built by joining fragments,
 *   since word order differs between languages.
 * - **Counts** are messages with plural forms, `{ zero?, one?, two?, few?, many?, other }`: `zero`
 *   when the count is 0 and the message has one (English says "No links", not "0 links"), else
 *   the form the language's rules choose (`Intl.PluralRules`), else `other`. The count is `{count}`.
 * - **Nodes** (a link inside a sentence) go in with `tNodes`, which returns the text around them.
 *
 * Never translated (Requirements: 54): syntax (tags, attributes, `is:open`, widget settings,
 * placeholders in templates), special names (Home, Default, Journal, Attachments), config.yaml's
 * keys, the server's log, the MCP and REST interfaces. They are written as they are, or as
 * placeholders' values, never in the catalog's text to translate.
 */
import { formatNumber } from "../format";
import en from "./en";

export type Plural = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Message = string | Plural;
export type Catalog = typeof en;
export type Key = keyof Catalog;

/** A translation: every key of the English catalog, a plural where English has one. */
export type Translation = { [K in Key]: Catalog[K] extends string ? string : Plural };

/** The names in braces in a message: `{name}` and `{count}`. */
type Names<S> = S extends `${string}{${infer P}}${infer R}` ? Word<P> | Names<R> : never;
/** A placeholder's name is a word, as `t` reads them (`\w+`): `{{date}}` or `{ icon: … }` in a message are text. */
type Word<P extends string> = P extends "" | `${string}${" " | "{" | "+" | "-" | ":" | "." | '"' | "," | "|" | "/"}${string}` ? never : P;
type MessageNames<M> = M extends string ? Names<M> : M extends Plural ? Names<M[keyof M & string]> | "count" : never;
type Value = string | number;
/** What a message's placeholders take: nothing, or each name's value (`count` a number). */
export type Vars<K extends Key> = { [N in MessageNames<Catalog[K]>]: N extends "count" ? number : Value };
/** The keys of messages without placeholders, which tables of names can hold and `t` take alone. */
export type PlainKey = { [K in Key]: [MessageNames<Catalog[K]>] extends [never] ? K : never }[Key];
type Args<K extends Key> = [MessageNames<Catalog[K]>] extends [never] ? [] : [vars: Vars<K>];
type NodeArgs<K extends Key> = [vars: { [N in MessageNames<Catalog[K]>]: N extends "count" ? number : Value | Node }];

let language = "en";
let catalog: Record<string, Message> = en;
let rules = new Intl.PluralRules("en");

/** The interface's language tag, `en` until another is set. */
export function currentLanguage(): string {
  return language;
}

/** Uses `translation` from now on, for the language `tag` (its plural rules); keys it lacks fall back to English. */
export function setLanguage(tag: string, translation: Partial<Translation> = {}): void {
  language = tag;
  catalog = { ...en, ...translation };
  rules = new Intl.PluralRules(tag);
}

/** The message's text for `count`: its zero form for 0 if it has one, else the language's form. */
function pick(message: Message, count: unknown): string {
  if (typeof message === "string") return message;
  if (typeof count !== "number") return message.other;
  if (count === 0 && message.zero !== undefined) return message.zero;
  return message[rules.select(count) as keyof Plural] ?? message.other;
}

const show = (value: Value) => (typeof value === "number" ? formatNumber(value) : value);

/** A message's text, its placeholders filled. */
export function t<K extends Key>(key: K, ...args: Args<K>): string {
  const vars = (args[0] ?? {}) as Record<string, Value>;
  return pick(catalog[key] ?? en[key], vars.count).replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? show(vars[name]!) : all));
}

/** A message as text and nodes, for a sentence holding an element (a link): `[ "See ", <a>, " for more." ]`. */
export function tNodes<K extends Key>(key: K, ...args: NodeArgs<K>): (string | Node)[] {
  const vars = args[0] as Record<string, Value | Node>;
  const parts: (string | Node)[] = [];
  const text = pick(catalog[key] ?? en[key], vars.count);
  let last = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    const value = vars[m[1]!];
    if (value === undefined) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(typeof value === "object" ? value : show(value));
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Items joined as the language joins a list: `a, b and c` (conjunction), `a, b or c`
 * (disjunction), or `a, b, c` (unit: parts of one count, "3 added, 2 replaced").
 */
export function joinList(items: string[], type: "conjunction" | "disjunction" | "unit" = "conjunction"): string {
  // Helium Notes' English has no comma before the last "and" or "or": British English's lists.
  const tag = language === "en" ? "en-GB" : language;
  return new Intl.ListFormat(tag, { style: type === "unit" ? "short" : "long", type }).format(items);
}

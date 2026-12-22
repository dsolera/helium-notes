import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from "yaml";

/**
 * YAML frontmatter (Requirements: 44): a block at the very top of a note, between a `---` line
 * and the next `---` (or `...`) line, holding a YAML mapping, as Obsidian, Hugo, Jekyll and
 * others write it. Helium Notes reads it as data only: its keys are the note's attributes, and
 * `tags` (or `tag`) its hashtags. No key changes how Helium Notes behaves, and Helium Notes never
 * writes it. Shared by both parsers (markdown-parse.ts, markdown-syntax.ts), so they agree on
 * where it ends.
 */
export interface Frontmatter {
  /** The lines it takes from the top of the note, both `---` lines included. */
  lines: number;
  properties: FrontmatterProperty[];
  /**
   * Values that are neither attributes nor tags (nested values, keys that are not attribute
   * names, words that are not tags): not shown, but found by a search, as comments are.
   */
  hidden: string[];
}

export interface FrontmatterProperty {
  /** The line of its key, from the top of the note (0 is the opening `---`). */
  line: number;
  /** `tags`: hashtags, without `#`. `attribute`: values of the attribute `name`. */
  kind: "tags" | "attribute";
  /** The attribute's name: the key, spaces made `-`. */
  name: string;
  /** Not empty, white space collapsed. */
  values: string[];
}

const OPEN = /^---[ \t]*$/;
const CLOSE = /^(?:---|\.\.\.)[ \t]*$/;
/** The attribute names `[name: value]` takes (markdown-parse.ts). */
const NAME = /^\p{L}[\p{L}\p{N}_-]*$/u;
/** A whole hashtag, without `#` (hashtagRule in markdown-parse.ts). */
const TAG = /^[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u;

/**
 * The note's frontmatter, or null when it has none: the note does not start with a `---` line,
 * no closing line follows, or what is between them is not a YAML mapping (then it is Markdown,
 * as it always was: a rule, a paragraph, perhaps a heading). A mapping with errors still counts,
 * with what the YAML parser made of it: a key being typed (`sta`, its colon not there yet) must
 * not turn the block into a heading for a moment, and an imported note with a small mistake
 * keeps its properties. Empty (`---` then `---`) is a frontmatter with nothing in it. Scalars are read as written (the YAML failsafe
 * schema): `1.50` stays `1.50`, `2026-12-10` a date as typed, `true` a word.
 */
export function readFrontmatter(source: string): Frontmatter | null {
  if (!source.startsWith("---")) return null;
  const lines = source.split("\n", 2000).map((l) => l.replace(/\r$/, ""));
  if (!OPEN.test(lines[0]!)) return null;
  const end = lines.findIndex((l, i) => i > 0 && CLOSE.test(l));
  if (end < 0) return null;
  const counter = new LineCounter();
  const doc = parseDocument(lines.slice(1, end).join("\n"), { schema: "failsafe", lineCounter: counter, uniqueKeys: false });
  if (doc.contents !== null && !isMap(doc.contents)) return null;
  const properties: FrontmatterProperty[] = [];
  const hidden: string[] = [];
  for (const pair of isMap(doc.contents) ? doc.contents.items : []) {
    if (!isScalar(pair.key)) continue;
    const key = clean(String(pair.key.value ?? ""));
    // Lines of the YAML text count from 1, which is the note's line 1.
    const line = counter.linePos(pair.key.range?.[0] ?? 0).line;
    const items = isSeq(pair.value) ? pair.value.items : null;
    const scalars = isScalar(pair.value) ? [pair.value] : items?.every((n) => isScalar(n)) ? items.filter((n) => isScalar(n)) : null;
    const values = (scalars ?? []).map((s) => clean(String(s.value ?? ""))).filter(Boolean);
    const name = key.replace(/\s+/g, "-");
    if (!scalars || !NAME.test(name)) {
      hidden.push(...[key, ...texts(pair.value as Node | null)].filter(Boolean));
      continue;
    }
    if (/^tags?$/i.test(name)) {
      // A list, or one string of tags separated by commas or spaces, `#` or not, as Obsidian takes them.
      const words = values.flatMap((v) => v.split(/[\s,]+/)).map((w) => w.replace(/^#/, "").replace(/[/-]+$/, ""));
      const tags = words.filter((w) => TAG.test(w) && /\D/.test(w));
      hidden.push(...words.filter((w) => w && !tags.includes(w)));
      if (tags.length) properties.push({ line, kind: "tags", name, values: tags });
    } else if (values.length) properties.push({ line, kind: "attribute", name, values });
  }
  return { lines: end + 1, properties, hidden };
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Every scalar inside a value, as text. */
function texts(node: Node | null): string[] {
  if (!node) return [];
  if (isScalar(node)) return [clean(String(node.value ?? ""))];
  if (isSeq(node)) return node.items.flatMap((n) => texts(n as Node));
  if (isMap(node)) return node.items.flatMap((p) => [...texts(p.key as Node), ...texts(p.value as Node)]);
  return [];
}

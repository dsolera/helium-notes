/**
 * Icon suggestions while editing (Requirements: 51): right after `icon:`, where an icon can be
 * written (icons.ts), Font Awesome Free's icons are offered, each drawn beside its name, narrowing
 * as more is typed. An icon is found by its name, by a word of it (`shopping` offers
 * `cart-shopping`), and by Font Awesome's own search terms and old names (icon-terms.json:
 * `money` offers `dollar-sign`). An icon with an outline style is offered that way too, right
 * after itself (`bell/outline`), and only those once `/` is typed. In text and in Mermaid
 * diagrams, never in other code or an address.
 *
 * The sets and the terms are loaded the first time the suggestions open (the same chunks view
 * mode draws icons from, kept by the service worker once used); offline before then, none.
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { IconifyJSON } from "@iconify/types";
import { ICON_PATTERN, iconSet, iconSvg } from "../shared/icons";

/** `icon:` and the name typed so far (and `/outline` begun), right before the cursor. */
const TYPED = /(?<![\p{L}\p{N}_&/#.:-])icon:([a-z0-9-]*)(?:\/([a-z]*))?$/u;
/** The rest of a name after the cursor, while editing one in the middle. */
const REST = /^[a-z0-9-]*(?:\/[a-z]*)?/;
/** Where `icon:` is code, an address or an image's text, never an icon. */
const NOT_TEXT = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText", "URL", "Autolink", "Image", "HTMLBlock", "HTMLTag", "Comment", "CommentBlock"]);

/** An icon suggestion: what it draws, for the row (iconOption). */
export interface IconCompletion extends Completion {
  icon: { set: IconifyJSON; name: string };
}

/** Every icon Helium Notes suggests: its name, terms and styles. */
export interface IconEntry {
  name: string;
  terms: readonly string[];
  /** Only in the brands set. */
  brand: boolean;
  /** Also in the regular set, written `/outline`. */
  outline: boolean;
}

/** Whether an `icon:` starting at `from` is an icon there: in text or a ```mermaid block, not in other code or an address. */
function iconPlace(state: EditorState, from: number): boolean {
  let code = false;
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(from, 1); node; node = node.parent) {
    const info = node.name === "FencedCode" ? node.getChild("CodeInfo") : null;
    if (info && state.sliceDoc(info.from, info.to).trim().toLowerCase() === "mermaid") return true;
    if (NOT_TEXT.has(node.name)) code = true;
  }
  return !code;
}

/**
 * The icon the cursor or the selection is on, whole (`icon:bell/outline`), or null. Either end
 * counts, as a tap on a phone puts the cursor at a word's start or end.
 */
export function iconAtSelection(state: EditorState): { from: number; to: number; name: string; outline: boolean } | null {
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  for (const m of line.text.matchAll(ICON_PATTERN)) {
    const start = line.from + m.index;
    const end = start + m[0].length;
    if (from >= start && to <= end && iconPlace(state, start)) return { from: start, to: end, name: m[1]!, outline: !!m[2] };
  }
  return null;
}

/**
 * Where an icon being typed starts (after `icon:`), what is typed, and whether `/` is (`outline`:
 * what follows it), or null when the cursor is not in one. In a ```mermaid block too, where
 * `icon:` is a diagram's icon.
 */
export function iconBeforeCursor(state: EditorState, pos: number): { from: number; to: number; name: string; outline: string | null } | null {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const m = TYPED.exec(before);
  if (!m) return null;
  const from = line.from + m.index + "icon:".length;
  if (!iconPlace(state, line.from + m.index)) return null;
  const rest = REST.exec(state.sliceDoc(pos, line.to))![0];
  return { from, to: pos + rest.length, name: m[1]!, outline: m[2] ?? null };
}

/**
 * How well an icon matches what is typed: 0 its name, 1 the start of its name, 2 the start of a
 * word of it, 3 inside it, 4 the start of one of its terms or of a word in one; null for none.
 * With the term that matched, to show beside it.
 */
export function iconMatch(entry: IconEntry, typed: string): { rank: number; term?: string } | null {
  const { name } = entry;
  if (!typed) return { rank: 1 };
  if (name === typed) return { rank: 0 };
  if (name.startsWith(typed)) return { rank: 1 };
  if (name.split("-").some((w) => w.startsWith(typed)) || name.includes(`-${typed}`)) return { rank: 2 };
  if (name.includes(typed)) return { rank: 3 };
  const words = typed.replaceAll("-", " ");
  const term = entry.terms.find((t) => t.startsWith(words) || t.split(" ").some((w) => w.startsWith(words)));
  return term ? { rank: 4, term } : null;
}

/**
 * The icons matching what is typed, best first (then brands after the others, shorter names
 * first, then by name; by name only while nothing is typed), with the term that matched; only
 * those with an outline style when `outlineOnly`. The suggestions and the Icon dialog's search.
 */
export function rankIcons(entries: readonly IconEntry[], typed: string, outlineOnly = false): { entry: IconEntry; term?: string }[] {
  const found: { entry: IconEntry; rank: number; term?: string }[] = [];
  for (const entry of entries) {
    if (outlineOnly && !entry.outline) continue;
    const match = iconMatch(entry, typed);
    if (match) found.push({ entry, ...match });
  }
  // Nothing typed yet: every icon, by name.
  const byName = (a: IconEntry, b: IconEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  found.sort(
    (a, b) =>
      a.rank - b.rank ||
      (typed ? Number(a.entry.brand) - Number(b.entry.brand) || a.entry.name.length - b.entry.name.length : 0) ||
      byName(a.entry, b.entry),
  );
  return found.map(({ entry, term }) => ({ entry, term }));
}

/**
 * The suggestions for what is typed (rankIcons): each icon, followed by its outline style when it
 * has one; only the outline styles after `/`.
 */
export function iconOptions(entries: readonly IconEntry[], typed: string, outline: string | null, sets: { fa: IconifyJSON; regular: IconifyJSON }): IconCompletion[] {
  if (outline !== null && !"outline".startsWith(outline)) return [];
  const out: IconCompletion[] = [];
  for (const { entry, term } of rankIcons(entries, typed, outline !== null)) {
    const detail = [entry.brand ? "brand" : "", term ? `“${term}”` : ""].filter(Boolean).join(" ") || undefined;
    if (outline === null) out.push({ label: entry.name, detail, type: "icon", icon: { set: sets.fa, name: entry.name } });
    if (entry.outline) out.push({ label: `${entry.name}/outline`, detail: term ? `“${term}”` : undefined, type: "icon", icon: { set: sets.regular, name: entry.name } });
  }
  return out;
}

/** The icon drawn at the start of a suggestion's row (autocompletion's addToOptions, editor.ts). */
export function iconOption(completion: Completion): Node | null {
  const icon = (completion as Partial<IconCompletion>).icon;
  if (!icon) return null;
  const span = document.createElement("span");
  span.className = "cm-completionIcon-svg";
  // Safe: the bundled set's markup (icons.ts).
  span.innerHTML = iconSvg(icon.set, icon.name) ?? "";
  return span;
}

/** The icons, their terms and the sets they are drawn from. */
export interface IconData {
  entries: IconEntry[];
  fa: IconifyJSON;
  regular: IconifyJSON;
}

let data: Promise<IconData> | null = null;

/**
 * The icons, their terms and sets, loaded once for the suggestions and the Icon dialog; offline
 * before the first use, tried again next time.
 */
export function iconData(): Promise<IconData> {
  if (!data) {
    data = loadIcons();
    data.catch(() => (data = null));
  }
  return data;
}

async function loadIcons(): Promise<IconData> {
  const [fa, solid, regular, terms] = await Promise.all([
    iconSet("fa"),
    iconSet("fas"),
    iconSet("far"),
    import("./icon-terms.json").then((m) => m.default as Record<string, string[]>),
  ]);
  return { entries: iconEntries(terms, fa, solid, regular), fa, regular };
}

/** The icons of the terms table that `fa` draws, with their styles. */
export function iconEntries(terms: Record<string, readonly string[]>, fa: IconifyJSON, solid: IconifyJSON, regular: IconifyJSON): IconEntry[] {
  return Object.entries(terms)
    .filter(([name]) => fa.icons[name])
    .map(([name, t]) => ({ name, terms: t, brand: !solid.icons[name], outline: !!regular.icons[name] }));
}

/** The completion source: the icons, filtered and ranked here (iconOptions) as more is typed. */
export function iconCompletion(): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const found = iconBeforeCursor(context.state, context.pos);
    if (!found) return null;
    const loaded = await iconData().catch(() => null);
    if (!loaded || context.aborted) return null;
    const options = iconOptions(loaded.entries, found.name, found.outline, loaded);
    if (!options.length) return null;
    return { from: found.from, to: found.to, options, filter: false };
  };
}

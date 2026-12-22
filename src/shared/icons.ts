/**
 * Icons (Requirements: 46, 51): Font Awesome Free 7 (CC BY 4.0, Fonticons, Inc.), bundled as
 * Iconify sets and loaded the first time one is used, by its prefix. Drawn as SVG paths, never as
 * a font or from a CDN.
 *
 * In notes, Helium Notes' own syntax, `icon:car` (solid, then brands: `icon:github`) and
 * `icon:bell/outline` (Font Awesome's regular style), with Font Awesome's names as they are. The
 * prefix is Helium Notes', so the notes name no library. In diagrams, `icon:` too, rewritten to
 * Mermaid's own syntax before drawing (diagramSource), which also works as written: `fa:fa-car`
 * in a label, `A@{ icon: "fa:car" }` for an icon shape. `fa` and `fas` are the solid set, `far`
 * the regular one, `fab` the brands; `fa` also finds a brand (`fa:fa-github`), as Font Awesome 4
 * had no separate brands set and Mermaid's examples still write them so. The Pro sets (`fal`,
 * `fak`) cannot be bundled.
 *
 * The parser reads `icon:` in notes (markdown-parse.ts), the browser draws them (icon-draw.ts)
 * and registers the sets with Mermaid (diagrams.ts), the editor colours and suggests them
 * (markdown-syntax.ts, icon-completion.ts), and the server checks the names an agent writes
 * (icon-check.ts, diagram-check.ts).
 */
import type { IconifyJSON } from "@iconify/types";

const solid = () => import("@iconify-json/fa7-solid").then((m) => m.icons);
const regular = () => import("@iconify-json/fa7-regular").then((m) => m.icons);
const brands = () => import("@iconify-json/fa7-brands").then((m) => m.icons);

/** Each prefix Helium Notes draws, with the sets it looks in, in order. */
const PACKS: Record<string, (() => Promise<IconifyJSON>)[]> = {
  fa: [solid, brands],
  fas: [solid],
  far: [regular],
  fab: [brands],
};

export const ICON_PREFIXES: readonly string[] = Object.keys(PACKS);

/** Font Awesome's prefixes for its Pro sets, which Helium Notes does not have. */
const PRO_PREFIXES = new Set(["fal", "fak"]);

const loaded = new Map<string, Promise<IconifyJSON>>();

/** The icons of a prefix, as one Iconify set (the first set's icon wins a name in two). */
export function iconSet(prefix: string): Promise<IconifyJSON> {
  let set = loaded.get(prefix);
  if (!set) {
    const loaders = PACKS[prefix];
    if (!loaders) return Promise.reject(new Error(`No icon set "${prefix}"`));
    set = Promise.all(loaders.map((load) => load())).then((sets) => ({
      ...sets[0]!,
      prefix,
      icons: Object.assign({}, ...sets.toReversed().map((s) => s.icons)),
    }));
    // A failed load (offline, the chunk not kept) is tried again next time.
    set.catch(() => loaded.delete(prefix));
    loaded.set(prefix, set);
  }
  return set;
}

/**
 * `icon:name` or `icon:name/outline` in a note: not right after a letter, digit, `_`, `&`, `/`,
 * `#`, `.`, `:` or `-` (inside a word, a path or an address), a name of lowercase letters and
 * digits joined by single `-` as Font Awesome writes them, and nothing of a name, `/` or `-`
 * right after it. Group 1 is the name, group 2 `/outline`.
 */
const ICON_SOURCE = String.raw`(?<![\p{L}\p{N}_&/#.:\-])icon:([a-z0-9]+(?:-[a-z0-9]+)*)(\/outline)?(?![\p{L}\p{N}_/\-])`;

/** A character that `icon:` cannot follow: written right after one, it would be text (ICON_SOURCE). */
export const GLUES_BEFORE_ICON = /[\p{L}\p{N}_&/#.:-]/u;

/** Every `icon:` in a text (diagramSource, headings, the server's checks). */
export const ICON_PATTERN = new RegExp(ICON_SOURCE, "gu");

const ICON_AT = new RegExp(ICON_SOURCE, "uy");

/** An `icon:` written in a note. */
export interface IconRef {
  name: string;
  outline: boolean;
  /** Where it ends in the text, after the name (and `/outline`). */
  end: number;
}

/** The `icon:` starting at `pos` in `text` (at its `i`), or null when there is none there. */
export function iconAt(text: string, pos: number): IconRef | null {
  ICON_AT.lastIndex = pos;
  const m = ICON_AT.exec(text);
  return m ? { name: m[1]!, outline: !!m[2], end: pos + m[0].length } : null;
}

/** The prefix an `icon:` is drawn from: the regular set for `/outline`, else solid then brands. */
export const iconPrefix = (outline: boolean) => (outline ? "far" : "fa");

/** How an `icon:` is written. */
export const iconText = (name: string, outline: boolean) => `icon:${name}${outline ? "/outline" : ""}`;

/**
 * A diagram's source with Helium Notes' `icon:` written in Mermaid's syntax: `icon:car` in a label
 * as `fa:fa-car`, in an icon shape (`icon: "icon:car"`) as `fa:car`; `/outline` from `far`.
 */
export function diagramSource(source: string): string {
  return source
    .replace(/(\bicon\s*:\s*)(["'])icon:([a-z0-9]+(?:-[a-z0-9]+)*)(\/outline)?\2/g, (_m, key: string, q: string, name: string, outline?: string) => `${key}${q}${iconPrefix(!!outline)}:${name}${q}`)
    .replace(ICON_PATTERN, (_m, name: string, outline?: string) => `${iconPrefix(!!outline)}:fa-${name}`);
}

/** An icon a note or diagram names: as written, its prefix and its name. */
export interface IconName {
  text: string;
  prefix: string;
  name: string;
}

/**
 * The icons named in a diagram's source: `icon:car` and `icon:bell/outline` (in labels and icon
 * shapes), `fa:fa-car` (in labels) and `icon: "fa:car"` (icon shapes).
 */
export function iconNames(source: string): IconName[] {
  const out: IconName[] = [];
  for (const m of source.matchAll(ICON_PATTERN)) out.push({ text: m[0], prefix: iconPrefix(!!m[2]), name: m[1]! });
  for (const m of source.matchAll(/\b(fa[bklrs]?):fa-([\w-]+)/g)) out.push({ text: m[0], prefix: m[1]!, name: m[2]! });
  for (const m of source.matchAll(/\bicon\s*:\s*["']([\w-]+):([\w-]+)["']/g)) {
    if (m[1] !== "icon") out.push({ text: `${m[1]}:${m[2]}`, prefix: m[1]!, name: m[2]! });
  }
  return out;
}

/** Whether a set has an icon by that name. */
const has = (set: IconifyJSON, name: string) => !!(set.icons[name] || set.aliases?.[name]);

/** What is wrong with an icon name, or null when Helium Notes draws it. */
export async function iconProblem(icon: IconName): Promise<string | null> {
  if (PRO_PREFIXES.has(icon.prefix)) return `the icon ${icon.text} is from Font Awesome Pro, which Helium Notes does not have: use fa, fas, far or fab`;
  if (!PACKS[icon.prefix]) return `no icon set "${icon.prefix}" (${icon.text}): only Font Awesome Free, as fa, fas (solid), far (regular) and fab (brands)`;
  if (has(await iconSet(icon.prefix), icon.name)) return null;
  if (icon.text.startsWith("icon:")) {
    if (icon.prefix === "far" && has(await iconSet("fa"), icon.name)) return `${icon.text}: ${icon.name} has no outline style in Font Awesome Free 7, write icon:${icon.name}`;
    return `no icon ${icon.text} in Font Awesome Free 7`;
  }
  return `no icon ${icon.text} in Font Awesome Free 7 (${icon.prefix === "far" ? "regular" : icon.prefix === "fab" ? "brands" : "solid, then brands"})`;
}

/**
 * An icon of `set` as SVG markup, one line high (`1em`, its width in proportion), in the text's
 * colour (the paths are `currentColor`); null when the set has no such icon. The markup is the
 * bundled set's own, never text from a note: only the name, checked against the set, is.
 */
export function iconSvg(set: IconifyJSON, name: string): string | null {
  const alias = set.aliases?.[name];
  const icon = set.icons[alias ? alias.parent : name];
  if (!icon) return null;
  const width = icon.width ?? set.width ?? 16;
  const height = icon.height ?? set.height ?? 16;
  const left = icon.left ?? set.left ?? 0;
  const top = icon.top ?? set.top ?? 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" width="${+(width / height).toFixed(4)}em" height="1em" aria-hidden="true" focusable="false">${icon.body}</svg>`;
}

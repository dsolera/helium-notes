/**
 * Icons in Mermaid diagrams (Requirements: 46): Font Awesome Free 7 (CC BY 4.0, Fonticons, Inc.),
 * bundled as Iconify sets and loaded the first time a diagram uses one, by its prefix. Mermaid's
 * own syntax: `fa:fa-car` in a label, `A@{ icon: "fa:car" }` for an icon shape. `fa` and `fas` are
 * the solid set, `far` the regular one, `fab` the brands; `fa` also finds a brand (`fa:fa-github`),
 * as Font Awesome 4 had no separate brands set and Mermaid's examples still write them so. The
 * Pro sets (`fal`, `fak`) cannot be bundled. Drawn as SVG paths, never as a font or from a CDN.
 * The browser registers the sets with Mermaid (client/diagrams.ts); the server checks the names
 * an agent writes (server/diagram-check.ts).
 */
import type { IconifyJSON } from "@iconify/types";

const solid = () => import("@iconify-json/fa7-solid").then((m) => m.icons);
const regular = () => import("@iconify-json/fa7-regular").then((m) => m.icons);
const brands = () => import("@iconify-json/fa7-brands").then((m) => m.icons);

/** Each prefix Markling draws, with the sets it looks in, in order. */
const PACKS: Record<string, (() => Promise<IconifyJSON>)[]> = {
  fa: [solid, brands],
  fas: [solid],
  far: [regular],
  fab: [brands],
};

export const ICON_PREFIXES: readonly string[] = Object.keys(PACKS);

/** Font Awesome's prefixes for its Pro sets, which Markling does not have. */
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
    loaded.set(prefix, set);
  }
  return set;
}

/** An icon a diagram names: as written, its prefix and its name. */
export interface IconName {
  text: string;
  prefix: string;
  name: string;
}

/** The icons named in a diagram's source: `fa:fa-car` (in labels) and `icon: "fa:car"` (icon shapes). */
export function iconNames(source: string): IconName[] {
  const out: IconName[] = [];
  for (const m of source.matchAll(/\b(fa[bklrs]?):fa-([\w-]+)/g)) out.push({ text: m[0], prefix: m[1]!, name: m[2]! });
  for (const m of source.matchAll(/\bicon\s*:\s*["']([\w-]+):([\w-]+)["']/g)) out.push({ text: `${m[1]}:${m[2]}`, prefix: m[1]!, name: m[2]! });
  return out;
}

/** What is wrong with an icon name, or null when Markling draws it. */
export async function iconProblem(icon: IconName): Promise<string | null> {
  if (PRO_PREFIXES.has(icon.prefix)) return `the icon ${icon.text} is from Font Awesome Pro, which Markling does not have: use fa, fas, far or fab`;
  if (!PACKS[icon.prefix]) return `no icon set "${icon.prefix}" (${icon.text}): only Font Awesome Free, as fa, fas (solid), far (regular) and fab (brands)`;
  const set = await iconSet(icon.prefix);
  return set.icons[icon.name] || set.aliases?.[icon.name] ? null : `no icon ${icon.text} in Font Awesome Free 7 (${icon.prefix === "far" ? "regular" : icon.prefix === "fab" ? "brands" : "solid, then brands"})`;
}

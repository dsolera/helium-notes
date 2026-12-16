/**
 * The icons' search terms (icon-terms.json) from Font Awesome Free's own metadata
 * (@fortawesome/fontawesome-free, a development dependency only: its 5 MB of metadata never
 * reaches the app). Written by scripts/icon-terms.ts; the test checks the table matches the
 * metadata installed. Not imported by the app.
 */

/** What the table keeps of an icon in Font Awesome's metadata (icon-families.json). */
export interface IconMeta {
  search?: { terms?: string[] };
  aliases?: { names?: string[] };
  familyStylesByLicense?: { free?: unknown[] };
}

/**
 * Each free icon's name with its search terms and the old names it answers to, lowercased, the
 * name itself and its own words left out (the name is matched already); names in order. Every
 * free icon is in the table, with no terms when none are left: its names are the ones suggested
 * (the Iconify sets also hold the old names, as icons of their own).
 */
export function buildIconTerms(meta: Record<string, IconMeta>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of Object.keys(meta).sort()) {
    const icon = meta[name]!;
    if (!icon.familyStylesByLicense?.free?.length) continue;
    const own = new Set([name, ...name.split("-")]);
    const terms = [...new Set([...(icon.search?.terms ?? []), ...(icon.aliases?.names ?? [])].map((t) => String(t).toLowerCase().trim()))]
      .filter((t) => t && !own.has(t))
      .sort();
    out[name] = terms;
  }
  return out;
}

/** Font Awesome's metadata, as installed (read as a file, so the type checker never reads its 5 MB). */
export async function readMeta(): Promise<Record<string, IconMeta>> {
  return Bun.file(Bun.resolveSync("@fortawesome/fontawesome-free/metadata/icon-families.json", import.meta.dir)).json();
}

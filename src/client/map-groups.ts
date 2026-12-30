/**
 * Which places a map shows as one pin (map-view.ts), those whose pins would lie over each other at
 * the zoom shown, and which are one row in its lists (place-row.ts). Apart from the page's own
 * code, so both can be tested without one.
 */

/** Pins closer than this, in pixels, are one with their number: about a pin's width. */
export const GROUP_PX = 32;

/**
 * The items in groups, each around the first of its items not near an earlier group, in the
 * order given: the same places at the same zoom always make the same pins.
 */
export function groupNear<T>(items: readonly T[], at: (item: T) => { x: number; y: number }, distance = GROUP_PX): T[][] {
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const item of items) {
    const { x, y } = at(item);
    const near = groups.find((g) => Math.hypot(g.x - x, g.y - y) < distance);
    if (near) near.items.push(item);
    else groups.push({ x, y, items: [item] });
  }
  return groups.map((g) => g.items);
}

/**
 * The places as rows: each of the note at `own` on its own, those of another note together, where
 * its first one is (its title alone would only repeat).
 */
export function groupByNote<T extends { path: string }>(places: readonly T[], own: string): T[][] {
  const rows: T[][] = [];
  const byNote = new Map<string, T[]>();
  for (const place of places) {
    const known = place.path === own ? undefined : byNote.get(place.path);
    if (known) {
      known.push(place);
      continue;
    }
    const row = [place];
    rows.push(row);
    if (place.path !== own) byNote.set(place.path, row);
  }
  return rows;
}

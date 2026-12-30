/**
 * Which places a map shows as one pin (map-view.ts): those whose pins would lie over each other at
 * the zoom shown. Apart from the map's own code, so it can be tested without a page.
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

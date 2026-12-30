/**
 * The `location` attribute (Requirements: 21): a place as `[location: 45.46421, 9.19003]`,
 * latitude then longitude in decimal degrees, the form map apps accept when pasted.
 */

/** A place on Earth, in decimal degrees. */
export interface Location {
  lat: number;
  lon: number;
}

/** Five decimals: about a metre, finer than a phone's GPS. */
const DECIMALS = 5;

/**
 * `45.46421, 9.19003` (the space optional) as a place; null when it is not two numbers in
 * range (latitude ±90, longitude ±180). Degrees, minutes and seconds are not read.
 */
export function parseLocation(text: string): Location | null {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/** A place as the attribute's value: `45.46421, 9.19003` (`0` rather than `-0`). */
export function formatLocation({ lat, lon }: Location): string {
  const fixed = (n: number) => (Object.is(Number(n.toFixed(DECIMALS)), -0) ? 0 : n).toFixed(DECIMALS);
  return `${fixed(lat)}, ${fixed(lon)}`;
}

/**
 * Where a location opens without `maps` in config.yaml: Google Maps, its app on a phone that has
 * it, its website elsewhere. `{lat}` and `{lon}` stand for the place.
 */
export const DEFAULT_MAPS_URL = "https://www.google.com/maps/search/?api=1&query={lat},{lon}";

/** The map images of a Map widget without `map-widget.tiles`: OpenStreetMap's own. */
export const DEFAULT_TILES_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** Their credit, which OpenStreetMap asks for on every map. */
export const DEFAULT_TILES_CREDIT = "© OpenStreetMap contributors";

/** Where a Map widget's images come from (`map-widget` in config.yaml), and the credit shown on it. */
export interface MapSource {
  tiles: string;
  attribution: string;
}

/** A place of a Map widget: a `location` in a note, or a task's. */
export interface Place extends Location {
  path: string;
  name: string;
  folder: string;
  line: number;
  /** The text of its line without the location (a table's row whole), or the task's; may be empty. */
  text: string;
}

/** A place's address on the map of `template` (`maps` in config.yaml), five decimals each. */
export function mapUrl(place: Location, template: string): string {
  const [lat, lon] = formatLocation(place).split(", ");
  return template.replaceAll("{lat}", lat!).replaceAll("{lon}", lon!);
}

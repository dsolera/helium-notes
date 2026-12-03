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

/** The map a location opens in, chosen per device (client/maps.ts). */
export type MapsApp = "apple" | "google" | "device";

/**
 * Where a place opens: Apple Maps or Google Maps (their apps on a phone that has them, their
 * websites elsewhere), or a `geo:` link, which Android hands to the map app set on the device.
 */
export function mapUrl(place: Location, app: MapsApp): string {
  const at = formatLocation(place).replace(" ", "");
  switch (app) {
    case "apple":
      return `https://maps.apple.com/?ll=${at}&q=${at}`;
    case "google":
      return `https://www.google.com/maps/search/?api=1&query=${at}`;
    case "device":
      return `geo:${at}?q=${at}`;
  }
}

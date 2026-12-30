/**
 * The map a `[location: …]` opens in (Requirements: 21): `maps` in config.yaml, an address with
 * `{lat}` and `{lon}`, Google Maps without it. The server sends it with the journal settings
 * (`GET /api/journal`, journal.ts), asked before a note is shown; until then, and offline before
 * any answer, the default. With it comes where a Map widget's images are from (`map-widget`,
 * Requirements: 67), null while maps are off.
 */
import { DEFAULT_MAPS_URL, type MapSource } from "../shared/location";

let mapsUrl = DEFAULT_MAPS_URL;

/** The address template locations open in. */
export function knownMapsUrl(): string {
  return mapsUrl;
}

/** Keeps the server's answer; anything but text keeps the one known. */
export function setMapsUrl(url: unknown): void {
  if (typeof url === "string" && url) mapsUrl = url;
}

let source: MapSource | null | undefined;
const waiting: ((source: MapSource | null) => void)[] = [];

/** Keeps the server's answer about the Map widget. */
export function setMapSource(value: MapSource | null | undefined): void {
  if (value === undefined) return;
  source = value;
  for (const resolve of waiting.splice(0)) resolve(value);
}

/** Where a map's images come from, null when maps are off; undefined until the server has answered. */
export const knownMapSource = (): MapSource | null | undefined => source;

/** The same, once known. */
export function mapSource(): Promise<MapSource | null> {
  return source !== undefined ? Promise.resolve(source) : new Promise((resolve) => waiting.push(resolve));
}

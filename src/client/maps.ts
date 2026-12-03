/**
 * The map a `[location: …]` opens in (Requirements: 21): `maps` in config.yaml, an address with
 * `{lat}` and `{lon}`, Google Maps without it. The server sends it with the journal settings
 * (`GET /api/journal`, journal.ts), asked before a note is shown; until then, and offline before
 * any answer, the default.
 */
import { DEFAULT_MAPS_URL } from "../shared/location";

let mapsUrl = DEFAULT_MAPS_URL;

/** The address template locations open in. */
export function knownMapsUrl(): string {
  return mapsUrl;
}

/** Keeps the server's answer; anything but text keeps the one known. */
export function setMapsUrl(url: unknown): void {
  if (typeof url === "string" && url) mapsUrl = url;
}

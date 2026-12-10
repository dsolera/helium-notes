/**
 * `near:here` (Requirements: 23): the server cannot know where the device is, so the client puts
 * its position in the query before sending it (`near:here,2km` becomes `near:45.46421,9.19003,2km`).
 * The query as typed, in the address and in widgets, keeps `here`. A position is kept for two
 * minutes, so a page with several widgets, or a search typed letter by letter, asks once.
 */
import { MessageError } from "./api";
import { canLocate, locate, type Fix } from "./geolocation";
import { nearValue, parseNear } from "../shared/query";

/**
 * `near:here` with its distance, as a term of its own (not inside quotes or another word); in
 * parentheses too (`(near:here OR #home)`).
 */
const HERE = /(^|[\s(])(-?near:)(here(?:,[^\s()]*)?)(?=[\s)]|$)/gi;
/** Good enough for a search within a kilometre, and quick indoors. */
const GOOD_M = 100;
const TIMEOUT_MS = 10_000;
const KEEP_MS = 2 * 60_000;

let kept: { fix: Fix; at: number } | null = null;
let finding: Promise<Fix> | null = null;

/** Whether the query has a `near:here` term to fill in. */
export function hasHere(query: string): boolean {
  return [...query.matchAll(HERE)].some((m) => parseNear(m[3]!) !== null);
}

/** The query with this device's position in place of `here`; a MessageError when there is none. */
export async function withHere(query: string): Promise<string> {
  return hasHere(query) ? fillHere(query, await position()) : query;
}

/** The query with `place` in place of `here`, the distance kept. */
export function fillHere(query: string, place: { lat: number; lon: number }): string {
  return query.replace(HERE, (all, space: string, prefix: string, value: string) => {
    const near = parseNear(value);
    return near ? `${space}${prefix}${nearValue(place, near.radius)}` : all;
  });
}

function position(): Promise<Fix> {
  if (kept && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept.fix);
  if (!canLocate()) {
    return Promise.reject(new MessageError("near:here needs this device's location, which browsers give only to a page over HTTPS."));
  }
  finding ??= locate(navigator.geolocation, { good: GOOD_M, timeout: TIMEOUT_MS })
    .result.then((result) => {
      if ("fix" in result) {
        kept = { fix: result.fix, at: Date.now() };
        return result.fix;
      }
      throw new MessageError(
        "error" in result && result.error === "denied"
          ? "near:here needs this device's location: allow it in the browser's settings for this site."
          : "Could not find this device's location for near:here. Check that location is on.",
      );
    })
    .finally(() => {
      finding = null;
    });
  return finding;
}

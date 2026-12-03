/**
 * The device's position, for the toolbar's location button (Requirements: 21). The first fix a
 * phone gives is often a coarse one, from Wi-Fi or the cell network; the GPS improves on it over
 * a few seconds, or up to a minute when it was off (Firefox on Android gets a GPS fix at once
 * only while another app keeps the GPS on). So the position is watched, the most accurate fix
 * kept, and the watch stops at the first fix good enough, at a time limit, when the fix so far
 * is taken (`use`), or when cancelled.
 *
 * Browsers give the position only to pages over HTTPS (or on localhost): `canLocate` says so.
 */

/** A position and how far off it may be, in metres. */
export interface Fix {
  lat: number;
  lon: number;
  accuracy: number;
}

export type LocateResult =
  | { fix: Fix }
  /** `denied`: not allowed for this site; `unavailable`: no fix in time, or none possible. */
  | { error: "denied" | "unavailable" }
  | { cancelled: true };

export interface LocateOptions {
  /** A fix this accurate (metres) or better ends the watch. */
  good?: number;
  /** The longest wait (ms); the best fix so far is used then. */
  timeout?: number;
  /** Each better fix, while it goes on. */
  onFix?: (fix: Fix) => void;
}

export interface Locating {
  result: Promise<LocateResult>;
  /** Stops the watch: the result is `cancelled`, nothing is used. */
  cancel(): void;
  /** Stops the watch and takes the best fix so far; `cancelled` when there is none yet. */
  use(): void;
}

/** Within 20 m: what a phone's GPS gives outdoors after a few seconds. */
export const GOOD_ACCURACY_M = 20;
/** Long enough for a GPS that was off to find itself (often 30 s or more), not for one indoors. */
export const LOCATE_TIMEOUT_MS = 60_000;

/** Whether this page may ask for the position: a secure context with the Geolocation API. */
export function canLocate(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;
}

/** Watches the position until a fix within `good` metres, `timeout`, or `cancel()`. */
export function locate(geolocation: Geolocation, options: LocateOptions = {}): Locating {
  const { good = GOOD_ACCURACY_M, timeout = LOCATE_TIMEOUT_MS, onFix } = options;
  let best: Fix | null = null;
  let finish: (result: LocateResult) => void = () => {};
  let watch: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;

  const result = new Promise<LocateResult>((resolve) => {
    finish = (r) => {
      if (done) return;
      done = true;
      if (watch !== null) geolocation.clearWatch(watch);
      if (timer !== null) clearTimeout(timer);
      resolve(r);
    };
  });
  const bestOr = (error: "unavailable"): LocateResult => (best ? { fix: best } : { error });

  timer = setTimeout(() => finish(bestOr("unavailable")), timeout);
  watch = geolocation.watchPosition(
    (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      if (done || (best && accuracy >= best.accuracy)) return;
      best = { lat: latitude, lon: longitude, accuracy };
      onFix?.(best);
      if (accuracy <= good) finish({ fix: best });
    },
    (error) => {
      // A watch may report a passing failure and go on; a refusal is final.
      if (error.code === error.PERMISSION_DENIED) finish({ error: "denied" });
      else if (error.code === error.POSITION_UNAVAILABLE && !best) finish({ error: "unavailable" });
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout },
  );
  // A position already known may be reported before watchPosition returns its id.
  if (done) geolocation.clearWatch(watch);
  return {
    result,
    cancel: () => finish({ cancelled: true }),
    use: () => finish(best ? { fix: best } : { cancelled: true }),
  };
}

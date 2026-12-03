/**
 * The map a `[location: …]` opens in (Requirements: 21), chosen per device in the menu, since
 * each device has its own map apps (Apple Maps on an iPhone, Google Maps in a PC's browser). Kept
 * in a cookie, as the theme is (theme.ts): a device preference, not note data, so it outlives a
 * session's end, which wipes localStorage. The server ignores it.
 *
 * Without a choice: Apple Maps on Apple devices, the map app set on Android (`geo:`), Google Maps
 * elsewhere. `geo:` is offered on Android only: iOS and Windows have nothing reliable for it.
 */
import { isAndroid, isIOS } from "./dom";
import type { MapsApp } from "../shared/location";

const COOKIE = "markling-maps";
/** About 400 days, the longest lifetime browsers keep a cookie for. */
const MAX_AGE = 400 * 24 * 60 * 60;

export const MAPS_LABELS: Record<MapsApp, string> = { device: "Device", apple: "Apple", google: "Google" };

/** The maps this device can use, its default first. */
export function mapsChoices(): MapsApp[] {
  if (typeof navigator === "undefined") return ["google", "apple"];
  if (isAndroid()) return ["device", "google", "apple"];
  if (isIOS() || /Macintosh/.test(navigator.userAgent)) return ["apple", "google"];
  return ["google", "apple"];
}

/** This device's choice, or its default. */
export function savedMaps(): MapsApp {
  const choices = mapsChoices();
  if (typeof document === "undefined") return choices[0]!;
  const value = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\w+)(?:;|$)`).exec(document.cookie)?.[1];
  return choices.find((app) => app === value) ?? choices[0]!;
}

/** Keeps the choice for this device; the default one clears the cookie. */
export function setMaps(app: MapsApp): void {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    app === mapsChoices()[0]
      ? `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${COOKIE}=${app}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`;
}

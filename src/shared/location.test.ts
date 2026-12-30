import { expect, test } from "bun:test";
import { DEFAULT_MAPS_URL, DEFAULT_TILES_URL, formatLocation, mapUrl, parseLocation } from "./location";
import { validTilesUrl } from "./config-options";

test("locations: two numbers in range, latitude first", () => {
  expect(parseLocation("45.46421, 9.19003")).toEqual({ lat: 45.46421, lon: 9.19003 });
  expect(parseLocation(" -33.8568,151.2153 ")).toEqual({ lat: -33.8568, lon: 151.2153 });
  expect(parseLocation("0, -180")).toEqual({ lat: 0, lon: -180 });
  for (const text of ["91, 0", "0, 180.5", "45.4", "45.4 9.1", "45,4, 9,1", "N45 E9", "", "home"]) {
    expect(parseLocation(text)).toBeNull();
  }
});

test("locations are written with five decimals, and read back the same", () => {
  expect(formatLocation({ lat: 45.464211234, lon: 9.19 })).toBe("45.46421, 9.19000");
  expect(formatLocation({ lat: -0.000001, lon: -9.5 })).toBe("0.00000, -9.50000");
  expect(parseLocation(formatLocation({ lat: -33.85681, lon: 151.21526 }))).toEqual({ lat: -33.85681, lon: 151.21526 });
});

test("a place on a map: {lat} and {lon} replaced, wherever and however often they are", () => {
  const place = { lat: 45.46421, lon: -9.19 };
  expect(mapUrl(place, DEFAULT_MAPS_URL)).toBe("https://www.google.com/maps/search/?api=1&query=45.46421,-9.19000");
  expect(mapUrl(place, "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}")).toBe(
    "https://www.openstreetmap.org/?mlat=45.46421&mlon=-9.19000#map=17/45.46421/-9.19000",
  );
});

test("the address of a map's images: its placeholders and no others, http or https", () => {
  for (const good of [DEFAULT_TILES_URL, "http://nas:8080/{z}/{x}/{y}.png", "https://{s}.example.com/{z}/{x}/{y}{r}.png?key=a1"]) expect(validTilesUrl(` ${good} `)).toBe(good);
  for (const bad of ["https://example.com/{z}/{x}.png", "https://example.com/{z}/{x}/{y}.png?key={apikey}", "javascript:alert({z}{x}{y})", 'https://e.com/{z}/{x}/{y}"', "{z}{x}{y}", 3]) {
    expect(validTilesUrl(bad)).toBeNull();
  }
});

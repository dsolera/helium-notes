import { expect, test } from "bun:test";
import { formatLocation, mapUrl, parseLocation } from "./location";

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

test("each maps app has its link", () => {
  const place = { lat: 45.46421, lon: 9.19003 };
  expect(mapUrl(place, "apple")).toBe("https://maps.apple.com/?ll=45.46421,9.19003&q=45.46421,9.19003");
  expect(mapUrl(place, "google")).toBe("https://www.google.com/maps/search/?api=1&query=45.46421,9.19003");
  expect(mapUrl(place, "device")).toBe("geo:45.46421,9.19003?q=45.46421,9.19003");
});

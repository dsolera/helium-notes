import { expect, test } from "bun:test";
import { fillHere, hasHere } from "./near-here";

test("near:here as a term of its own, with or without a distance", () => {
  expect(hasHere("near:here")).toBe(true);
  expect(hasHere("is:open -NEAR:here,2km")).toBe(true);
  for (const q of ["near:45.46,9.19", "nearby:here", "xnear:here", '"near:here"', "near:here,far", "here"]) {
    expect(hasHere(q)).toBe(false);
  }
});

test("the device's position goes in its place, the distance and minus kept", () => {
  const place = { lat: 45.464211, lon: 9.190034 };
  expect(fillHere("near:here", place)).toBe("near:45.46421,9.19003");
  expect(fillHere("is:open -near:here,2km #walk", place)).toBe("is:open -near:45.46421,9.19003,2km #walk");
  expect(fillHere("near:here,300 near:here,far", place)).toBe("near:45.46421,9.19003,300m near:here,far");
  expect(fillHere("(near:here OR #home) (#walk -near:here,2km)", place)).toBe("(near:45.46421,9.19003 OR #home) (#walk -near:45.46421,9.19003,2km)");
});

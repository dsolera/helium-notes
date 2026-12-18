/** The full-screen viewer's sums: fitting, zooming at a point, keeping the picture on screen. */
import { expect, test } from "bun:test";
import { clampOffset, fitScale, imageMaxWidth, toggledScale, zoomOffset } from "./zoom";

test("a picture is fitted with a margin, and never enlarged", () => {
  // 1736 by 100 on a 412 by 900 screen: the width decides, less 16px each side.
  expect(fitScale(1736, 100, 412, 900)).toBeCloseTo(380 / 1736);
  // A tall one: the height decides.
  expect(fitScale(400, 3000, 1280, 800)).toBeCloseTo(768 / 3000);
  // A small one stays at its own size.
  expect(fitScale(200, 100, 1280, 800)).toBe(1);
});

test("zooming keeps the point under the fingers or the pointer where it is", () => {
  // The edge at -100, the pointer at 300: that point of the picture is 400px in at scale 1.
  const after = zoomOffset(-100, 300, 1, 2);
  expect(after).toBe(-500);
  // At scale 2 the same point is 800px in, still under the pointer.
  expect(after + 800).toBe(300);
});

test("a picture narrower than the screen is centred; a wider one leaves no gap at its ends", () => {
  expect(clampOffset(-50, 200, 400)).toBe(100);
  expect(clampOffset(50, 1000, 400)).toBe(0);
  expect(clampOffset(-900, 1000, 400)).toBe(-600);
  expect(clampOffset(-300, 1000, 400)).toBe(-300);
});

test("double tap switches between fitted and 100%, or 200% for a picture that fits", () => {
  expect(toggledScale(true, 0.25)).toBe(1);
  expect(toggledScale(true, 1)).toBe(2);
  expect(toggledScale(false, 0.25)).toBe(0.25);
});

test("images: the column, their own width (not SVG), and 75% of the window's height", () => {
  expect(imageMaxWidth(1200, 800, false)).toBe("min(100%, 1200px, 112.5vh)");
  expect(imageMaxWidth(600, 1800, false)).toBe("min(100%, 600px, 25vh)");
  expect(imageMaxWidth(300, 100, true)).toBe("min(100%, 225vh)");
  expect(imageMaxWidth(300, 0, true)).toBe("");
});

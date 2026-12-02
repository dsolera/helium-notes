import { describe, expect, test } from "bun:test";
import { sizedSvg } from "./favicon";

describe("favicon", () => {
  test("an SVG without a size gets one, so Firefox can draw it on a canvas", () => {
    expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect/></svg>')).toBe(
      '<svg width="64" height="64" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect/></svg>',
    );
    expect(sizedSvg('<?xml version="1.0"?>\n<svg viewBox="0 0 10 10" width="10">')).toBe('<?xml version="1.0"?>\n<svg width="64" height="64" viewBox="0 0 10 10">');
  });

  test("an SVG with its own width and height is left as it is", () => {
    const svg = '<svg width="512" height="512" viewBox="0 0 512 512"></svg>';
    expect(sizedSvg(svg)).toBe(svg);
  });
});

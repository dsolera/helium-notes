/** QR code blocks (Requirements: 57): their settings, text and limits. */
import { expect, test } from "bun:test";
import { isQrFence, parseQrBlock, QR_MAX_BYTES, qrLink } from "./qr-block";

test("the fence's first word, in any case", () => {
  expect(["qr", "QR", ' qr caption="A b"'].map(isQrFence)).toEqual([true, true, true]);
  expect(["qrcode", "ts qr", ""].map(isQrFence)).toEqual([false, false, false]);
});

test("the text as written, without the last line break; shown unless text=no", () => {
  expect(parseQrBlock("qr", "https://example.com\n")).toEqual({ content: "https://example.com", caption: "", showText: true });
  expect(parseQrBlock('qr caption="Guest Wi-Fi" text=no', " a\n\nb \n")).toEqual({ content: " a\n\nb ", caption: "Guest Wi-Fi", showText: false });
  expect(parseQrBlock("qr text=yes", "a")).toMatchObject({ showText: true });
});

test("nothing to draw, too much, or a setting it does not have", () => {
  expect(parseQrBlock("qr", " \n")).toEqual({ problem: "empty" });
  expect(parseQrBlock("qr", "x".repeat(QR_MAX_BYTES) + "\n")).toHaveProperty("content");
  // Counted in bytes: é is two.
  expect(parseQrBlock("qr", "é".repeat(1166))).toEqual({ problem: "long", bytes: 2332 });
  expect(parseQrBlock("qr size=3", "a")).toMatchObject({ problem: "setting" });
  expect(parseQrBlock("qr text=maybe", "a")).toMatchObject({ problem: "setting" });
});

test("only a web address alone is a link", () => {
  expect(qrLink("https://example.com/a?b=c")).toBe("https://example.com/a?b=c");
  for (const text of ["javascript:alert(1)", "https://example.com and more", "https://a.example\nhttps://b.example", "WIFI:S:x;;", "https://"]) expect(qrLink(text)).toBeNull();
});

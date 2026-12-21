/** QR codes of invitations (Requirements: 55): what uqr draws, jsQR reads back whole. */
import { expect, test } from "bun:test";
import jsQR from "jsqr";
import { encode } from "uqr";
import { encodeInvitation } from "../server/sharing/service";

/** The code drawn as pixels, `scale` each module, dark on white as qr.ts draws it. */
function pixels(text: string, scale: number): { data: Uint8ClampedArray; size: number } {
  const { data: modules, size: n } = encode(text, { ecc: "M", border: 4 });
  const size = n * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[Math.floor(y / scale)]![Math.floor(x / scale)]) continue;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return { data, size };
}

test("an invitation, drawn as a QR code and read back, is the same text", () => {
  const invitation = encodeInvitation({ url: "https://notes.example.com", share: "AbCdEfGhIjKlMnOpQrStUv", secret: "x".repeat(43), name: "Anna's notes on the NAS" });
  const { data, size } = pixels(invitation, 4);
  expect(jsQR(data, size, size)?.data).toBe(invitation);
});

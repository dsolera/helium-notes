import { expect, test } from "bun:test";
import { checkQrCodes } from "./qr-check";

test("QR codes that can be drawn, or none: nothing to say", () => {
  expect(checkQrCodes('# Wi-Fi\n\n```qr caption="Guests" text=no\nWIFI:T:WPA;S:Home;P:secret;;\n```\n')).toEqual([]);
  expect(checkQrCodes("No codes.\n\n````markdown\n```qr\n```\n````\n")).toEqual([]);
});

test("each one that cannot, with its line, in lists too", () => {
  expect(checkQrCodes(`\`\`\`qr\n\`\`\`\n\n- Item\n\n  ~~~qr\n  ${"x".repeat(2400)}\n  ~~~\n\n\`\`\`qr size=3\na\n\`\`\`\n`)).toEqual([
    "QR code at line 1: the block has no text to put in the code.",
    "QR code at line 6: the text is too long (2400 bytes; 2331 at most).",
    'QR code at line 10: its opening line can only have caption="…" and text=no.',
  ]);
});

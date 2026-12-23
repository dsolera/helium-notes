/**
 * Checks the QR code blocks an agent writes (Requirements: 57), so it hears of one that cannot be
 * drawn in the same answer: it cannot see the note. A note is always saved, checked or not.
 */
import { createParser } from "../shared/markdown-parse";
import { isQrFence, parseQrBlock, QR_MAX_BYTES } from "../shared/qr-block";

let parser: ReturnType<typeof createParser> | null = null;

/**
 * What is wrong with the QR codes in `text`, one message each ("QR code at line 4: …"), with the
 * line of the opening fence, from 1; empty when all can be drawn. In English, as all MCP says.
 */
export function checkQrCodes(text: string): string[] {
  if (!/(```|~~~)\s*qr/i.test(text)) return [];
  parser ??= createParser();
  const out: string[] = [];
  for (const token of parser.parse(text, {})) {
    if (token.type !== "fence" || !isQrFence(token.info)) continue;
    const qr = parseQrBlock(token.info, token.content);
    if (!("problem" in qr)) continue;
    const what =
      qr.problem === "empty"
        ? "the block has no text to put in the code"
        : qr.problem === "long"
          ? `the text is too long (${qr.bytes} bytes; ${QR_MAX_BYTES} at most)`
          : 'its opening line can only have caption="…" and text=no';
    out.push(`QR code at line ${(token.map?.[0] ?? 0) + 1}: ${what}.`);
  }
  return out;
}

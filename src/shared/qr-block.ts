/**
 * QR code blocks (Requirements: 57): a fenced code block starting with `qr` whose text, as written,
 * is what the code holds: an address, a Wi-Fi network, a contact card, any text.
 *
 *     ```qr caption="Guest Wi-Fi" text=no
 *     WIFI:T:WPA;S:Home guests;P:correct-horse;;
 *     ```
 *
 * View mode draws it (client/qr-block.ts); the agents' writes are checked (server/qr-check.ts).
 * Offline before the drawing code was ever loaded, or with a problem, it is shown as a code block.
 */
import { t } from "./i18n";
import { readSettingsFrom, type SettingSpec } from "./widgets";

/** Whether a fence's info string (```` ```qr ````) names a QR code; any case, as languages are. */
export function isQrFence(info: string): boolean {
  return /^(\S+)/.exec(info.trim())?.[1]?.toLowerCase() === "qr";
}

/** The most a QR code holds, in bytes of UTF-8, with error correction M (as qr.ts draws them). */
export const QR_MAX_BYTES = 2331;

/** Its settings. Read here only: no form or list of settings shows their names, so they have none. */
const QR_SETTINGS: readonly SettingSpec[] = [
  { name: "caption", type: "text", label: "", help: "" },
  { name: "text", type: "choice", values: [{ value: "yes", label: "" }, { value: "no", label: "" }], default: "yes", label: "", help: "" },
];

export interface QrBlock {
  /** What the code holds. */
  content: string;
  caption: string;
  /** Whether the content is shown under the code (`text=no` hides it). */
  showText: boolean;
}

/** Why a block cannot be drawn: `setting` with its message, in the interface's language. */
export type QrProblem = { problem: "empty" } | { problem: "long"; bytes: number } | { problem: "setting"; message: string };

/** Reads a block: `body` is the fence's text, whose last line break is not part of the code. */
export function parseQrBlock(info: string, body: string): QrBlock | QrProblem {
  const read = readSettingsFrom(QR_SETTINGS, info);
  if ("error" in read) return { problem: "setting", message: read.error };
  const content = body.replace(/\n$/, "");
  if (!content.trim()) return { problem: "empty" };
  const bytes = new TextEncoder().encode(content).length;
  if (bytes > QR_MAX_BYTES) return { problem: "long", bytes };
  return { content, caption: read.settings.caption?.trim() ?? "", showText: read.settings.text !== "no" };
}

/** The problem in words, for the note's page. */
export function qrProblemText(p: QrProblem): string {
  if (p.problem === "empty") return t("qr.empty");
  if (p.problem === "long") return t("qr.tooLong", { bytes: p.bytes, max: QR_MAX_BYTES });
  return p.message;
}

/** The content as a link's address, when it is a web address and nothing else. */
export function qrLink(content: string): string | null {
  return /^https?:\/\/\S+$/i.test(content) && URL.canParse(content) ? content : null;
}

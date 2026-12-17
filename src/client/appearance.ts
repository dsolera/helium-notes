/**
 * The palette and the text size (Requirements: 53), applied as `data-palette` and
 * `data-text-size` on the page's root, which styles.css follows.
 *
 * The palette is the same on every device (`appearance.palette` in config.yaml): the server says
 * which with the journal's answer, asked at every page (journal.ts), and the Settings page changes
 * it. This device keeps a copy in the `markling-palette` cookie, which index.html applies before
 * the first paint, so the page does not show the default's colours first; the server's answer
 * replaces it when they differ.
 *
 * The text size is chosen on each device (Settings page), as what reads well depends on the
 * screen, and kept only in the `markling-text-size` cookie, also applied by index.html.
 * Cookies, not localStorage, which is wiped when a session ends (device-cookie.ts).
 */
import { readCookie, writeCookie } from "./device-cookie";
import { applyTheme } from "./theme";
import { validPalette, type Palette } from "../shared/config-options";

export const TEXT_SIZES = ["small", "normal", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** Each text size's name on the Settings page. */
export const TEXT_SIZE_NAMES: Record<TextSize, string> = { small: "Small", normal: "Normal", large: "Large" };

const PALETTE_COOKIE = "markling-palette";
const SIZE_COOKIE = "markling-text-size";

/** The text size chosen on this device: Normal without a choice. */
export function savedTextSize(): TextSize {
  const value = readCookie(SIZE_COOKIE);
  return value === "small" || value === "large" ? value : "normal";
}

export function setTextSize(size: TextSize): void {
  writeCookie(SIZE_COOKIE, size === "normal" ? null : size);
  if (size === "normal") document.documentElement.removeAttribute("data-text-size");
  else document.documentElement.dataset.textSize = size;
}

/** The palette in use: the server's last answer, or this device's copy of it. */
export function currentPalette(): Palette {
  return validPalette(document.documentElement.dataset.palette) ?? "slate";
}

/**
 * The palette the server answered (anything else is ignored: an older server, or offline),
 * applied and kept as this device's copy. The browser's toolbar colour follows (theme.ts).
 */
export function setPalette(value: unknown): void {
  const palette = validPalette(value);
  if (palette === null || palette === currentPalette()) return;
  writeCookie(PALETTE_COOKIE, palette === "slate" ? null : palette);
  if (palette === "slate") document.documentElement.removeAttribute("data-palette");
  else document.documentElement.dataset.palette = palette;
  applyTheme();
}

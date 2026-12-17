/**
 * The palette, the font and the text size (Requirements: 53), applied as `data-palette`,
 * `data-font` and `data-text-size` on the page's root, which styles.css follows (the font
 * through --font-mono, among the faces fonts.ts declares).
 *
 * The palette and the font are the same on every device (`appearance.palette` and
 * `appearance.font` in config.yaml): the server says which with the journal's answer, asked at
 * every page (journal.ts), and the Settings page changes them. This device keeps a copy of each in
 * the `markling-palette` and `markling-font` cookies, which index.html applies before the first
 * paint, so the page does not show the defaults first; the server's answer replaces them when
 * they differ.
 *
 * The text size is chosen on each device (Settings page), as what reads well depends on the
 * screen, and kept only in the `markling-text-size` cookie, also applied by index.html.
 * How dates and numbers are shown (`appearance.dates` and `appearance.numbers`, Requirements: 54)
 * is kept the same way, in `markling-dates` and `markling-numbers`, read here when the app starts
 * (nothing is drawn before), and handed to shared/format.ts.
 *
 * Cookies, not localStorage, which is wiped when a session ends (device-cookie.ts).
 */
import { readCookie, writeCookie } from "./device-cookie";
import { applyTheme } from "./theme";
import { validFont, validPalette, type FontName, type Palette } from "../shared/config-options";
import { setFormats, validDateFormat, validNumberFormat } from "../shared/format";

export const TEXT_SIZES = ["small", "normal", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** Each text size's name on the Settings page. */
export const TEXT_SIZE_NAMES: Record<TextSize, string> = { small: "Small", normal: "Normal", large: "Large" };

const PALETTE_COOKIE = "markling-palette";
const SIZE_COOKIE = "markling-text-size";
const FONT_COOKIE = "markling-font";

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

const DATES_COOKIE = "markling-dates";
const NUMBERS_COOKIE = "markling-numbers";

// This device's copy of how dates and numbers are shown, used from the first page on (Requirements: 54).
if (typeof document !== "undefined") {
  setFormats({ dates: validDateFormat(readCookie(DATES_COOKIE)) ?? "iso", numbers: validNumberFormat(readCookie(NUMBERS_COOKIE)) ?? "plain" });
}

/**
 * How dates and numbers are shown, as the server answered (anything else is ignored): used from
 * then on, and kept as this device's copy. What is already on screen keeps its form until it is
 * drawn again (the next page).
 */
export function setFormatChoice(dates: unknown, numbers: unknown): void {
  const d = validDateFormat(dates);
  const n = validNumberFormat(numbers);
  if (d) writeCookie(DATES_COOKIE, d === "iso" ? null : d);
  if (n) writeCookie(NUMBERS_COOKIE, n === "plain" ? null : n);
  setFormats({ ...(d ? { dates: d } : {}), ...(n ? { numbers: n } : {}) });
}

/** The font in use: the server's last answer, or this device's copy of it. */
export function currentFont(): FontName {
  return validFont(document.documentElement.dataset.font) ?? "argon";
}

/** The font the server answered (anything else is ignored), applied and kept as this device's copy. */
export function setFont(value: unknown): void {
  const font = validFont(value);
  if (font === null || font === currentFont()) return;
  writeCookie(FONT_COOKIE, font === "argon" ? null : font);
  if (font === "argon") document.documentElement.removeAttribute("data-font");
  else document.documentElement.dataset.font = font;
}

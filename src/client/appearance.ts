/**
 * The palette, the font, the text size and the content width (Requirements: 53), applied as
 * `data-palette`, `data-font`, `data-text-size` and `data-width` on the page's root, which styles.css follows (the font
 * through --font-mono, among the faces fonts.ts declares).
 *
 * The palette and the font are the same on every device (`appearance.palette` and
 * `appearance.font` in config.yaml): the server says which with the journal's answer, asked at
 * every page (journal.ts), and the Settings page changes them. This device keeps a copy of each in
 * the `helium-palette` and `helium-font` cookies, which index.html applies before the first
 * paint, so the page does not show the defaults first; the server's answer replaces them when
 * they differ.
 *
 * The text size and the content width are chosen on each device (Settings page), as what reads
 * well depends on the screen, and kept only in the `helium-text-size` and `helium-width` cookies,
 * also applied by index.html.
 * Whether the editor's toolbar shows (Requirements: 33) is this device's too, in `helium-toolbar`.
 * The language (`appearance.language`, `helium-language`) and how dates and numbers are shown
 * (`appearance.dates` and `appearance.numbers`, Requirements: 54)
 * is kept the same way, in `helium-dates` and `helium-numbers`, read here when the app starts
 * (nothing is drawn before), and handed to shared/format.ts.
 *
 * Cookies, not localStorage, which is wiped when a session ends (device-cookie.ts).
 */
import { t } from "../shared/i18n";
import { readCookie, writeCookie } from "./device-cookie";
import { applyTheme } from "./theme";
import { validFont, validPalette, type FontName, type Palette } from "../shared/config-options";
import { setFormats, validDateFormat, validNumberFormat } from "../shared/format";
import { currentLanguage, setLanguage } from "../shared/i18n";
import { loadTranslation, validLanguage } from "../shared/i18n/languages";

export const TEXT_SIZES = ["small", "normal", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** Each text size's name on the Settings page. */
export const textSizeName = (size: TextSize) => ({ small: () => t("settings.textSizeSmall"), normal: () => t("settings.textSizeNormal"), large: () => t("settings.textSizeLarge") })[size]();

const PALETTE_COOKIE = "helium-palette";
const SIZE_COOKIE = "helium-text-size";
const WIDTH_COOKIE = "helium-width";
const TOOLBAR_COOKIE = "helium-toolbar";
const FONT_COOKIE = "helium-font";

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

export const CONTENT_WIDTHS = ["narrow", "normal", "wide"] as const;
export type ContentWidth = (typeof CONTENT_WIDTHS)[number];

/** Each content width's name on the Settings page. */
export const contentWidthName = (width: ContentWidth) => ({ narrow: () => t("settings.widthNarrow"), normal: () => t("settings.widthNormal"), wide: () => t("settings.widthWide") })[width]();

/** The content width chosen on this device: Normal without a choice. */
export function savedContentWidth(): ContentWidth {
  const value = readCookie(WIDTH_COOKIE);
  return value === "narrow" || value === "wide" ? value : "normal";
}

/** Where the content width applies: not in narrow windows, nor on phones (the condition of styles.css). */
const WIDTH_APPLIES = "(min-width: 768px) and (min-device-width: 600px) and (min-device-height: 600px)";

/** The content width in use: Normal where the choice is ignored. */
export const currentContentWidth = (): ContentWidth => (matchMedia(WIDTH_APPLIES).matches ? savedContentWidth() : "normal");

export function setContentWidth(width: ContentWidth): void {
  writeCookie(WIDTH_COOKIE, width === "normal" ? null : width);
  if (width === "normal") document.documentElement.removeAttribute("data-width");
  else document.documentElement.dataset.width = width;
}

/** Whether the editor's formatting toolbar shows on this device: yes without a choice. */
export const toolbarShown = (): boolean => readCookie(TOOLBAR_COOKIE) !== "hidden";

/** The choice above on the page: styles.css hides the toolbar, which stays there and up to date (toolbar.ts). */
export const applyToolbarShown = (): void => void document.documentElement.classList.toggle("toolbar-hidden", !toolbarShown());

export function setToolbarShown(shown: boolean): void {
  writeCookie(TOOLBAR_COOKIE, shown ? null : "hidden");
  applyToolbarShown();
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

const LANGUAGE_COOKIE = "helium-language";
const DATES_COOKIE = "helium-dates";
const NUMBERS_COOKIE = "helium-numbers";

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

/**
 * The interface's language (Requirements: 54), as this device last knew it (the
 * `helium-language` cookie, English without one): its catalog loaded before anything is drawn
 * (main.ts), so a page never shows in English first. The local forms of dates and numbers follow
 * the whole tag (shared/format.ts), and the page's `lang` says it to the browser (hyphenation,
 * screen readers).
 */
export async function startLanguage(): Promise<void> {
  await useLanguage(validLanguage(readCookie(LANGUAGE_COOKIE)) ?? "en");
}

async function useLanguage(tag: string): Promise<void> {
  // A catalog that cannot be loaded (offline before this version's was kept): English, as the fallback.
  setLanguage(tag, await loadTranslation(tag).catch(() => ({})));
  setFormats({ locale: tag });
  document.documentElement.lang = tag;
}

/**
 * The language the server answered (anything else is ignored), kept as this device's copy. True
 * when it changed: what is on screen is drawn again (main.ts) in the new language.
 */
export async function setLanguageChoice(value: unknown): Promise<boolean> {
  const tag = validLanguage(value);
  if (tag === null || tag === currentLanguage()) return false;
  writeCookie(LANGUAGE_COOKIE, tag === "en" ? null : tag);
  await useLanguage(tag);
  return true;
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

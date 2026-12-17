/**
 * Light or dark theme, chosen per device in the menu and kept in a cookie (not localStorage,
 * which is wiped when a session ends: the theme is a device preference, not note data). Without
 * a choice, the system setting applies. index.html applies the cookie before the first paint;
 * the CSS does the rest through color-scheme and light-dark() (styles.css), in the palette in
 * use (appearance.ts).
 */
import { readCookie, writeCookie } from "./device-cookie";

export type Theme = "system" | "light" | "dark";

const COOKIE = "markling-theme";
/**
 * The top bar's colour (--bar-bg, in the palette in use) in the light or the dark theme, for the
 * browser's own toolbar on phones: read through an element of that colour scheme.
 */
function barColour(scheme: "light" | "dark"): string {
  const probe = document.createElement("span");
  probe.style.cssText = `display: none; color-scheme: ${scheme}; color: var(--bar-bg)`;
  document.documentElement.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

export function savedTheme(): Theme {
  const value = readCookie(COOKIE);
  return value === "light" || value === "dark" ? value : "system";
}

export function applyTheme(theme: Theme = savedTheme()): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = theme;
  // index.html has one theme-color per system scheme; a chosen theme sets both to its colour.
  const colours = { light: barColour("light"), dark: barColour("dark") };
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = colours[theme === "system" ? scheme : theme];
  }
}

export function setTheme(theme: Theme): void {
  writeCookie(COOKIE, theme === "system" ? null : theme);
  applyTheme(theme);
}

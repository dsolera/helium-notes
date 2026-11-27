/**
 * Light or dark theme, chosen per device in the user menu and kept in a cookie (not localStorage,
 * which is wiped when a session ends: the theme is a device preference, not note data). Without
 * a choice, the system setting applies. index.html applies the cookie before the first paint;
 * the CSS does the rest through color-scheme and light-dark() (styles.css).
 */
export type Theme = "system" | "light" | "dark";

const COOKIE = "markling-theme";
/** About 400 days, the longest lifetime browsers keep a cookie for. */
const MAX_AGE = 400 * 24 * 60 * 60;
/** The top bar's colour, for the browser's own toolbar on phones (keep in sync with --bar-bg). */
const BAR_COLOR = { light: "#ffffff", dark: "#1c1d1f" };

export function savedTheme(): Theme {
  const value = new RegExp(`(?:^|;\\s*)${COOKIE}=(light|dark)(?:;|$)`).exec(document.cookie)?.[1];
  return value === "light" || value === "dark" ? value : "system";
}

export function applyTheme(theme: Theme = savedTheme()): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = theme;
  // index.html has one theme-color per system scheme; a chosen theme sets both to its colour.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = BAR_COLOR[theme === "system" ? scheme : theme];
  }
}

export function setTheme(theme: Theme): void {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    theme === "system"
      ? `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${COOKIE}=${theme}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`;
  applyTheme(theme);
}

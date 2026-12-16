/**
 * Preferences of this device kept in cookies (the theme, whether the footer under notes and the
 * searches to try on the search page are folded): not in localStorage, which is wiped when a session ends, as they are not note data.
 * Readable by the page only for what it draws; the server ignores them.
 */

/** About 400 days, the longest lifetime browsers keep a cookie for. */
const MAX_AGE = 400 * 24 * 60 * 60;

/** The cookie's value, or null when it is not set. */
export function readCookie(name: string): string | null {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(document.cookie);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** Sets the cookie for the whole app, or removes it with null. */
export function writeCookie(name: string, value: string | null): void {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    value === null
      ? `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`;
}

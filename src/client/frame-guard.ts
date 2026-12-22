/**
 * Helium Notes never runs inside a frame (clickjacking: another page showing the app under its own,
 * to trick a tap). The server cannot send `frame-ancestors` with the app's page, which Bun's HTML
 * bundle serves, so the page checks itself. Imported first by main.ts: framed, it throws, so
 * nothing of the app starts, and the page says why. A frame that blocks scripts (sandbox) stops
 * the app from starting at all. The API's answers also refuse framing (api.ts).
 */
export function framed(win: Pick<Window, "top" | "self">): boolean {
  try {
    return win.top !== win.self;
  } catch {
    return true;
  }
}

if (framed(window)) {
  const app = document.getElementById("app");
  if (app) app.textContent = "Helium Notes cannot be shown inside another page. Open it in its own tab.";
  throw new Error("Helium Notes refuses to run inside a frame.");
}

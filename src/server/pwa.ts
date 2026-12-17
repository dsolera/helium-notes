// The installable app (Requirements: 31): the web app manifest and the service worker, both at
// the top of the site. See docs/decisions.md, "Installable app (PWA)".
import { t } from "../shared/i18n";
import { serviceWorker } from "../client/sw";
import type { Config } from "./config";
import { FONT_PATHS } from "./fonts";
import { manifestIcons } from "./icon";

/** Checked on each use: a new version, or a changed custom icon, is picked up at once. */
const HEADERS = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };

/**
 * The service worker script: the source of `serviceWorker` (src/client/sw.ts), called with the
 * worker's scope, the version and the fonts to keep. The version is in the script, so each release
 * changes its bytes and browsers install the new worker, which starts a new cache.
 */
export function serviceWorkerScript(version: string): string {
  return `"use strict";\n(${serviceWorker.toString()})(self, ${JSON.stringify(version)}, ${JSON.stringify(FONT_PATHS)});\n`;
}

/** The web app manifest. Public: browsers fetch it without the session cookie. */
export async function manifest(dataDir: string) {
  return {
    id: "/",
    name: "Markling",
    short_name: "Markling",
    description: t("app.description"),
    start_url: "/",
    scope: "/",
    display: "standalone",
    // The icon's slate: the splash screen while the app starts, whatever the theme.
    background_color: "#25272a",
    // The light theme's top bar; the page's theme-color tags take over once it has loaded.
    theme_color: "#ffffff",
    icons: await manifestIcons(dataDir),
    // Android's share sheet (Requirements: 35): text, links and files, posted to /share, where
    // the service worker takes them (src/client/sw.ts) and the page makes a note (share.ts).
    share_target: {
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] },
    },
  };
}

/**
 * Routes for Bun.serve, pinned in server.test.ts. Neither carries content from the data folder:
 * the script is fixed, and the manifest only names the icon routes (icon.ts).
 */
export function pwaRoutes(config: Config) {
  const script = serviceWorkerScript(config.version);
  return {
    "/sw.js": () =>
      new Response(script, { headers: { ...HEADERS, "Content-Type": "text/javascript; charset=utf-8" } }),
    "/manifest.webmanifest": async () =>
      new Response(JSON.stringify(await manifest(config.dataDir)), {
        headers: { ...HEADERS, "Content-Type": "application/manifest+json" },
      }),
  };
}

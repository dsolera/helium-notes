// The installable app (Requirements: 31): the web app manifest and the service worker, both at
// the top of the site. See docs/decisions.md, "Installable app (PWA)".
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { t } from "../shared/i18n";
import { serviceWorker } from "../client/sw";
import type { Config } from "./config";
import { isDemo } from "./settings";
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
    name: "Helium Notes",
    short_name: "Helium Notes",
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
  const respond = (body: string) => new Response(body, { headers: { ...HEADERS, "Content-Type": "text/javascript; charset=utf-8" } });
  // A public demo cannot be installed (Requirements: 56): neither exists, and a worker installed
  // before is removed by the browser when its script is gone.
  const notFound = () => new Response("Not found", { status: 404, headers: HEADERS });
  return {
    // In development, the version stays the same through many changes: the script also names
    // the last change to the app's source, so each one gives a new worker and a new cache, and no
    // device keeps running a copy of the page from before it (devSourceStamp).
    "/sw.js": async () => {
      if (await isDemo(config.dataDir)) return notFound();
      return respond(config.dev ? serviceWorkerScript(`${config.version}+dev.${await devSourceStamp()}`) : script);
    },
    "/manifest.webmanifest": async () => {
      if (await isDemo(config.dataDir)) return notFound();
      return new Response(JSON.stringify(await manifest(config.dataDir)), {
        headers: { ...HEADERS, "Content-Type": "application/manifest+json" },
      });
    },
  };
}

/** The app's source folders the page is built from (src/client, src/shared), next to this file's. */
const SOURCE_DIRS = ["../client", "../shared"].map((d) => fileURLToPath(new URL(d, import.meta.url)));

/**
 * When the page's source last changed, in ms: the latest modification time in its folders. Only
 * stat calls, about two hundred files; 0 when they cannot be read (a compiled build has none).
 */
export async function devSourceStamp(dirs: readonly string[] = SOURCE_DIRS): Promise<number> {
  let latest = 0;
  for (const dir of dirs) {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const info = await stat(join(entry.parentPath, entry.name)).catch(() => null);
      if (info && info.mtimeMs > latest) latest = info.mtimeMs;
    }
  }
  return Math.floor(latest);
}

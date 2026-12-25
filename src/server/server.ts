import type { Server } from "bun";
import { wellKnownRoutes } from "./auth/oauth";
import index from "../client/index.html";
import { createApi } from "./api";
import { MAX_IMPORT_BYTES } from "./import";
import type { Auth } from "./auth/auth";
import type { Config } from "./config";
import { fontRoutes } from "./fonts";
import { clientAddress } from "./net";
import type { Notifier } from "./push";
import { pwaRoutes } from "./pwa";
import type { NoteIndex } from "./search-index";

/**
 * Every path the server answers. This table is the whole public surface, and it is pinned by
 * server.test.ts:
 *
 * - `/api/*`: the API. Every route requires a session except the few in PUBLIC_PATHS
 *   (auth/routes.ts). Notes, attachments and any other content must only ever be served here.
 * - `/fonts/*`: the bundled font files, from a fixed list compiled into the executable.
 * - `/sw.js` and `/manifest.webmanifest`: the service worker and the web app manifest (pwa.ts),
 *   at the top so the worker controls every page. Fixed app files, never content.
 * - `/*`: the client app shell (HTML, JS, CSS bundled from src/client), the same for every path.
 *
 * Nothing serves files from the data folder directly (the custom app icon is read by a public
 * API route, icon.ts, from two fixed file names). Do not add a route that does: content goes
 * through an API route, behind the session check.
 */
export function createRoutes(config: Config, auth: Auth, noteIndex: NoteIndex, notifier?: Notifier) {
  const api = createApi(config, auth, noteIndex, notifier);
  // OAuth's discovery documents (auth/oauth.ts): at places fixed by the standards, public settings only.
  const wellKnown = wellKnownRoutes(config.dataDir, auth.log);
  const discovery = (req: Request) => wellKnown.fetch(req);
  return {
    "/.well-known/oauth-protected-resource": discovery,
    "/.well-known/oauth-protected-resource/api/mcp": discovery,
    "/.well-known/oauth-authorization-server": discovery,
    "/.well-known/*": discovery,
    "/api/*": (req: Request, server: Server<undefined>) =>
      api.fetch(req, {
        ip: clientAddress(server.requestIP(req)?.address, req.headers.get("x-forwarded-for"), config.trustedProxies),
        idleTimeout: (seconds) => server.timeout(req, seconds),
      }),
    ...fontRoutes,
    ...pwaRoutes(config),
    "/*": index,
  };
}

export function startServer(config: Config, auth: Auth, noteIndex: NoteIndex, port = config.port, notifier?: Notifier) {
  return Bun.serve({
    port,
    hostname: config.host,
    // The hosts are for a development server behind a proxy. Without hot reload (HELIUM_DEV_HMR),
    // the bundle is still made again after a change, for the next load of the page.
    development: config.dev && { hmr: config.devHmr !== false, ...(config.devHosts?.length ? { allowedHosts: config.devHosts } : {}) },
    // For the ZIP file of an import; every other request is held to less (api.ts, MAX_BODY_BYTES).
    maxRequestBodySize: MAX_IMPORT_BYTES,
    routes: createRoutes(config, auth, noteIndex, notifier),
  });
}

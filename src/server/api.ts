import { slowRequests } from "./stalls";
import { Hono } from "hono";
import { isDemo, readSettings } from "./settings";
import { DEMO_RESET_MS, resetDemo } from "./demo";
import type { Auth } from "./auth/auth";
import { authRoutes, PUBLIC_PATHS, requireSession, sameOrigin, type AuthEnv } from "./auth/routes";
import { revokeInterface, tokenRoutes } from "./auth/token-routes";
import { OAUTH_CORS_HEADERS, OAUTH_CORS_PATHS, oauthRoutes, publicOrigin } from "./auth/oauth";
import type { Config } from "./config";
import { configRoutes } from "./config-file";
import { exportRoutes } from "./export";
import { iconRoutes } from "./icon";
import { importRoutes, MAX_IMPORT_BYTES } from "./import";
import { mcpRoutes } from "./mcp";
import { restRoutes } from "./rest";
import { NoteStore } from "./note-store";
import { notesRoutes } from "./notes";
import { historyRoutes } from "./history-routes";
import { Notifier, pushRoutes } from "./push";
import { searchRoutes } from "./search";
import type { NoteIndex } from "./search-index";
import { storageRoutes } from "./usage";
import { peerRoutes } from "./sharing/peer-routes";
import { sharingRoutes } from "./sharing/routes";
import { Sharing, type SharingOptions } from "./sharing/service";

/**
 * Largest body of any request but an import. The server accepts up to MAX_IMPORT_BYTES (server.ts)
 * for the ZIP file of an import; every other request, including those without a session (login),
 * is held to what Bun allows by default, so nothing else reads a huge body into memory.
 */
export const MAX_BODY_BYTES = 128 * 1024 * 1024;

/**
 * Largest body of a request anyone can send, without a session, token or key: a password, a code,
 * an app's registration, an invitation's secret. Read before the rate limits, so it is kept small:
 * a few large ones at once could fill a small server's memory.
 */
export const MAX_PUBLIC_BODY_BYTES = 64 * 1024;

/** The paths held to it: the public ones, and the two calls that take an invitation's secret. */
const PUBLIC_BODY_PATHS: ReadonlySet<string> = new Set([...PUBLIC_PATHS, "/api/share/v1/invitation", "/api/share/v1/accept"]);

/**
 * What a public demo answers 403 `demo` to (Requirements: 56): logging in or out and the password,
 * the Account page (devices, tokens, apps connected), the Storage page (space used, download,
 * import), agent access and the REST API, notifications, shared folders, and changing settings.
 * Paths, each with what is below it; `PATCH /api/config` alone of its path.
 */
export const DEMO_BLOCKED: readonly string[] = [
  "/api/auth/setup",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/password",
  "/api/auth/totp",
  "/api/sessions",
  "/api/tokens",
  "/api/oauth",
  "/api/mcp",
  "/api/v1",
  "/api/storage",
  "/api/export",
  "/api/import",
  "/api/push",
  "/api/shares",
  "/api/share/v1",
];

/** Whether a demo refuses this request (DEMO_BLOCKED). */
export function demoBlocks(method: string, path: string): boolean {
  if (method === "PATCH" && path === "/api/config") return true;
  return DEMO_BLOCKED.some((p) => path === p || path.startsWith(p + "/"));
}

/** When history and bin upkeep first runs after start, then how often (NoteStore.maintain). */
const MAINTAIN_FIRST_MS = 5 * 60 * 1000;
const MAINTAIN_EVERY_MS = 24 * 60 * 60 * 1000;

/** Internal API used by Helium Notes' own frontend. Not a public, stable interface. */
export function createApi(config: Config, auth: Auth, index: NoteIndex, notifier = new Notifier(config.dataDir, auth, index), sharingOptions: SharingOptions = {}) {
  const api = new Hono<AuthEnv>().basePath("/api");

  api.use(slowRequests(auth.log));
  // No answer of the API is ever shown inside another site's page (clickjacking); the app's own
  // page checks for a frame itself (client/frame-guard.ts), as Bun serves it without these.
  api.use(async (c, next) => {
    await next();
    c.res.headers.set("X-Frame-Options", "DENY");
    // Nor in a search engine: a demo's attachments are open to anyone (the page has a meta tag, index.html).
    c.res.headers.set("X-Robots-Tag", "noindex");
    // A page left open through an update sees it is older than the server (client/update.ts). As public as /api/health.
    c.res.headers.set("X-Helium-Version", config.version);
    const csp = c.res.headers.get("Content-Security-Policy");
    c.res.headers.set("Content-Security-Policy", csp ? `${csp}; frame-ancestors 'none'` : "frame-ancestors 'none'");
  });
  api.use(async (c, next) => {
    const length = Number(c.req.header("content-length") ?? 0);
    const chunked = !c.req.header("content-length") && /chunked/i.test(c.req.header("transfer-encoding") ?? "");
    const limit = c.req.method === "POST" && c.req.path === "/api/import" ? MAX_IMPORT_BYTES : PUBLIC_BODY_PATHS.has(c.req.path) ? MAX_PUBLIC_BODY_BYTES : MAX_BODY_BYTES;
    if (length > limit) return c.json({ error: "too_large" }, 413);
    // Without a length, the size cannot be checked before reading: only the import may stream.
    if (chunked && limit !== MAX_IMPORT_BYTES) return c.json({ error: "length_required" }, 411);
    return next();
  });
  // A public demo (demo.ts): what it turns off answers 403 `demo`, before anything else looks at it.
  const demo = () => isDemo(config.dataDir);
  api.use(async (c, next) => {
    if (demoBlocks(c.req.method, c.req.path) && (await demo())) return c.json({ error: "demo" }, 403);
    return next();
  });
  // OAuth's registration and token endpoints may be called from a page on another site (claude.ai
  // registers from the user's browser): they answer any site (CORS), preflight included, and skip
  // the same-site check. They take no cookie or session, so this opens nothing (auth/oauth.ts).
  api.use(async (c, next) => {
    // Every OAuth request, and an MCP request without a token (how a client finds out it must
    // sign in), in the log as it arrives, before anything can refuse it: a failed sign-in shows
    // how far it got.
    if (c.req.path.startsWith("/api/oauth/") || (c.req.path === "/api/mcp" && !c.req.header("authorization"))) {
      auth.log(`OAuth: ${c.req.method} ${c.req.path} from ${c.env?.ip ?? "?"}${c.req.header("origin") ? `, Origin ${c.req.header("origin")}` : ""}, answering as ${publicOrigin(c.req.raw)}`);
    }
    if (!OAUTH_CORS_PATHS.has(c.req.path)) return sameOrigin(c, next);
    // Agent access off: nothing here exists, the preflight included.
    if (c.req.method === "OPTIONS") return (await readSettings(config.dataDir)).mcpEnabled ? c.body(null, 204, OAUTH_CORS_HEADERS) : c.json({ error: "Not found" }, 404);
    await next();
    for (const [name, value] of Object.entries(OAUTH_CORS_HEADERS)) c.res.headers.set(name, value);
  });
  api.use(requireSession(auth, demo));

  api.get("/health", (c) => c.json({ status: "ok", version: config.version }));
  api.route("/", authRoutes(auth, demo));
  // The core every front end works through, with the one write queue (note-store.ts).
  const store = new NoteStore(config.dataDir, index, undefined, { log: auth.log });
  // Shared folders (sharing/): made here, as the notes list names them; their routes are below.
  // As for the upkeep timers, the previous API's syncs stop when `bun --hot` makes a new one.
  const hotSharing = globalThis as { heliumSharing?: Map<string, Sharing> };
  hotSharing.heliumSharing ??= new Map();
  hotSharing.heliumSharing.get(config.dataDir)?.stop();
  const sharing = new Sharing(config.dataDir, store, { log: auth.log, passwordIsSet: () => auth.passwordIsSet(), ...sharingOptions });
  // The password removed (reset-password): shared folders end with the sessions and tokens.
  auth.onReset(() => sharing.endAll());
  hotSharing.heliumSharing.set(config.dataDir, sharing);
  api.route("/", notesRoutes(store, () => sharing.folders()));
  api.route("/", historyRoutes(store));
  api.route("/", importRoutes(config.dataDir, index, store.queue, { history: store.history, bin: store.bin, log: auth.log }));
  // History thinned and the bin emptied of what is past its time: soon after start, then daily.
  // In development, `bun --hot` makes the API again on every change: the previous timers go.
  const hot = globalThis as { heliumUpkeep?: Timer[] };
  for (const t of hot.heliumUpkeep ?? []) clearTimeout(t);
  hot.heliumUpkeep = [setTimeout(() => void store.maintain(), MAINTAIN_FIRST_MS).unref(), setInterval(() => void store.maintain(), MAINTAIN_EVERY_MS).unref()];
  // A demo is put back to the samples every 30 minutes (demo.ts), in the write queue so no save
  // is cut in half, then the index brought up to date. As the upkeep timers, replaced on `bun --hot`.
  const hotDemo = globalThis as { heliumDemoReset?: Timer };
  clearInterval(hotDemo.heliumDemoReset);
  hotDemo.heliumDemoReset = setInterval(async () => {
    if (!(await isDemo(config.dataDir))) return;
    try {
      await store.queue.run(() => resetDemo(config.dataDir, auth.log));
      await index.rescan();
    } catch (err) {
      auth.log(`Demo: reset failed (${err instanceof Error ? err.message : err})`);
    }
  }, DEMO_RESET_MS).unref();
  api.route("/", searchRoutes(store));
  api.route("/", iconRoutes(config.dataDir));
  api.route("/", storageRoutes(config.dataDir));
  api.route("/", exportRoutes(config.dataDir, auth.log));
  api.route("/", pushRoutes(config.dataDir, auth, notifier));
  api.route("/", configRoutes(config.dataDir, index, (iface) => revokeInterface(auth, iface), auth.log));
  api.route("/", tokenRoutes(config.dataDir, auth));
  api.route("/", mcpRoutes(config.dataDir, auth, store, config.version));
  api.route("/", restRoutes(config.dataDir, auth, store));
  api.route("/", oauthRoutes(config.dataDir, auth, Date.now, auth.log));
  // Shared folders: the Shares page's routes, and those the other instances call.
  api.route("/", sharingRoutes(sharing, auth));
  api.route("/", peerRoutes(sharing, auth));

  api.notFound((c) => c.json({ error: "Not found" }, 404));

  return api;
}

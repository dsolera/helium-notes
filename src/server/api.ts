import { Hono } from "hono";
import type { Auth } from "./auth/auth";
import { authRoutes, requireSession, sameOrigin, type AuthEnv } from "./auth/routes";
import { tokenRoutes } from "./auth/token-routes";
import { oauthRoutes } from "./auth/oauth";
import type { Config } from "./config";
import { configRoutes } from "./config-file";
import { exportRoutes } from "./export";
import { iconRoutes } from "./icon";
import { importRoutes, MAX_IMPORT_BYTES } from "./import";
import { mcpRoutes } from "./mcp";
import { restRoutes } from "./rest";
import { NoteStore } from "./note-store";
import { notesRoutes } from "./notes";
import { Notifier, pushRoutes } from "./push";
import { searchRoutes } from "./search";
import type { NoteIndex } from "./search-index";
import { storageRoutes } from "./usage";

/**
 * Largest body of any request but an import. The server accepts up to MAX_IMPORT_BYTES (server.ts)
 * for the ZIP file of an import; every other request, including those without a session (login),
 * is held to what Bun allows by default, so nothing else reads a huge body into memory.
 */
export const MAX_BODY_BYTES = 128 * 1024 * 1024;

/** Internal API used by Markling's own frontend. Not a public, stable interface. */
export function createApi(config: Config, auth: Auth, index: NoteIndex, notifier = new Notifier(config.dataDir, auth, index)) {
  const api = new Hono<AuthEnv>().basePath("/api");

  api.use(async (c, next) => {
    const length = Number(c.req.header("content-length") ?? 0);
    const chunked = !c.req.header("content-length") && /chunked/i.test(c.req.header("transfer-encoding") ?? "");
    const limit = c.req.method === "POST" && c.req.path === "/api/import" ? MAX_IMPORT_BYTES : MAX_BODY_BYTES;
    if (length > limit) return c.json({ error: "too_large" }, 413);
    // Without a length, the size cannot be checked before reading: only the import may stream.
    if (chunked && limit !== MAX_IMPORT_BYTES) return c.json({ error: "length_required" }, 411);
    return next();
  });
  api.use(sameOrigin);
  api.use(requireSession(auth));

  api.get("/health", (c) => c.json({ status: "ok", version: config.version }));
  api.route("/", authRoutes(auth));
  // The core every front end works through, with the one write queue (note-store.ts).
  const store = new NoteStore(config.dataDir, index);
  api.route("/", notesRoutes(store));
  api.route("/", importRoutes(config.dataDir, index, store.queue));
  api.route("/", searchRoutes(store));
  api.route("/", iconRoutes(config.dataDir));
  api.route("/", storageRoutes(config.dataDir));
  api.route("/", exportRoutes(config.dataDir));
  api.route("/", pushRoutes(config.dataDir, auth, notifier));
  api.route("/", configRoutes(config.dataDir, index, auth));
  api.route("/", tokenRoutes(config.dataDir, auth));
  api.route("/", mcpRoutes(config.dataDir, auth, store, config.version));
  api.route("/", restRoutes(config.dataDir, auth, store));
  api.route("/", oauthRoutes(config.dataDir, auth, Date.now, auth.log));

  api.notFound((c) => c.json({ error: "Not found" }, 404));

  return api;
}

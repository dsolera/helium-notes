import { Hono } from "hono";
import type { Auth } from "./auth/auth";
import { authRoutes, requireSession, sameOrigin, type AuthEnv } from "./auth/routes";
import type { Config } from "./config";
import { configRoutes } from "./config-file";
import { exportRoutes } from "./export";
import { iconRoutes } from "./icon";
import { notesRoutes } from "./notes";
import { Notifier, pushRoutes } from "./push";
import { searchRoutes } from "./search";
import type { NoteIndex } from "./search-index";
import { storageRoutes } from "./usage";

/** Internal API used by Markling's own frontend. Not a public, stable interface. */
export function createApi(config: Config, auth: Auth, index: NoteIndex, notifier = new Notifier(config.dataDir, auth, index)) {
  const api = new Hono<AuthEnv>().basePath("/api");

  api.use(sameOrigin);
  api.use(requireSession(auth));

  api.get("/health", (c) => c.json({ status: "ok", version: config.version }));
  api.route("/", authRoutes(auth));
  api.route("/", notesRoutes(config.dataDir, index));
  api.route("/", searchRoutes(index));
  api.route("/", iconRoutes(config.dataDir));
  api.route("/", storageRoutes(config.dataDir));
  api.route("/", exportRoutes(config.dataDir));
  api.route("/", pushRoutes(config.dataDir, auth, notifier));
  api.route("/", configRoutes(config.dataDir, index));

  api.notFound((c) => c.json({ error: "Not found" }, 404));

  return api;
}

import { Hono } from "hono";
import type { Auth } from "./auth/auth";
import { authRoutes, requireSession, sameOrigin, type AuthEnv } from "./auth/routes";
import type { Config } from "./config";
import { iconRoutes } from "./icon";
import { notesRoutes } from "./notes";

/** Internal API used by Markling's own frontend. Not a public, stable interface. */
export function createApi(config: Config, auth: Auth) {
  const api = new Hono<AuthEnv>().basePath("/api");

  api.use(sameOrigin);
  api.use(requireSession(auth));

  api.get("/health", (c) => c.json({ status: "ok", version: config.version }));
  api.route("/", authRoutes(auth));
  api.route("/", notesRoutes(config.dataDir));
  api.route("/", iconRoutes(config.dataDir));

  api.notFound((c) => c.json({ error: "Not found" }, 404));

  return api;
}

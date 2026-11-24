import { Hono } from "hono";
import type { Config } from "./config";

/** Internal API used by Markling's own frontend. Not a public, stable interface. */
export function createApi(config: Config) {
  const api = new Hono().basePath("/api");

  api.get("/health", (c) => c.json({ status: "ok", version: config.version }));

  api.notFound((c) => c.json({ error: "Not found" }, 404));

  return api;
}

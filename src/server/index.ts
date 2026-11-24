import index from "../client/index.html";
import { createApi } from "./api";
import { loadConfig } from "./config";
import { ensureDataDirs } from "./storage";

const config = loadConfig();

/** `markling healthcheck`: used by the container HEALTHCHECK, exits 0 when the server answers. */
async function healthcheck(): Promise<never> {
  try {
    const res = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
      signal: AbortSignal.timeout(3000),
    });
    process.exit(res.ok ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

async function main(): Promise<void> {
  await ensureDataDirs(config.dataDir);

  const api = createApi(config);

  const server = Bun.serve({
    port: config.port,
    hostname: config.host,
    development: config.dev,
    routes: {
      "/api/*": (req) => api.fetch(req),
      // Every other path is handled by the client app.
      "/*": index,
    },
  });

  console.log(
    `Markling ${config.version} listening on ${server.url} (data: ${config.dataDir}, ${config.dev ? "development" : "production"})`,
  );

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.stop();
      process.exit(0);
    });
  }
}

if (process.argv.includes("healthcheck")) {
  await healthcheck();
} else {
  await main();
}

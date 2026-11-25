import index from "../client/index.html";
import { createApi } from "./api";
import { Auth, passwordFile } from "./auth/auth";
import { PasswordStore } from "./auth/password";
import { loadConfig } from "./config";
import { fontRoutes } from "./fonts";
import { clientAddress } from "./net";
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

/**
 * `markling reset-password`: removes the password. The running server then ends every session and
 * prints a new setup code to its log. Only deletes a file, so it is safe to run as any user.
 */
async function resetPassword(): Promise<never> {
  const removed = await new PasswordStore(passwordFile(config.dataDir)).remove();
  console.log(
    removed
      ? "Password removed and all sessions ended. Open Markling and set a new password with the setup code printed in the server log."
      : "No password was set. Open Markling and set one with the setup code printed in the server log.",
  );
  process.exit(0);
}

async function main(): Promise<void> {
  await ensureDataDirs(config.dataDir);

  const auth = await Auth.open({ dataDir: config.dataDir });
  setInterval(() => auth.sessions.prune(), 60 * 60 * 1000).unref();

  const api = createApi(config, auth);

  const server = Bun.serve({
    port: config.port,
    hostname: config.host,
    development: config.dev,
    routes: {
      "/api/*": (req, server) =>
        api.fetch(req, {
          ip: clientAddress(server.requestIP(req)?.address, req.headers.get("x-forwarded-for"), config.trustedProxies),
        }),
      ...fontRoutes,
      // Every other path is handled by the client app.
      "/*": index,
    },
  });

  console.log(
    `Markling ${config.version} listening on ${server.url} (data: ${config.dataDir}, ${config.dev ? "development" : "production"})`,
  );

  if (config.trustedProxies.length > 0) {
    console.log(`Trusting X-Forwarded-For from: ${config.trustedProxies.map((r) => r.text).join(", ")}`);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.stop();
      auth.close();
      process.exit(0);
    });
  }
}

if (process.argv.includes("healthcheck")) {
  await healthcheck();
} else if (process.argv.includes("reset-password")) {
  await resetPassword();
} else {
  await main();
}

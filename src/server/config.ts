import { VERSION } from "../shared/version";
import { parseTrustedProxies, type IpRange } from "./net";

export interface Config {
  /** HTTP port the server listens on. */
  port: number;
  /** Interface the server binds to. */
  host: string;
  /** The data volume: notes (with their attachments), the index, config and sessions. */
  dataDir: string;
  /** Development mode: hot reload, unminified client bundle. */
  dev: boolean;
  /** Markling's version, from package.json (shared/version.ts). */
  version: string;
  /** Reverse proxies whose X-Forwarded-For header is believed (MARKLING_TRUSTED_PROXIES). */
  trustedProxies: IpRange[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const rawPort = env.MARKLING_PORT ?? "3000";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid MARKLING_PORT: "${rawPort}"`);
  }

  return {
    port,
    host: env.MARKLING_HOST ?? "0.0.0.0",
    dataDir: env.MARKLING_DATA_DIR ?? "./data",
    dev: env.NODE_ENV !== "production",
    version: VERSION,
    trustedProxies: parseTrustedProxies(env.MARKLING_TRUSTED_PROXIES),
  };
}

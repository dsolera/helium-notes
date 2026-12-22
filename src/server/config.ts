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
  /**
   * Names the development server is also reached by, besides IP addresses and localhost
   * (MARKLING_DEV_HOSTS): Bun refuses the bundle and hot reload under any other.
   */
  devHosts?: string[];
  /** Markling's version, from package.json (shared/version.ts). */
  version: string;
  /** Reverse proxies whose X-Forwarded-For header is believed (MARKLING_TRUSTED_PROXIES). */
  trustedProxies: IpRange[];
  /**
   * A public demo asked for by MARKLING_DEMO (Requirements: 56): at startup, demo.ts writes the
   * demo's settings into config.yaml, for hosts where the data folder cannot be filled beforehand.
   */
  demo?: boolean;
}

/** MARKLING_DEMO: `true` or `false` (also 1/0, yes/no, on/off); unset or empty is false. */
export function parseDemoVariable(raw: string | undefined): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (["", "false", "0", "no", "off"].includes(value)) return false;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  throw new Error(`Invalid MARKLING_DEMO: "${raw}" (true or false)`);
}

/**
 * MARKLING_DEV_HOSTS: hostnames separated by commas, without scheme or port; a leading `.` takes
 * every subdomain. Never "any host": that would drop Bun's protection from DNS rebinding.
 */
export function parseDevHosts(raw: string | undefined): string[] {
  const hosts = (raw ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  for (const host of hosts) {
    if (!/^\.?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) throw new Error(`Invalid MARKLING_DEV_HOSTS: "${host}" (a hostname, such as dev.example.com)`);
  }
  return hosts;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const rawPort = env.MARKLING_PORT ?? "3000";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid MARKLING_PORT: "${rawPort}"`);
  }

  const dev = env.NODE_ENV !== "production";
  return {
    port,
    host: env.MARKLING_HOST ?? "0.0.0.0",
    dataDir: env.MARKLING_DATA_DIR ?? "./data",
    dev,
    devHosts: dev ? parseDevHosts(env.MARKLING_DEV_HOSTS) : [],
    version: VERSION,
    trustedProxies: parseTrustedProxies(env.MARKLING_TRUSTED_PROXIES),
    demo: parseDemoVariable(env.MARKLING_DEMO),
  };
}

import { timingSafeEqual } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { type HashCost, PasswordStore } from "./password";
import { SessionStore } from "./sessions";
import { OAuthStore } from "./oauth-store";
import { TokenStore } from "./tokens";
import { DEFAULT_THROTTLE, LoginThrottle, type ThrottleOptions } from "./throttle";

/** Folder inside the data volume holding the password hash and the sessions database. */
export const AUTH_DIR = ".auth";
export const PASSWORD_FILE = "password";
export const SESSIONS_FILE = "sessions.db";

/** Characters for the setup code: no 0/O or 1/I. 32 symbols, so a random byte maps to one without bias. */
const SETUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SETUP_CODE_LENGTH = 12;

export interface AuthOptions {
  /** The data folder (MARKLING_DATA_DIR). */
  dataDir: string;
  log?: (message: string) => void;
  now?: () => number;
  throttle?: ThrottleOptions;
  /** The password hash's cost: the default in the app, `TEST_HASH_COST` in tests. */
  hashCost?: HashCost;
}

export function passwordFile(dataDir: string): string {
  return join(dataDir, AUTH_DIR, PASSWORD_FILE);
}

/**
 * Single-user authentication: one password, many sessions (one per device).
 *
 * When no password is set, a one-time setup code is printed to the log. Whoever opens Markling
 * must enter it to choose the password, so reaching the server first is not enough to claim it.
 */
export class Auth {
  readonly passwords: PasswordStore;
  readonly sessions: SessionStore;
  /** Access tokens for agent access and the REST API, in the sessions database. */
  readonly tokens: TokenStore;
  /** OAuth's clients and grants (oauth.ts), in the sessions database. */
  readonly oauth: OAuthStore;
  readonly throttle: LoginThrottle;
  /** The server's log (the setup code, OAuth's steps). */
  readonly log: (message: string) => void;
  private setupCode: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(dataDir: string, options: AuthOptions) {
    const dir = join(dataDir, AUTH_DIR);
    const now = options.now ?? Date.now;
    this.passwords = new PasswordStore(join(dir, PASSWORD_FILE), options.hashCost);
    this.sessions = new SessionStore(join(dir, SESSIONS_FILE), now);
    this.tokens = new TokenStore(this.sessions.db, now);
    this.oauth = new OAuthStore(this.sessions.db, now);
    this.throttle = new LoginThrottle(options.throttle ?? DEFAULT_THROTTLE, now);
    this.log = options.log ?? console.log;
  }

  static async open(options: AuthOptions): Promise<Auth> {
    await mkdir(join(options.dataDir, AUTH_DIR), { recursive: true, mode: 0o700 });
    const auth = new Auth(options.dataDir, options);
    auth.sessions.prune();
    auth.tokens.prune();
    await auth.passwordIsSet();
    return auth;
  }

  /**
   * Whether a password is set. When it is not (first run, or removed by `markling reset-password`),
   * every session is ended, every access token and OAuth grant revoked (a forgotten password may
   * mean a lost device) and a setup code is made available.
   */
  async passwordIsSet(): Promise<boolean> {
    if (await this.passwords.isSet()) return true;
    this.sessions.deleteAll();
    this.tokens.deleteAll();
    this.oauth.deleteAll();
    this.ensureSetupCode();
    return false;
  }

  /** Runs attempts one at a time, so that rate limiting counts every failure before the next try. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  checkSetupCode(input: string): boolean {
    if (!this.setupCode) return false;
    const given = Buffer.from(normalizeSetupCode(input));
    const expected = Buffer.from(this.setupCode);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** Sets the first password and discards the setup code. */
  async completeSetup(password: string): Promise<void> {
    await this.passwords.set(password);
    this.setupCode = null;
  }

  close(): void {
    this.sessions.close();
  }

  private ensureSetupCode(): void {
    if (this.setupCode) return;
    const bytes = crypto.getRandomValues(new Uint8Array(SETUP_CODE_LENGTH));
    this.setupCode = Array.from(bytes, (b) => SETUP_ALPHABET[b % SETUP_ALPHABET.length]).join("");
    const shown = this.setupCode.match(/.{4}/g)!.join("-");
    this.log(`No password is set. Open Markling and enter this setup code to choose one: ${shown}`);
  }
}

function normalizeSetupCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

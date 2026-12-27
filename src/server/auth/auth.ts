import { timingSafeEqual } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { type HashCost, PasswordStore } from "./password";
import { SessionStore } from "./sessions";
import { OAuthStore } from "./oauth-store";
import { TokenStore } from "./tokens";
import { TotpStore } from "./totp";
import { DEFAULT_THROTTLE, GLOBAL_THROTTLE, LoginThrottle, type ThrottleOptions } from "./throttle";

/** Folder inside the data volume holding the password hash and the sessions database. */
export const AUTH_DIR = ".auth";
export const PASSWORD_FILE = "password";
export const TOTP_FILE = "totp";
export const SESSIONS_FILE = "sessions.db";

/** Characters for the setup code: no 0/O or 1/I. 32 symbols, so a random byte maps to one without bias. */
const SETUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SETUP_CODE_LENGTH = 12;

/** How long the answer to a wrong password (or setup code) is held back, after the check. */
export const WRONG_PASSWORD_DELAY_MS = 1000;

/** Longest line written to the log: more is cut, so no request can fill the disk with one. */
const MAX_LOG_LINE = 2000;

/**
 * A log line made safe: some of what is logged comes from requests, those without a session
 * included (an app's name, a grant type), so line breaks and other control characters, with which
 * a request could write lines of its own ("Login: logged in…"), become spaces, and it is cut.
 */
export function logLine(message: string): string {
  const cut = message.length > MAX_LOG_LINE ? `${message.slice(0, MAX_LOG_LINE)}… (cut)` : message;
  return cut.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ");
}

/** The key of the overall limit: failed attempts from every address together. */
const GLOBAL_KEY = "all";

export interface AuthOptions {
  /** The data folder (HELIUM_DATA_DIR). */
  dataDir: string;
  log?: (message: string) => void;
  now?: () => number;
  throttle?: ThrottleOptions;
  /** The overall limit, of failures from every address together (GLOBAL_THROTTLE by default). */
  globalThrottle?: ThrottleOptions;
  /** How long a wrong password's answer is held back (WRONG_PASSWORD_DELAY_MS by default; 0 in tests). */
  wrongPasswordDelayMs?: number;
  /** The password hash's cost: the default in the app, `TEST_HASH_COST` in tests. */
  hashCost?: HashCost;
  /**
   * A public demo (demo.ts): no password is ever set, so no setup code is made at startup, and
   * the sessions of the visitors logged in without one (auth/routes.ts) are kept.
   */
  demo?: boolean;
}

export function passwordFile(dataDir: string): string {
  return join(dataDir, AUTH_DIR, PASSWORD_FILE);
}

export function totpFile(dataDir: string): string {
  return join(dataDir, AUTH_DIR, TOTP_FILE);
}

/**
 * Single-user authentication: one password, many sessions (one per device).
 *
 * When no password is set, a one-time setup code is printed to the log. Whoever opens Helium Notes
 * must enter it to choose the password, so reaching the server first is not enough to claim it.
 */
export class Auth {
  readonly passwords: PasswordStore;
  /** Two-factor login, when turned on: the authenticator app's key and the recovery codes. */
  readonly totp: TotpStore;
  readonly sessions: SessionStore;
  /** Access tokens for agent access and the REST API, in the sessions database. */
  readonly tokens: TokenStore;
  /** OAuth's clients and grants (oauth.ts), in the sessions database. */
  readonly oauth: OAuthStore;
  readonly throttle: LoginThrottle;
  /**
   * The overall limit of failed password and setup code attempts, from every address together:
   * guesses spread over many addresses are limited too, not only those from one.
   */
  readonly globalThrottle: LoginThrottle;
  private readonly wrongPasswordDelayMs: number;
  /** Set when an attempt run by `attempt` records a failure. */
  private failing = false;
  /** The server's log (the setup code, OAuth's steps), each line made safe (logLine). */
  readonly log: (message: string) => void;
  private setupCode: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Told when the password is found removed (onReset). */
  private readonly resetListeners: (() => void)[] = [];

  private constructor(dataDir: string, options: AuthOptions) {
    const dir = join(dataDir, AUTH_DIR);
    const now = options.now ?? Date.now;
    this.passwords = new PasswordStore(join(dir, PASSWORD_FILE), options.hashCost);
    this.totp = new TotpStore(join(dir, TOTP_FILE), now);
    this.sessions = new SessionStore(join(dir, SESSIONS_FILE), now);
    this.tokens = new TokenStore(this.sessions.db, now);
    this.oauth = new OAuthStore(this.sessions.db, now);
    this.throttle = new LoginThrottle(options.throttle ?? DEFAULT_THROTTLE, now);
    this.globalThrottle = new LoginThrottle(options.globalThrottle ?? GLOBAL_THROTTLE, now);
    this.wrongPasswordDelayMs = options.wrongPasswordDelayMs ?? WRONG_PASSWORD_DELAY_MS;
    const write = options.log ?? console.log;
    this.log = (message) => write(logLine(message));
  }

  static async open(options: AuthOptions): Promise<Auth> {
    await mkdir(join(options.dataDir, AUTH_DIR), { recursive: true, mode: 0o700 });
    const auth = new Auth(options.dataDir, options);
    auth.sessions.prune();
    auth.tokens.prune();
    if (!options.demo) await auth.passwordIsSet();
    return auth;
  }

  /**
   * Whether a password is set. When it is not (first run, or removed by `helium reset-password`),
   * every session is ended, every access token and OAuth grant revoked (a forgotten password may
   * mean a lost device), two-factor login turned off, shared folders ended (onReset), and a setup
   * code is made available.
   */
  async passwordIsSet(): Promise<boolean> {
    if (await this.passwords.isSet()) return true;
    this.sessions.deleteAll();
    this.tokens.deleteAll();
    this.oauth.deleteAll();
    await this.totp.remove();
    this.ensureSetupCode();
    for (const listener of this.resetListeners) listener();
    return false;
  }

  /**
   * Calls `listener` whenever the password is found not set, as sessions and tokens end then: what
   * else gives access ends too (shared folders, api.ts). At once when it is not set now. Called
   * again at each check until a password is set, so it must do nothing the second time.
   */
  onReset(listener: () => void): void {
    this.resetListeners.push(listener);
    if (this.setupCode) listener();
  }

  /**
   * Revokes every access token made by hand and every app connected through OAuth (with their
   * tokens): a password changed with that box ticked. How many tokens and apps were revoked.
   */
  revokeAccess(): number {
    const tokens = this.tokens.count();
    const grants = this.oauth.grants();
    this.oauth.codes.clear(); // An app allowed just now, its code not exchanged yet.
    for (const grant of grants) this.oauth.deleteGrant(grant.id);
    // Every token: those made by hand and the access tokens of the grants just revoked.
    this.tokens.deleteAll();
    const apps = grants.length;
    this.log(`Password changed: ${tokens} access token(s) and ${apps} connected app(s) revoked`);
    return tokens + apps;
  }

  /**
   * Runs a password (or setup code) attempt: one at a time (exclusive), and when it failed
   * (recordFailure), answered only after a short delay, outside the queue, so it slows guessing
   * without holding up anyone else's attempt.
   */
  async attempt<T>(fn: () => Promise<T>): Promise<T> {
    let failed = false;
    const result = await this.exclusive(async () => {
      this.failing = false;
      try {
        return await fn();
      } finally {
        failed = this.failing;
      }
    });
    if (failed && this.wrongPasswordDelayMs > 0) await Bun.sleep(this.wrongPasswordDelayMs);
    return result;
  }

  /** Milliseconds until an attempt from `key` may be checked: its own limit, or the overall one. */
  retryAfterMs(key: string): number {
    return Math.max(this.throttle.retryAfterMs(key), this.globalThrottle.retryAfterMs(GLOBAL_KEY));
  }

  /** A wrong password or setup code from `key`: counted for it and in the overall limit. */
  recordFailure(key: string): void {
    this.throttle.recordFailure(key);
    this.globalThrottle.recordFailure(GLOBAL_KEY);
    this.failing = true;
  }

  /** The right password from `key`: its failures, and the overall ones, are forgotten. */
  recordSuccess(key: string): void {
    this.throttle.recordSuccess(key);
    this.globalThrottle.recordSuccess(GLOBAL_KEY);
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
    this.log(`No password is set. Open Helium Notes and enter this setup code to choose one: ${shown}`);
  }
}

function normalizeSetupCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

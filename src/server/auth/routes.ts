import type { Context } from "hono";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Auth } from "./auth";
import { describeDevice } from "./device";
import { checkNewPassword } from "./password";
import { publicOrigin } from "./oauth";
import { SESSION_IDLE_TIMEOUT_MS, type Session } from "./sessions";

export type AuthEnv = {
  Bindings: {
    /** Client address: the peer, or from X-Forwarded-For when the peer is a trusted proxy. */
    ip?: string;
    /** Sets this request's idle timeout, in seconds (0: none), instead of Bun's 10 seconds. */
    idleTimeout?: (seconds: number) => void;
  };
  Variables: { session: Session };
};

export const SESSION_COOKIE = "helium_session";

/**
 * The cookie expires with the session's idle timeout and is renewed whenever the session is used,
 * so a session in regular use never expires (only logout or ending it does).
 */
const COOKIE_MAX_AGE_S = Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000);

/**
 * Sent when a device's session has ended: over HTTPS the browser wipes everything Helium Notes keeps
 * on it (caches, storage, service worker). The client also wipes what it can itself, for plain HTTP.
 * Never "cookies": browsers apply it to the whole registrable domain, so it would also delete the
 * cookie of a sign-in page in front of the server (Cloudflare Access) and those of other sites
 * under the same domain. The session's own cookie is deleted by name (endDeviceSession).
 */
const CLEAR_SITE_DATA = '"cache", "storage"';

/**
 * API paths reachable without a session. Everything else under /api requires one. The icon is
 * public because browsers fetch it on the login page and for home screens (icon.ts).
 */
export const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/auth/status",
  "/api/auth/setup",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/icon",
  "/api/icon/png",
  "/api/icon/apple-touch",
  "/api/icon/large",
  "/api/icon/maskable",
  // OAuth's client registration and token endpoint (oauth.ts): called by apps, not the browser,
  // with no session; they answer 404 while agent access is off and hold no data.
  "/api/oauth/register",
  "/api/oauth/token",
]);

/**
 * API paths guarded by an access token instead of a session (decisions.md, "Agent access through
 * MCP"): requireSession lets them through, and the routes there check the token themselves
 * (requireToken), so a session's cookie never works there and a token never works anywhere else.
 */
export const TOKEN_PATHS = new Set(["/api/mcp"]);

/**
 * Path prefixes guarded the same way: the REST API (`/api/v1/…`), and the routes other Helium Notes
 * instances call for a shared folder (`/api/share/v1/…`, sharing/peer-routes.ts), guarded by a
 * shared folder's key (or, to accept, an invitation's secret) instead of an access token.
 */
export const TOKEN_PREFIXES: readonly string[] = ["/api/v1/", "/api/share/v1/"];

/** Whether a path is guarded by a token rather than a session (TOKEN_PATHS, TOKEN_PREFIXES). */
export function isTokenPath(path: string): boolean {
  return TOKEN_PATHS.has(path) || path === "/api/v1" || path === "/api/share/v1" || TOKEN_PREFIXES.some((p) => path.startsWith(p));
}

/** For answers holding a secret shown once. */
const NO_STORE = { "Cache-Control": "no-store" };

type State = "setup" | "login" | "authenticated";

/**
 * Whether the server is a public demo now (settings.ts, isDemo): its visitors are logged in
 * without a password (Requirements: 56), each with a session of their own, made at their first
 * request. Never a demo without it.
 */
export type DemoCheck = () => Promise<boolean>;

const NO_DEMO: DemoCheck = async () => false;

/** Rejects state-changing requests sent by another site. Complements SameSite=Lax on the cookie. */
export const sameOrigin = createMiddleware<AuthEnv>(async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
  const origin = c.req.header("origin");
  if (!origin) return next(); // Not sent by a browser.
  const host = firstValue(c.req.header("x-forwarded-host")) ?? c.req.header("host");
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {
    // "null" or malformed: rejected below.
  }
  if (!host || originHost !== host) return c.json({ error: "forbidden_origin" }, 403);
  return next();
});

/** Requires a valid session on every API path except the public ones. */
export function requireSession(auth: Auth, demo: DemoCheck = NO_DEMO) {
  return createMiddleware<AuthEnv>(async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path) || isTokenPath(c.req.path)) return next();
    const resolved = await resolveSession(c, auth, demo);
    if (resolved.state !== "authenticated") {
      if (resolved.token) endDeviceSession(c);
      return c.json({ error: "unauthenticated", state: resolved.state }, 401);
    }
    c.set("session", resolved.session);
    return next();
  });
}

/** Routes for setup, login, logout, password change and the sessions page. Mounted under /api. */
export function authRoutes(auth: Auth, demo: DemoCheck = NO_DEMO) {
  const r = new Hono<AuthEnv>();

  r.get("/auth/status", async (c) => {
    const resolved = await resolveSession(c, auth, demo);
    if (resolved.state !== "authenticated" && resolved.token) endDeviceSession(c);
    // `demo`: the client hides what a demo turns off (client/demo.ts).
    if (resolved.demo) return c.json({ state: resolved.state, demo: true });
    // `twoFactor`: which field the app's dialogs show. Said only to a device logged in.
    const twoFactor = resolved.state === "authenticated" && (await auth.totp.isOn());
    return c.json(twoFactor ? { state: resolved.state, twoFactor } : { state: resolved.state });
  });

  r.post("/auth/setup", async (c) => {
    const body = await readBody(c);
    const code = stringField(body, "code");
    const password = stringField(body, "password");
    if (code === null || password === null) return c.json({ error: "invalid_request" }, 400);
    const weakness = checkNewPassword(password);
    if (weakness) return c.json({ error: "weak_password", message: weakness }, 400);

    const key = `setup:${clientKey(c)}`;
    return auth.attempt(async () => {
      if (await auth.passwords.isSet()) return c.json({ error: "already_set" }, 409);
      const wait = auth.retryAfterMs(key);
      if (wait > 0) return tooManyAttempts(c, wait);
      if (!auth.checkSetupCode(code)) {
        failed(c, auth, key, "wrong setup code");
        return c.json({ error: "wrong_setup_code" }, 401);
      }
      auth.recordSuccess(key);
      await auth.completeSetup(password);
      const session = startSession(c, auth, body);
      auth.log(`Login: password set with the setup code, ${describeSession(session)} at ${c.env?.ip ?? "an unknown address"}`);
      return c.json({ state: "authenticated" satisfies State });
    });
  });

  r.post("/auth/login", async (c) => {
    const body = await readBody(c);
    const password = stringField(body, "password");
    if (password === null) return c.json({ error: "invalid_request" }, 400);

    const key = `login:${clientKey(c)}`;
    return auth.attempt(async () => {
      if (!(await auth.passwordIsSet())) return c.json({ error: "setup_required" }, 409);
      const wait = auth.retryAfterMs(key);
      if (wait > 0) return tooManyAttempts(c, wait);
      if (!(await auth.passwords.verify(password))) {
        failed(c, auth, key, "wrong password");
        return c.json({ error: "wrong_password" }, 401);
      }
      // The right password alone never clears the failures (recordSuccess): whoever knows it
      // could otherwise guess codes without end, clearing them between guesses.
      const refused = await refuseCode(c, auth, key, body, "logging in", 401);
      if (refused) return refused;
      auth.recordSuccess(key);
      const session = startSession(c, auth, body);
      auth.log(`Login: logged in, ${describeSession(session)} at ${c.env?.ip ?? "an unknown address"}`);
      return c.json({ state: "authenticated" satisfies State });
    });
  });

  r.post("/auth/logout", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      const session = auth.sessions.validate(token);
      auth.sessions.deleteByToken(token);
      if (session) auth.log(`Login: logged out, ${describeSession(session.session)} at ${c.env?.ip ?? "an unknown address"}`);
    }
    endDeviceSession(c);
    return c.json({ state: "login" satisfies State });
  });

  r.post("/auth/password", async (c) => {
    const body = await readBody(c);
    const current = stringField(body, "current");
    const password = stringField(body, "password");
    if (current === null || password === null) return c.json({ error: "invalid_request" }, 400);
    const weakness = checkNewPassword(password);
    if (weakness) return c.json({ error: "weak_password", message: weakness }, 400);

    // Access tokens and OAuth grants are revoked too unless asked not to (`revokeAccess: false`).
    const revokeAccess = (body as Record<string, unknown>).revokeAccess !== false;
    const session = c.get("session");
    const key = `login:${clientKey(c)}`;
    return auth.attempt(async () => {
      const wait = auth.retryAfterMs(key);
      if (wait > 0) return tooManyAttempts(c, wait);
      // 403, not 401: a wrong current password must not look like an ended session to the client.
      if (!(await auth.passwords.verify(current))) {
        failed(c, auth, key, "wrong current password when changing the password");
        return c.json({ error: "wrong_password" }, 403);
      }
      // Both are asked here, unlike in confirmIdentity: an unlocked phone with the authenticator
      // app on it must not be enough to replace the password. The password first, so that a
      // mistyped one does not use up a code.
      const refused = await refuseCode(c, auth, key, body, "changing the password", 403);
      if (refused) return refused;
      auth.recordSuccess(key);
      await auth.passwords.set(password);
      const ended = auth.sessions.deleteAllExcept(session.id);
      auth.log(`Password changed, ${requester(c)}: ${ended} other device(s) logged out`);
      const revoked = revokeAccess ? auth.revokeAccess() : 0;
      return c.json({ ended, revoked });
    });
  });

  /** Two-factor login (Requirements: 58): whether it is on, and how many recovery codes are left. */
  r.get("/auth/totp", async (c) => {
    const on = await auth.totp.isOn();
    return c.json({ on, recoveryCodes: on ? await auth.totp.recoveryLeft() : null }, 200, NO_STORE);
  });

  /** `{password}`: a new key, to add to an authenticator app. Nothing is on until `confirm`. */
  r.post("/auth/totp", async (c) => {
    const body = await readBody(c);
    if (await auth.totp.isOn()) return c.json({ error: "two_factor_on" }, 409);
    const refused = await confirmIdentity(c, auth, body, "turning on two-factor login");
    if (refused) return refused;
    const key = auth.totp.begin(c.get("session").id);
    const label = encodeURIComponent(`Helium Notes:${new URL(publicOrigin(c.req.raw)).hostname}`);
    return c.json({ key, uri: `otpauth://totp/${label}?secret=${key}&issuer=Helium%20Notes` }, 200, NO_STORE);
  });

  /** `{code}`: the new key's first code turns two-factor login on. Answers the recovery codes, once. */
  r.post("/auth/totp/confirm", async (c) => {
    const code = stringField(await readBody(c), "code");
    if (code === null) return c.json({ error: "code_required" }, 403);
    return auth.exclusive(async () => {
      if (await auth.totp.isOn()) return c.json({ error: "two_factor_on" }, 409);
      const confirmed = await auth.totp.confirm(c.get("session").id, code);
      if (confirmed.result === "clock") return c.json({ error: "clock_off", minutes: confirmed.minutes }, 403);
      if (confirmed.result === "ok") {
        auth.log(`Two-factor login turned on, ${requester(c)}`);
        return c.json({ recoveryCodes: confirmed.recoveryCodes }, 200, NO_STORE);
      }
      return confirmed.result === "none" ? c.json({ error: "two_factor_expired" }, 409) : c.json({ error: "wrong_code" }, 403);
    });
  });

  /** `{code}`: a new set of recovery codes, answered once; the old ones stop working. */
  r.post("/auth/totp/recovery-codes", async (c) => {
    const body = await readBody(c);
    if (!(await auth.totp.isOn())) return c.json({ error: "two_factor_off" }, 409);
    const refused = await confirmIdentity(c, auth, body, "making new recovery codes");
    if (refused) return refused;
    const recoveryCodes = await auth.exclusive(() => auth.totp.newRecoveryCodes());
    if (!recoveryCodes) return c.json({ error: "two_factor_off" }, 409);
    auth.log(`Two-factor login: new recovery codes made, ${requester(c)}`);
    return c.json({ recoveryCodes }, 200, NO_STORE);
  });

  /** `{code}`: turns two-factor login off; the key and the recovery codes are deleted. */
  r.delete("/auth/totp", async (c) => {
    const body = await readBody(c);
    if (!(await auth.totp.isOn())) return c.json({ error: "two_factor_off" }, 409);
    const refused = await confirmIdentity(c, auth, body, "turning off two-factor login");
    if (refused) return refused;
    await auth.exclusive(() => auth.totp.remove());
    auth.log(`Two-factor login turned off, ${requester(c)}`);
    return c.json({ on: false });
  });

  r.get("/sessions", (c) => {
    const current = c.get("session");
    const sessions = auth.sessions.list().map((s) => ({
      id: s.id,
      device: describeDevice(s.userAgent, s.installed),
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      lastIp: s.lastIp,
      notifications: s.notifications,
      current: s.id === current.id,
    }));
    return c.json({ sessions });
  });

  r.delete("/sessions/:id", (c) => {
    const id = c.req.param("id");
    const ended = auth.sessions.list().find((s) => s.id === id);
    if (!auth.sessions.delete(id)) return c.json({ error: "not_found" }, 404);
    if (id !== c.get("session").id) auth.log(`Login: ${ended ? describeSession(ended) : "a device"} logged out from the Account page, ${requester(c)}`);
    else auth.log(`Login: logged out from the Account page, ${requester(c)}`);
    if (id === c.get("session").id) {
      endDeviceSession(c);
      return c.json({ state: "login" satisfies State });
    }
    return c.json({ state: "authenticated" satisfies State });
  });

  r.post("/sessions/end-others", (c) => {
    const ended = auth.sessions.deleteAllExcept(c.get("session").id);
    auth.log(`Login: ${ended} other device(s) logged out from the Account page, ${requester(c)}`);
    return c.json({ ended });
  });

  return r;
}

type Resolved =
  | { state: "setup" | "login"; token: string | undefined; demo?: undefined }
  | { state: "authenticated"; session: Session; demo?: true };

async function resolveSession(c: Context<AuthEnv>, auth: Auth, demo: DemoCheck): Promise<Resolved> {
  const token = getCookie(c, SESSION_COOKIE);
  // A demo has no password: a visitor without a session gets one at once (passwordIsSet, which
  // would end every session without a password, is never asked).
  if (await demo()) {
    const result = token ? auth.sessions.validate(token, c.env?.ip) : null;
    if (result) {
      if (result.renewed) setSessionCookie(c, token!);
      return { state: "authenticated", session: result.session, demo: true };
    }
    const session = startSession(c, auth, null);
    auth.log(`Login: demo visitor, ${describeSession(session)} at ${c.env?.ip ?? "an unknown address"}`);
    return { state: "authenticated", session, demo: true };
  }
  if (!(await auth.passwordIsSet())) return { state: "setup", token };
  const result = token ? auth.sessions.validate(token, c.env?.ip) : null;
  if (!result) return { state: "login", token };
  if (result.renewed) setSessionCookie(c, token!);
  return { state: "authenticated", session: result.session };
}

function startSession(c: Context<AuthEnv>, auth: Auth, body: unknown): Session {
  const installed = typeof body === "object" && body !== null && (body as Record<string, unknown>).installed === true;
  const { session, token } = auth.sessions.create(c.req.header("user-agent") ?? "", installed, c.env?.ip);
  setSessionCookie(c, token);
  return session;
}

function setSessionCookie(c: Context<AuthEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Lax",
    maxAge: COOKIE_MAX_AGE_S,
  });
}

/** Removes the cookie and asks the browser to wipe Helium Notes' data on this device. */
function endDeviceSession(c: Context<AuthEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: isHttps(c) });
  c.header("Clear-Site-Data", CLEAR_SITE_DATA);
}

/**
 * Checks again who is asking, before something that opens the notes to others (making a token,
 * allowing an app, sharing a folder) or changes two-factor login: the body's `password`, or, with
 * two-factor login on, its `code` instead (of the authenticator app, or a recovery code).
 * Rate-limited with the logins from the same address. Null when it is right; otherwise the answer
 * to send: 403 `password_required` or `code_required` without one (or without `auth`), 403
 * `wrong_password`, `wrong_code` or `code_used` (not 401, which would look like an ended
 * session), 429 while blocked. Checked last by its callers: a code works only once.
 */
export async function confirmIdentity(c: Context<AuthEnv>, auth: Auth | undefined, body: unknown, purpose: string): Promise<Response | null> {
  if (!auth) return c.json({ error: "password_required" }, 403);
  const key = `login:${clientKey(c)}`;
  return auth.attempt(async () => {
    const wait = auth.retryAfterMs(key);
    if (await auth.totp.isOn()) {
      if (wait > 0) return tooManyAttempts(c, wait);
      const refused = await refuseCode(c, auth, key, body, purpose, 403);
      if (refused) return refused;
    } else {
      const password = stringField(body, "password");
      if (password === null) return c.json({ error: "password_required" }, 403);
      if (wait > 0) return tooManyAttempts(c, wait);
      if (!(await auth.passwords.verify(password))) {
        failed(c, auth, key, `wrong password when ${purpose}`);
        return c.json({ error: "wrong_password" }, 403);
      }
    }
    auth.recordSuccess(key);
    return null;
  });
}

/**
 * With two-factor login on, checks the body's `code` and uses it up: null when it is right, or
 * when two-factor login is off; otherwise the answer to send, with `status`. Run inside
 * `auth.attempt`, after the rate limit. A missing code or one used already is not a failed
 * attempt; a file that cannot be read refuses everyone, and the log says what to do.
 */
async function refuseCode(c: Context<AuthEnv>, auth: Auth, key: string, body: unknown, purpose: string, status: 401 | 403): Promise<Response | null> {
  if (!(await auth.totp.isOn())) return null;
  const code = stringField(body, "code");
  if (code === null) return c.json({ error: "code_required" }, status);
  const checked = await auth.totp.check(code);
  switch (checked.result) {
    case "ok":
      return null;
    case "recovery":
      auth.log(`Two-factor login: a recovery code used when ${purpose}, ${checked.left} left, ${requester(c)}`);
      return null;
    case "used":
      return c.json({ error: "code_used" }, status);
    case "unreadable":
      auth.log("Two-factor login: .auth/totp cannot be read, so no code can be checked. Restore it, or run `helium-notes disable-2fa` to log in with the password alone.");
      return c.json({ error: "two_factor_unreadable" }, 500);
    case "wrong": {
      const known = purpose === "logging in" || purpose === "changing the password";
      failed(c, auth, key, `${known ? "right password, " : ""}wrong two-factor code when ${purpose}`);
      return c.json({ error: "wrong_code" }, status);
    }
  }
}

/**
 * Who sent a request, for the log: the device (from its session, when it has one) and the client
 * address. Never a password, token or cookie.
 */
export function requester(c: Context<AuthEnv>): string {
  const session = c.get("session") as Session | undefined;
  const ip = c.env?.ip ?? "an unknown address";
  return session ? `${describeSession(session)} at ${ip}` : `from ${ip}`;
}

function describeSession(session: Pick<Session, "userAgent" | "installed">): string {
  return describeDevice(session.userAgent, session.installed);
}

/**
 * A wrong password or setup code: counted (Auth.recordFailure) and logged with who sent it and,
 * once the attempts are held back, for how long.
 */
function failed(c: Context<AuthEnv>, auth: Auth, key: string, what: string): void {
  auth.recordFailure(key);
  const wait = auth.retryAfterMs(key);
  auth.log(`Login failed: ${what}, ${requester(c)}${wait > 0 ? `; further attempts held back ${Math.ceil(wait / 1000)} s` : ""}`);
}

function tooManyAttempts(c: Context<AuthEnv>, waitMs: number) {
  const retryAfter = Math.ceil(waitMs / 1000);
  c.header("Retry-After", String(retryAfter));
  return c.json({ error: "too_many_attempts", retryAfter }, 429);
}

/**
 * HTTPS as seen by the browser. Behind a reverse proxy the server itself speaks plain HTTP, so the
 * proxy's X-Forwarded-Proto is used. It only decides the cookie's Secure flag, so trusting it is safe.
 */
function isHttps(c: Context<AuthEnv>): boolean {
  if (new URL(c.req.url).protocol === "https:") return true;
  return firstValue(c.req.header("x-forwarded-proto")) === "https";
}

function clientKey(c: Context<AuthEnv>): string {
  return c.env?.ip ?? "unknown";
}

async function readBody(c: Context<AuthEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

function stringField(body: unknown, name: string): string | null {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>)[name];
  return typeof value === "string" && value.length > 0 && value.length <= 4096 ? value : null;
}

function firstValue(header: string | undefined): string | undefined {
  return header?.split(",")[0]?.trim() || undefined;
}

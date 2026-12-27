import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { readSettings } from "../settings";
import type { Auth } from "./auth";
import { publicOrigin } from "./oauth";
import { confirmIdentity, requester, type AuthEnv } from "./routes";
import { MAX_TOKEN_NAME_LENGTH, MAX_TOKENS, TOKEN_INTERFACES, type TokenInfo, type TokenInterface, type TokenScope } from "./tokens";

/** The longest expiry offered: ten years, which is as good as never but still an end. */
const MAX_EXPIRY_DAYS = 3650;

/** Which interfaces config.yaml turns on now (read again at every use, like every option). */
async function enabledInterfaces(dataDir: string): Promise<Record<TokenInterface, boolean>> {
  const { mcpEnabled, restEnabled } = await readSettings(dataDir);
  return { mcp: mcpEnabled, rest: restEnabled };
}

/**
 * The Account page's tokens (Requirements: 42): `GET /api/tokens` lists them, with which
 * interfaces are on; `POST /api/tokens` makes one by hand and answers its secret, once;
 * `DELETE /api/tokens/:id` revokes one. Mounted under /api, behind the session check: only the
 * app, logged in, manages tokens, and a token cannot (it never works on /api).
 */
export function tokenRoutes(dataDir: string, auth: Auth) {
  const r = new Hono<AuthEnv>();

  r.get("/tokens", async (c) =>
    c.json({ tokens: auth.tokens.list(), enabled: await enabledInterfaces(dataDir) }, 200, { "Cache-Control": "no-store" }),
  );

  /**
   * `{name, scope, interfaces, expiresInDays, password}`: a name to tell it apart, `read` or
   * `write`, where it works (each turned on: 409 `interface_off` otherwise, so none is made while
   * agent access is off), days until it stops working, or null for never, and the password
   * (or `code`, with two-factor login on), asked again (confirmIdentity): a session left open on a lost device must not be enough to
   * make a token, which would outlive that session.
   */
  r.post("/tokens", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "invalid_request" }, 400);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > MAX_TOKEN_NAME_LENGTH) return c.json({ error: "invalid_name" }, 400);
    const scope = body.scope;
    if (scope !== "read" && scope !== "write") return c.json({ error: "invalid_request" }, 400);
    const interfaces = body.interfaces;
    if (
      !Array.isArray(interfaces) ||
      !interfaces.length ||
      !interfaces.every((i) => TOKEN_INTERFACES.includes(i as TokenInterface))
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const days = body.expiresInDays;
    if (days !== null && !(Number.isInteger(days) && (days as number) >= 1 && (days as number) <= MAX_EXPIRY_DAYS)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const enabled = await enabledInterfaces(dataDir);
    const off = (interfaces as TokenInterface[]).find((i) => !enabled[i]);
    if (off) return c.json({ error: "interface_off", interface: off }, 409);
    if (auth.tokens.count() >= MAX_TOKENS) return c.json({ error: "too_many_tokens" }, 409);
    const refused = await confirmIdentity(c, auth, body, "making an access token");
    if (refused) return refused;
    const { info, token } = auth.tokens.create({
      name,
      scope: scope as TokenScope,
      interfaces: interfaces as TokenInterface[],
      expiresInDays: days as number | null,
    });
    auth.log(`Token: "${info.name}" made (${info.scope}, ${info.interfaces.map(interfaceName).join(" and ")}, ${days === null ? "never expires" : `expires in ${days} days`}), ${requester(c)}`);
    return c.json({ token, info }, 201);
  });

  r.delete("/tokens/:id", (c) => {
    const id = c.req.param("id");
    const revoked = auth.tokens.list().find((t) => t.id === id);
    if (!auth.tokens.delete(id)) return c.json({ error: "not_found" }, 404);
    auth.log(`Token: "${revoked?.name ?? id}" revoked, ${requester(c)}`);
    return c.json({ revoked: true });
  });

  return r;
}

/**
 * Revokes what works on an interface turned off from the Settings page (Requirements: 42): the
 * tokens made for it (those made for both keep the other), and for MCP the apps connected through
 * OAuth, with their tokens. Logged, so it can be followed.
 */
export function revokeInterface(auth: Auth, iface: TokenInterface): void {
  let apps = 0;
  if (iface === "mcp") auth.oauth.codes.clear(); // OAuth is for MCP only.
  for (const grant of auth.oauth.grants()) {
    if (!grant.interfaces.includes(iface)) continue;
    auth.oauth.deleteGrant(grant.id);
    auth.tokens.deleteForGrant(grant.id);
    apps++;
  }
  const { deleted, narrowed } = auth.tokens.revokeInterface(iface);
  auth.log(`${iface === "mcp" ? "MCP server" : "REST API"} turned off: ${deleted} token(s) and ${apps} connected app(s) revoked, ${narrowed} token(s) kept for the other interface`);
}

/** An interface as the log names it. */
function interfaceName(iface: TokenInterface): string {
  return iface === "mcp" ? "MCP" : "the REST API";
}

/** The token a request carries, `Authorization: Bearer …`; null without one. Cookies never count. */
function bearer(header: string | undefined): string | null {
  const m = header ? /^Bearer +(\S+) *$/i.exec(header) : null;
  return m ? m[1]! : null;
}

/**
 * Requires a token made for `iface` on every request it guards, for agent access (`/api/mcp`)
 * and the REST API (`/api/v1`). While the interface is off (config.yaml), everything answers 404
 * as an unknown path, and no token is even looked at. A session's cookie is never enough: only
 * `Authorization: Bearer`, so a web page cannot use the browser's login here. A missing or bad
 * token answers 401 with `WWW-Authenticate: Bearer`; failed attempts are rate-limited by client
 * address, like logins (429). The token's details are in `c.var.token`; its scope is the
 * route's to check.
 */
export function requireToken(dataDir: string, auth: Auth, iface: TokenInterface) {
  return createMiddleware<AuthEnv & { Variables: { token: TokenInfo } }>(async (c, next) => {
    if (!(await enabledInterfaces(dataDir))[iface]) return c.json({ error: "Not found" }, 404);
    // The password removed by `reset-password`, in another process: this revokes every token, so
    // the one sent is refused below. After the setting, as a demo has no password and must not be asked.
    await auth.passwordIsSet();
    const key = `token:${c.env?.ip ?? "unknown"}`;
    const wait = auth.throttle.retryAfterMs(key);
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "too_many_attempts", retryAfter }, 429);
    }
    const sent = bearer(c.req.header("authorization"));
    let reason = "";
    const token = sent ? auth.tokens.validate(sent, iface, c.env?.ip, (r) => (reason = r)) : null;
    if (!token) {
      if (sent) {
        auth.throttle.recordFailure(key);
        const held = auth.throttle.retryAfterMs(key);
        auth.log(`Token refused on ${interfaceName(iface)}: ${reason}, from ${c.env?.ip ?? "an unknown address"}${held > 0 ? `; further attempts held back ${Math.ceil(held / 1000)} s` : ""}`);
      } else if (c.req.header("authorization")) {
        auth.log(`Token refused on ${interfaceName(iface)}: Authorization is not Bearer, from ${c.env?.ip ?? "an unknown address"}`);
      }
      // For MCP, where to find how to sign in with OAuth (RFC 9728); clients with a fixed token ignore it.
      const metadata = iface === "mcp" ? `resource_metadata="${publicOrigin(c.req.raw)}/.well-known/oauth-protected-resource/api/mcp"` : null;
      const params = [sent ? 'error="invalid_token"' : null, metadata].filter(Boolean).join(", ");
      c.header("WWW-Authenticate", params ? `Bearer ${params}` : "Bearer");
      return c.json({ error: "unauthenticated" }, 401);
    }
    if (token.grantId) auth.oauth.touch(token.grantId, c.env?.ip);
    c.set("token", token);
    return next();
  });
}

/**
 * OAuth for agent access (Requirements: 42; decisions.md, "Agent access through MCP"): Helium Notes is
 * the authorization server for its one user, so a connector added on claude.ai (or any MCP client
 * that speaks OAuth) can sign in without a token copied by hand. Only while `mcp.enabled` is on;
 * everything here answers 404 otherwise. Tokens it issues work on `/api/mcp` only.
 *
 * - Discovery: protected resource metadata (RFC 9728) and authorization server metadata (RFC 8414)
 *   under `/.well-known/` (wellKnownRoutes), the only top-level routes this adds. The MCP 401
 *   points to the first (requireToken).
 * - Clients register themselves (Dynamic Client Registration, RFC 7591) at `/api/oauth/register`,
 *   as public clients (no secret). Redirect addresses: https, or http on a loopback address
 *   (Claude Code), whose port may change (RFC 8252).
 * - The user allows a client on the consent page of the app (`/oauth/authorize`, oauth-view.ts),
 *   logged in, with the password asked again, choosing read or read-write. The page talks to the
 *   session-guarded `/api/oauth/request` and `/api/oauth/authorize`.
 * - `/api/oauth/token` exchanges the code (PKCE S256 required) for an access token (an hour) and
 *   a refresh token (90 days from its last use, replaced at each use), and refreshes.
 * - The Account page lists the grants (`/api/oauth/grants`); revoking one ends all its tokens.
 */
import { t } from "../../shared/i18n";
import { Hono, type Context } from "hono";
import { readSettings } from "../settings";
import type { Auth } from "./auth";
import type { OAuthClient } from "./oauth-store";
import { confirmIdentity, requester, type AuthEnv } from "./routes";
import type { TokenScope } from "./tokens";

/** The consent page of the app, where clients send the user. */
export const AUTHORIZE_PAGE = "/oauth/authorize";
export const REGISTER_PATH = "/api/oauth/register";
export const TOKEN_PATH = "/api/oauth/token";

/** The endpoints a page on another site may call (CORS): they hold no session and take no cookie. */
export const OAUTH_CORS_PATHS: ReadonlySet<string> = new Set([REGISTER_PATH, TOKEN_PATH]);

/** Their CORS headers: any site, never with credentials (no cookie is ever sent to them). */
export const OAUTH_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

/** An access token lasts an hour; the client refreshes it. */
export const ACCESS_LIFETIME_MS = 60 * 60 * 1000;
/** An authorization code must be exchanged within this time, once. */
const CODE_LIFETIME_MS = 5 * 60 * 1000;
/** Registrations from one address within an hour: enough for any real client. */
const REGISTRATIONS_PER_HOUR = 10;

const SCOPES: readonly TokenScope[] = ["read", "write"];

async function mcpEnabled(dataDir: string): Promise<boolean> {
  return (await readSettings(dataDir)).mcpEnabled;
}

/**
 * Helium Notes' address as the client sees it: the host from `X-Forwarded-Host` behind a reverse
 * proxy that forwards to Helium Notes' own address (a Cloudflare Tunnel to `192.168.1.10:3000` sends
 * that as `Host`), else from the request, as the same-site check reads it (auth/routes.ts); the
 * scheme from what the reverse proxy in front says (it speaks plain HTTP to Helium Notes): `X-Forwarded-Proto`, or
 * Cloudflare's `CF-Visitor` (`{"scheme":"https"}`), which a Cloudflare Tunnel sends when the
 * other may be missing. The issuer, the MCP resource and every endpoint in the metadata are built
 * on it, so they match the address the client used: an `http://` one where the client used
 * https makes clients give up after reading the metadata.
 */
export function publicOrigin(req: Request): string {
  const url = new URL(req.url);
  const forwarded = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const visitor = /"scheme"\s*:\s*"(https?)"/i.exec(req.headers.get("cf-visitor") ?? "")?.[1]?.toLowerCase();
  const scheme = forwarded === "https" || forwarded === "http" ? forwarded : (visitor ?? url.protocol.slice(0, -1));
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost && /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(forwardedHost) ? forwardedHost : url.host;
  // The scheme's default port is no part of the address (https://notes.example.com, not …:443).
  const bare = host.replace(scheme === "https" ? /:443$/ : /:80$/, "");
  return `${scheme}://${bare}`.toLowerCase();
}

/** The MCP endpoint's address, the `resource` OAuth tokens are for. */
export const mcpResource = (origin: string) => `${origin}/api/mcp`;

/** A URL in its canonical form (RFC 8707 as Claude sends it): lowercase scheme and host, no default port, no trailing slash. */
function canonical(value: string): string | null {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href.replace(/\/$/, "").toLowerCase();
  } catch {
    return null;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a redirect address may be registered: https, or http on a loopback address; no fragment. */
function validRedirect(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const url = new URL(value);
    if (url.hash) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  } catch {
    return false;
  }
}

/** Whether `uri` is one of the client's: exactly, or a loopback one whatever its port (RFC 8252). */
function redirectAllowed(client: OAuthClient, uri: string): boolean {
  if (client.redirectUris.includes(uri)) return true;
  let asked: URL;
  try {
    asked = new URL(uri);
  } catch {
    return false;
  }
  if (asked.protocol !== "http:" || !LOOPBACK.has(asked.hostname)) return false;
  return client.redirectUris.some((registered) => {
    const r = new URL(registered);
    return r.protocol === "http:" && r.hostname === asked.hostname && r.pathname === asked.pathname && r.search === asked.search;
  });
}

/** What a client asks for on the consent page, as it sends it in the authorization request. */
interface AuthorizationRequest {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
  resource?: string;
}

type Checked =
  | { ok: true; client: OAuthClient; redirectUri: string; scope: TokenScope; state: string | undefined; resource: string }
  | { ok: false; error: string; message: string };

/**
 * Checks an authorization request. Anything wrong is shown on the page, never sent to the
 * redirect address: a client or address not registered could otherwise send the user anywhere.
 */
function checkRequest(auth: Auth, origin: string, q: AuthorizationRequest): Checked {
  const client = q.client_id ? auth.oauth.client(q.client_id) : null;
  if (!client) return { ok: false, error: "invalid_client", message: t("oauth.invalidClient") };
  if (!q.redirect_uri || !redirectAllowed(client, q.redirect_uri)) {
    return { ok: false, error: "invalid_redirect", message: t("oauth.invalidRedirect") };
  }
  if (q.response_type !== "code") return { ok: false, error: "unsupported_response_type", message: t("oauth.notCode") };
  if (!q.code_challenge || q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge)) {
    return { ok: false, error: "invalid_request", message: t("oauth.noPkce") };
  }
  const resource = mcpResource(origin);
  if (q.resource !== undefined && canonical(q.resource) !== canonical(resource)) {
    return { ok: false, error: "invalid_target", message: t("oauth.wrongResource", { resource: String(q.resource) }) };
  }
  const asked = (q.scope ?? "").split(/\s+/).filter(Boolean);
  return {
    ok: true,
    client,
    redirectUri: q.redirect_uri,
    scope: asked.includes("write") ? "write" : "read",
    state: q.state,
    resource,
  };
}

/** The redirect address with these answers added to its query. */
function redirectWith(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  return url.href;
}

function sha256base64url(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("base64url");
}

function randomCode(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** What a client sent, short enough for the log (which makes it one line: auth.ts, logLine). */
const clip = (text: string) => (text.length > 100 ? `${text.slice(0, 100)}…` : text);

/** An OAuth error answer (RFC 6749 §5.2): `{error, error_description}`, never cached. */
function oauthError(c: Context<AuthEnv>, error: string, description: string, status: 400 | 401 | 404 | 429 = 400) {
  return c.json({ error, error_description: description }, status, { "Cache-Control": "no-store" });
}

/**
 * The OAuth routes under `/api`: registration and the token endpoint (public, in PUBLIC_PATHS),
 * and the consent page's and Account page's (behind the session).
 */
export function oauthRoutes(dataDir: string, auth: Auth, now: () => number = Date.now, log: (message: string) => void = console.log) {
  const r = new Hono<AuthEnv>();
  /** Each step in the server's log, refusals with their reason, so a failed sign-in can be followed; never a secret. */
  const note = (message: string) => log(`OAuth: ${message}`);
  const { codes } = auth.oauth;
  const registrations = new Map<string, number[]>();

  const prune = () => {
    for (const [key, code] of codes) if (code.expiresAt <= now()) codes.delete(key);
  };

  /** `POST /api/oauth/register`: Dynamic Client Registration, public clients only. */
  r.post("/oauth/register", async (c) => {
    if (!(await mcpEnabled(dataDir))) return c.json({ error: "Not found" }, 404);
    const ip = c.env?.ip ?? "unknown";
    const recent = (registrations.get(ip) ?? []).filter((t) => t > now() - 60 * 60 * 1000);
    if (recent.length >= REGISTRATIONS_PER_HOUR) {
      note(`registration refused from ${ip}: too many in an hour (is the proxy in HELIUM_TRUSTED_PROXIES?)`);
      return oauthError(c, "too_many_requests", "Too many registrations from this address; try again later", 429);
    }
    registrations.set(ip, [...recent, now()]);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      note("registration refused: the body is not JSON");
      return oauthError(c, "invalid_client_metadata", "Send the client's metadata as JSON");
    }
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) {
      note(`registration refused: redirect_uris ${JSON.stringify(uris)?.slice(0, 300)}`);
      return oauthError(c, "invalid_redirect_uri", "redirect_uris: 1 to 10 addresses, https or http on a loopback address, without a fragment");
    }
    // Every client is registered as a public one, with PKCE: a client asking for another method is
    // told so in the answer (RFC 7591 lets the server choose), rather than refused.
    const name = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim().slice(0, 100) : "An app";
    const client = auth.oauth.register(name, uris as string[]);
    if (!client) {
      note("registration refused: 50 apps registered already");
      return oauthError(c, "temporarily_unavailable", "Too many apps are registered; revoke some in Helium Notes first", 400);
    }
    note(`registered "${name}" (${client.id}), returning to ${(uris as string[]).map((u) => new URL(u).host).join(", ")}; it asked for ${clip(JSON.stringify(body.token_endpoint_auth_method ?? "none"))}, answered "none"`);
    return c.json(
      {
        client_id: client.id,
        client_id_issued_at: Math.floor(client.createdAt / 1000),
        client_name: client.name,
        redirect_uris: client.redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      201,
      { "Cache-Control": "no-store" },
    );
  });

  /** `GET /api/oauth/request?…`: the consent page checks the request and learns what to show. */
  r.get("/oauth/request", async (c) => {
    if (!(await mcpEnabled(dataDir))) return c.json({ error: "mcp_off" }, 409);
    const query = c.req.query() as AuthorizationRequest;
    const checked = checkRequest(auth, publicOrigin(c.req.raw), query);
    if (!checked.ok) {
      note(`consent page refused the request: ${checked.error} (client ${query.client_id}, redirect ${query.redirect_uri}, resource ${query.resource}, PKCE ${query.code_challenge_method})`);
      return c.json({ error: checked.error, message: checked.message }, 400);
    }
    note(`consent page shown for "${checked.client.name}" (${checked.client.id}), scope asked ${JSON.stringify(query.scope ?? "")}`);
    return c.json({ client: checked.client.name, redirectHost: new URL(checked.redirectUri).host, scope: checked.scope });
  });

  /**
   * `POST /api/oauth/authorize`: the user's answer, `{request, allow, scope, password | code}`. Allowed,
   * with the right password: a code for the client. Refused: `access_denied`. Either way the page
   * is told where to send the browser.
   */
  r.post("/oauth/authorize", async (c) => {
    if (!(await mcpEnabled(dataDir))) return c.json({ error: "mcp_off" }, 409);
    const body = (await c.req.json().catch(() => null)) as { request?: AuthorizationRequest; allow?: unknown; scope?: unknown; password?: unknown } | null;
    if (!body || typeof body.request !== "object" || body.request === null) return c.json({ error: "invalid_request" }, 400);
    const origin = publicOrigin(c.req.raw);
    const checked = checkRequest(auth, origin, body.request);
    if (!checked.ok) return c.json({ error: checked.error, message: checked.message }, 400);
    if (body.allow !== true) {
      note(`"${checked.client.name}" denied by the user`);
      return c.json({ redirect: redirectWith(checked.redirectUri, { error: "access_denied", state: checked.state, iss: origin }) });
    }
    const scope = body.scope === "write" ? "write" : body.scope === "read" ? "read" : null;
    if (!scope || !SCOPES.includes(scope)) return c.json({ error: "invalid_request" }, 400);
    const refused = await confirmIdentity(c, auth, body, `allowing "${checked.client.name}" through OAuth`);
    if (refused) return refused;
    prune();
    const code = randomCode();
    codes.set(sha256base64url(code), {
      clientId: checked.client.id,
      redirectUri: checked.redirectUri,
      redirectHost: new URL(checked.redirectUri).host,
      challenge: body.request.code_challenge!,
      scope,
      resource: checked.resource,
      expiresAt: now() + CODE_LIFETIME_MS,
    });
    note(`"${checked.client.name}" allowed (${scope}); code sent to ${new URL(checked.redirectUri).host}, issuer ${origin}`);
    return c.json({ redirect: redirectWith(checked.redirectUri, { code, state: checked.state, iss: origin }) });
  });

  /**
   * `POST /api/oauth/token`: `authorization_code` (with the PKCE verifier) or `refresh_token`,
   * form-encoded as OAuth sends it (JSON accepted too). Failures are rate-limited by address.
   */
  r.post("/oauth/token", async (c) => {
    if (!(await mcpEnabled(dataDir))) return c.json({ error: "Not found" }, 404);
    await auth.passwordIsSet(); // Removed (reset-password): every app and refresh token ends now.
    const key = `oauth:${c.env?.ip ?? "unknown"}`;
    const wait = auth.throttle.retryAfterMs(key);
    if (wait > 0) {
      c.header("Retry-After", String(Math.ceil(wait / 1000)));
      return oauthError(c, "too_many_requests", "Too many failed attempts; try again later", 429);
    }
    const type = c.req.header("content-type") ?? "";
    const raw = /application\/json/i.test(type) ? await c.req.json().catch(() => null) : await c.req.parseBody().catch(() => null);
    const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : undefined);
    const fail = (error: string, description: string) => {
      note(`token refused (${clip(str("grant_type") ?? "no grant_type")}, client ${clip(clientId ?? "none")}): ${error}, ${description}`);
      auth.throttle.recordFailure(key);
      return oauthError(c, error, description, error === "invalid_client" ? 401 : 400);
    };
    // The client's id in the body, as public clients send it, or in a Basic header (with an empty secret).
    const basic = /^Basic\s+(.+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const fromHeader = basic ? decodeURIComponent(Buffer.from(basic, "base64").toString().split(":")[0] ?? "") : undefined;
    const clientId = str("client_id") ?? (fromHeader || undefined);
    const client = clientId ? auth.oauth.client(clientId) : null;
    if (!client) return fail("invalid_client", "Unknown client_id");
    const origin = publicOrigin(c.req.raw);
    const resource = str("resource");
    if (resource !== undefined && canonical(resource) !== canonical(mcpResource(origin))) return fail("invalid_target", "Tokens here are for this Helium Notes' MCP server only");

    if (str("grant_type") === "authorization_code") {
      const code = str("code");
      const verifier = str("code_verifier");
      if (!code || !verifier) return fail("invalid_request", "code and code_verifier are required");
      prune();
      const pending = codes.get(sha256base64url(code));
      codes.delete(sha256base64url(code)); // Used once, whatever happens next.
      if (!pending || pending.clientId !== client.id) return fail("invalid_grant", "The code is unknown, used or expired");
      if (str("redirect_uri") !== pending.redirectUri) return fail("invalid_grant", "redirect_uri differs from the authorization request's");
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || sha256base64url(verifier) !== pending.challenge) return fail("invalid_grant", "The PKCE verifier does not match");
      auth.throttle.recordSuccess(key);
      note(`tokens issued to "${client.name}" (${client.id})`);
      const { grant, refreshToken } = auth.oauth.createGrant({ client, redirectHost: pending.redirectHost, scope: pending.scope, interfaces: ["mcp"] });
      const accessToken = auth.tokens.createForGrant({ grantId: grant.id, name: client.name, scope: grant.scope, interfaces: grant.interfaces, lifetimeMs: ACCESS_LIFETIME_MS });
      return c.json(
        { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_LIFETIME_MS / 1000, refresh_token: refreshToken, scope: grant.scope },
        200,
        { "Cache-Control": "no-store", Pragma: "no-cache" },
      );
    }

    if (str("grant_type") === "refresh_token") {
      const rotated = auth.oauth.rotate(str("refresh_token") ?? "", client.id, c.env?.ip, (grant) => {
        auth.tokens.deleteForGrant(grant.id);
        note(`"${grant.clientName}" disconnected: a refresh token it had already replaced was sent again, from ${c.env?.ip ?? "an unknown address"}, so someone may have copied it; allow the app again if it is yours`);
      });
      if (!rotated) return fail("invalid_grant", "The refresh token is unknown, used, revoked or expired");
      auth.throttle.recordSuccess(key);
      // The grant's earlier access tokens end: only the newest one works.
      auth.tokens.deleteForGrant(rotated.grant.id);
      const accessToken = auth.tokens.createForGrant({
        grantId: rotated.grant.id,
        name: rotated.grant.clientName,
        scope: rotated.grant.scope,
        interfaces: rotated.grant.interfaces,
        lifetimeMs: ACCESS_LIFETIME_MS,
      });
      return c.json(
        { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_LIFETIME_MS / 1000, refresh_token: rotated.refreshToken, scope: rotated.grant.scope },
        200,
        { "Cache-Control": "no-store", Pragma: "no-cache" },
      );
    }
    return fail("unsupported_grant_type", "grant_type is authorization_code or refresh_token");
  });

  /** `GET /api/oauth/grants`: the apps allowed, for the Account page. */
  r.get("/oauth/grants", (c) => c.json({ grants: auth.oauth.grants() }, 200, { "Cache-Control": "no-store" }));

  /** `DELETE /api/oauth/grants/:id`: revokes an app: its refresh token and its access tokens end at once. */
  r.delete("/oauth/grants/:id", (c) => {
    const id = c.req.param("id");
    const grant = auth.oauth.grants().find((g) => g.id === id);
    if (!auth.oauth.deleteGrant(id)) return c.json({ error: "not_found" }, 404);
    auth.tokens.deleteForGrant(id);
    note(`"${grant?.clientName ?? id}" disconnected, ${requester(c)}`);
    return c.json({ revoked: true });
  });

  return r;
}

/**
 * The discovery documents under `/.well-known/`, a place fixed by the standards (the only
 * top-level routes OAuth adds; server.ts). Public settings only, never data; 404 while agent
 * access is off, and for anything else under `/.well-known/`.
 */
export function wellKnownRoutes(dataDir: string, log: (message: string) => void = () => {}) {
  const r = new Hono();
  r.use("*", async (c, next) => {
    log(`OAuth: ${c.req.method} ${c.req.path}${c.req.header("origin") ? `, Origin ${c.req.header("origin")}` : ""}, answering as ${publicOrigin(c.req.raw)}`);
    await next();
  });
  const headers = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

  const resourceMetadata = (c: Context) => {
    const origin = publicOrigin(c.req.raw);
    return c.json(
      {
        resource: mcpResource(origin),
        authorization_servers: [origin],
        scopes_supported: SCOPES,
        bearer_methods_supported: ["header"],
        resource_name: "Helium Notes",
      },
      200,
      headers,
    );
  };

  r.use("*", async (c, next) => ((await mcpEnabled(dataDir)) ? next() : c.json({ error: "Not found" }, 404)));
  // Once on, a page on another site may ask first (a preflight, when it sends MCP-Protocol-Version).
  r.options("*", (c) => c.body(null, 204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "MCP-Protocol-Version", "Access-Control-Max-Age": "86400" }));
  r.get("/.well-known/oauth-protected-resource", resourceMetadata);
  r.get("/.well-known/oauth-protected-resource/api/mcp", resourceMetadata);
  r.get("/.well-known/oauth-authorization-server", (c) => {
    const origin = publicOrigin(c.req.raw);
    return c.json(
      {
        issuer: origin,
        authorization_endpoint: origin + AUTHORIZE_PAGE,
        token_endpoint: origin + TOKEN_PATH,
        registration_endpoint: origin + REGISTER_PATH,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: SCOPES,
        authorization_response_iss_parameter_supported: true,
      },
      200,
      headers,
    );
  });
  r.all("*", (c) => c.json({ error: "Not found" }, 404));
  return r;
}

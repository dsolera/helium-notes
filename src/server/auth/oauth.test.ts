import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../api";
import type { Config } from "../config";
import { NoteIndex } from "../search-index";
import { Auth, passwordFile } from "./auth";
import { wellKnownRoutes } from "./oauth";
import { revokeInterface } from "./token-routes";
import { PasswordStore, TEST_HASH_COST } from "./password";

const PASSWORD = "correct horse";
const ORIGIN = "https://notes.example.com";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const config: Config = { port: 0, host: "127.0.0.1", dataDir: "", dev: true, version: "1.2.3", trustedProxies: [] };

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let app: ReturnType<typeof createApi>;
let clock: number;
let cookie: string;
let logs: string[];

/** A request as it reaches Helium Notes behind an HTTPS reverse proxy. */
async function call(method: string, path: string, options: { json?: unknown; form?: Record<string, string>; headers?: Record<string, string>; session?: boolean; ip?: string } = {}) {
  const headers: Record<string, string> = { "X-Forwarded-Proto": "https", ...options.headers };
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  }
  if (options.session) headers.Cookie = cookie;
  const res = await app.fetch(new Request(`http://notes.example.com${path}`, { method, headers, body }), { ip: options.ip ?? "192.0.2.9" });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // An MCP answer as an event stream.
  }
  return { status: res.status, headers: res.headers, text, json };
}

const verifier = "v".repeat(20) + "erifier-0123456789-abcdefghijklmnop";
const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");

async function register(redirect = CALLBACK) {
  const res = await call("POST", "/api/oauth/register", { json: { client_name: "Claude", redirect_uris: [redirect], token_endpoint_auth_method: "none" } });
  expect(res.status).toBe(201);
  return res.json.client_id as string;
}

function request(clientId: string, extra: Record<string, string> = {}) {
  return {
    client_id: clientId,
    redirect_uri: CALLBACK,
    response_type: "code",
    state: "xyz",
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "read write",
    resource: `${ORIGIN}/api/mcp`,
    ...extra,
  };
}

/** Allows the request on the consent page and answers the code from the redirect. */
async function allow(clientId: string, scope: "read" | "write" = "write", extra: Record<string, string> = {}) {
  const res = await call("POST", "/api/oauth/authorize", { session: true, json: { request: request(clientId, extra), allow: true, scope, password: PASSWORD } });
  expect(res.status).toBe(200);
  const url = new URL(res.json.redirect);
  expect(url.searchParams.get("state")).toBe("xyz");
  expect(url.searchParams.get("iss")).toBe(ORIGIN);
  return url.searchParams.get("code")!;
}

async function exchange(clientId: string, code: string, extra: Record<string, string> = {}) {
  return call("POST", "/api/oauth/token", {
    form: { grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK, resource: `${ORIGIN}/api/mcp`, ...extra },
  });
}

/** A tools/list on the MCP server with this access token: its status, and the tools' names when it worked. */
async function mcpTools(token: string) {
  const res = await call("POST", "/api/mcp", {
    json: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
  });
  const data = res.text.match(/^data: (.*)$/m)?.[1];
  return { status: res.status, headers: res.headers, tools: data ? (JSON.parse(data).result.tools as { name: string }[]).map((t) => t.name) : [] };
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-oauth-"));
  await mkdir(join(dataDir, "notes"), { recursive: true });
  await writeFile(join(dataDir, "notes", "Home.md"), "# Home\n");
  await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
  clock = Date.now();
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  logs = [];
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 0, log: (m) => logs.push(m), now: () => clock });
  app = createApi({ ...config, dataDir }, auth, index);
  const code = logs.findLast((l) => l.includes("setup code"))!.split(": ").at(-1)!;
  const setup = await call("POST", "/api/auth/setup", { json: { code, password: PASSWORD } });
  cookie = setup.headers.get("set-cookie")!.split(";")[0]!;
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("discovery", () => {
  const wellKnown = (path: string) =>
    wellKnownRoutes(dataDir).fetch(new Request(`http://notes.example.com${path}`, { headers: { "X-Forwarded-Proto": "https" } }));

  test("the metadata names this Helium Notes' address, as the client reached it", async () => {
    for (const path of ["/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-protected-resource"]) {
      expect(await (await wellKnown(path)).json()).toEqual({
        resource: `${ORIGIN}/api/mcp`,
        authorization_servers: [ORIGIN],
        scopes_supported: ["read", "write"],
        bearer_methods_supported: ["header"],
        resource_name: "Helium Notes",
      });
    }
    const server = (await (await wellKnown("/.well-known/oauth-authorization-server")).json()) as Record<string, unknown>;
    expect(server).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
    expect((await wellKnown("/.well-known/openid-configuration")).status).toBe(404);
  });

  test("behind Cloudflare without X-Forwarded-Proto, CF-Visitor tells it was https", async () => {
    const res = await wellKnownRoutes(dataDir).fetch(new Request("http://notes.example.com/.well-known/oauth-authorization-server", { headers: { "CF-Visitor": '{"scheme":"https"}' } }));
    expect(((await res.json()) as { issuer: string }).issuer).toBe(ORIGIN);
    const plain = await wellKnownRoutes(dataDir).fetch(new Request("http://notes.example.com/.well-known/oauth-authorization-server"));
    expect(((await plain.json()) as { issuer: string }).issuer).toBe("http://notes.example.com");
  });

  test("behind a proxy that forwards to Helium Notes' own address, X-Forwarded-Host names the public one", async () => {
    const res = await wellKnownRoutes(dataDir).fetch(
      new Request("http://192.168.1.10:3000/.well-known/oauth-protected-resource/api/mcp", {
        headers: { "X-Forwarded-Host": "notes.example.com", "X-Forwarded-Proto": "https" },
      }),
    );
    expect(((await res.json()) as { resource: string }).resource).toBe(`${ORIGIN}/api/mcp`);
    const odd = await wellKnownRoutes(dataDir).fetch(
      new Request("http://192.168.1.10:3000/.well-known/oauth-authorization-server", { headers: { "X-Forwarded-Host": "evil/path?x", "X-Forwarded-Proto": "https" } }),
    );
    expect(((await odd.json()) as { issuer: string }).issuer).toBe("https://192.168.1.10:3000");
  });

  test("nothing while agent access is off", async () => {
    await writeFile(join(dataDir, "config.yaml"), "# off\n");
    expect((await wellKnown("/.well-known/oauth-authorization-server")).status).toBe(404);
    expect((await wellKnown("/.well-known/oauth-protected-resource/api/mcp")).status).toBe(404);
    expect((await call("POST", "/api/oauth/register", { json: { redirect_uris: [CALLBACK] } })).status).toBe(404);
    expect((await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token" } })).status).toBe(404);
    // Not even a preflight says they exist.
    expect((await call("OPTIONS", "/api/oauth/register", { headers: { Origin: "https://claude.ai" } })).status).toBe(404);
    expect((await call("OPTIONS", "/api/oauth/token", { headers: { Origin: "https://claude.ai" } })).status).toBe(404);
    expect((await wellKnownRoutes(dataDir).fetch(new Request("http://notes.example.com/.well-known/oauth-authorization-server", { method: "OPTIONS" }))).status).toBe(404);
    // The consent page's own requests, logged in, say why.
    expect((await call("GET", "/api/oauth/request?client_id=x", { session: true })).json.error).toBe("mcp_off");
  });

  test("the MCP server's 401 points to the metadata", async () => {
    const res = await mcpTools("");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp"`);
  });
});

describe("from a page on another site (claude.ai registers from the browser)", () => {
  test("registration and the token endpoint answer a preflight and any origin", async () => {
    for (const path of ["/api/oauth/register", "/api/oauth/token"]) {
      const pre = await call("OPTIONS", path, { headers: { Origin: "https://claude.ai", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
      expect({ path, status: pre.status }).toEqual({ path, status: 204 });
      expect(pre.headers.get("access-control-allow-origin")).toBe("*");
      expect(pre.headers.get("access-control-allow-headers")).toContain("Content-Type");
    }
    const reg = await call("POST", "/api/oauth/register", { json: { client_name: "Claude", redirect_uris: [CALLBACK] }, headers: { Origin: "https://claude.ai" } });
    expect(reg.status).toBe(201);
    expect(reg.headers.get("access-control-allow-origin")).toBe("*");
    const clientId = reg.json.client_id;
    const tokens = await call("POST", "/api/oauth/token", {
      form: { grant_type: "authorization_code", code: await allow(clientId), code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK },
      headers: { Origin: "https://claude.ai" },
    });
    expect(tokens.status).toBe(200);
    expect(tokens.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("the rest of the API still refuses another site", async () => {
    const res = await call("POST", "/api/oauth/authorize", { session: true, headers: { Origin: "https://claude.ai" }, json: {} });
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("forbidden_origin");
    expect((await call("OPTIONS", "/api/notes", { headers: { Origin: "https://claude.ai" } })).headers.get("access-control-allow-origin")).toBeNull();
  });

  test("the discovery documents answer a preflight", async () => {
    const res = await wellKnownRoutes(dataDir).fetch(new Request("http://notes.example.com/.well-known/oauth-authorization-server", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("registration", () => {
  test("public clients with https or loopback redirect addresses only", async () => {
    expect((await call("POST", "/api/oauth/register", { json: { redirect_uris: ["http://evil.example/cb"] } })).json.error).toBe("invalid_redirect_uri");
    expect((await call("POST", "/api/oauth/register", { json: { redirect_uris: ["https://x.example/cb#f"] } })).json.error).toBe("invalid_redirect_uri");
    // A client asking for a secret is registered as a public one, and told so.
    const secret = await call("POST", "/api/oauth/register", { json: { redirect_uris: [CALLBACK], token_endpoint_auth_method: "client_secret_basic" } });
    expect(secret.status).toBe(201);
    expect(secret.json.token_endpoint_auth_method).toBe("none");
    const ok = await call("POST", "/api/oauth/register", { json: { client_name: "Claude Code", redirect_uris: ["http://localhost:4242/callback"] } });
    expect(ok.json).toMatchObject({ client_name: "Claude Code", token_endpoint_auth_method: "none", redirect_uris: ["http://localhost:4242/callback"] });
  });

  test("what an app sends cannot write log lines of its own, nor long ones", async () => {
    logs.length = 0;
    await call("POST", "/api/oauth/register", { json: { client_name: "x\nLogin: logged in, forged\u2028y", redirect_uris: [CALLBACK], token_endpoint_auth_method: "m".repeat(50_000) } });
    await call("POST", "/api/oauth/token", { json: { client_id: "z\r\nPassword changed, forged", grant_type: "g".repeat(50_000) } });
    expect(logs.length).toBeGreaterThan(2);
    for (const line of logs) {
      expect(line).not.toMatch(/[\u0000-\u001f\u2028\u2029]/);
      expect(line.length).toBeLessThan(1000);
    }
    // Still says what was refused, and why.
    expect(logs.at(-1)).toContain("client z Password changed, forged): invalid_client");
  });

  test("is rate-limited by address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await call("POST", "/api/oauth/register", { json: { redirect_uris: [CALLBACK] }, ip: "198.51.100.1" })).status);
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
    expect((await call("POST", "/api/oauth/register", { json: { redirect_uris: [CALLBACK] }, ip: "198.51.100.2" })).status).toBe(201);
  });
});

describe("the consent page", () => {
  test("needs a session, and checks the client, its address, PKCE and the resource", async () => {
    const clientId = await register();
    const q = (extra: Record<string, string> = {}) => `/api/oauth/request?${new URLSearchParams(request(clientId, extra))}`;
    expect((await call("GET", q())).status).toBe(401);
    expect((await call("GET", q(), { session: true })).json).toEqual({ client: "Claude", redirectHost: "claude.ai", scope: "write" });
    expect((await call("GET", q({ scope: "read" }), { session: true })).json.scope).toBe("read");
    expect((await call("GET", q({ client_id: "nobody" }), { session: true })).json.error).toBe("invalid_client");
    expect((await call("GET", q({ redirect_uri: "https://evil.example/cb" }), { session: true })).json.error).toBe("invalid_redirect");
    expect((await call("GET", q({ code_challenge_method: "plain" }), { session: true })).json.error).toBe("invalid_request");
    expect((await call("GET", q({ resource: "https://other.example/api/mcp" }), { session: true })).json.error).toBe("invalid_target");
    // Claude's canonical form (no trailing slash, any case) is the same resource.
    expect((await call("GET", q({ resource: "HTTPS://Notes.Example.com/api/mcp" }), { session: true })).status).toBe(200);
  });

  test("Deny sends the user back with access_denied; Allow needs the password", async () => {
    const clientId = await register();
    const denied = await call("POST", "/api/oauth/authorize", { session: true, json: { request: request(clientId), allow: false } });
    expect(denied.json.redirect).toBe(`${CALLBACK}?error=access_denied&state=xyz&iss=${encodeURIComponent(ORIGIN)}`);
    const wrong = await call("POST", "/api/oauth/authorize", { session: true, json: { request: request(clientId), allow: true, scope: "read", password: "nope" } });
    expect(wrong.status).toBe(403);
    expect(wrong.json.error).toBe("wrong_password");
    expect((await call("POST", "/api/oauth/authorize", { json: { request: request(clientId), allow: true, scope: "read", password: PASSWORD } })).status).toBe(401);
  });

  test("a loopback redirect may come back on another port", async () => {
    const clientId = await register("http://127.0.0.1:33418/callback");
    const q = `/api/oauth/request?${new URLSearchParams(request(clientId, { redirect_uri: "http://127.0.0.1:51234/callback" }))}`;
    expect((await call("GET", q, { session: true })).status).toBe(200);
    const other = `/api/oauth/request?${new URLSearchParams(request(clientId, { redirect_uri: "http://127.0.0.1:51234/elsewhere" }))}`;
    expect((await call("GET", other, { session: true })).json.error).toBe("invalid_redirect");
  });
});

describe("tokens", () => {
  test("a code becomes an access token for the MCP server and a refresh token, once", async () => {
    const clientId = await register();
    const code = await allow(clientId, "write");
    const tokens = await exchange(clientId, code);
    expect(tokens.status).toBe(200);
    expect(tokens.headers.get("cache-control")).toBe("no-store");
    expect(tokens.json).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "write" });
    expect(tokens.json.access_token).toStartWith("hno_");
    expect(tokens.json.refresh_token).toStartWith("hnr_");
    expect((await mcpTools(tokens.json.access_token)).tools).toContain("edit_note");
    expect((await exchange(clientId, code)).json.error).toBe("invalid_grant");
    // Never on the app's API.
    expect((await call("GET", "/api/notes", { headers: { Authorization: `Bearer ${tokens.json.access_token}` } })).status).toBe(401);
  });

  test("the client's id may come in a Basic header; each step is in the log, without secrets", async () => {
    const clientId = await register();
    const code = await allow(clientId);
    const res = await call("POST", "/api/oauth/token", {
      form: { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: CALLBACK },
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:`).toString("base64")}` },
    });
    expect(res.status).toBe(200);
    const oauth = logs.filter((l) => l.startsWith("OAuth: "));
    expect(oauth.some((l) => l.includes('registered "Claude"'))).toBe(true);
    expect(oauth.some((l) => l.includes('"Claude" allowed (write)'))).toBe(true);
    expect(oauth.some((l) => l.includes('tokens issued to "Claude"'))).toBe(true);
    expect(oauth.join("\n")).not.toContain(code);
    expect(oauth.join("\n")).not.toContain(res.json.access_token);
    await exchange(clientId, code);
    expect(logs.at(-1)).toContain("token refused (authorization_code");
  });

  test("a wrong verifier, client or redirect address gets no token, and the code is spent", async () => {
    const clientId = await register();
    const other = await register();
    const code = await allow(clientId);
    expect((await exchange(clientId, code, { code_verifier: "w".repeat(43) })).json.error).toBe("invalid_grant");
    expect((await exchange(clientId, code)).json.error).toBe("invalid_grant");
    const second = await allow(clientId);
    expect((await exchange(other, second)).json.error).toBe("invalid_grant");
    const third = await allow(clientId);
    expect((await exchange(clientId, third, { redirect_uri: "https://claude.ai/other" })).json.error).toBe("invalid_grant");
    expect((await exchange("nobody", await allow(clientId))).status).toBe(401);
  });

  test("read only: the write tools are not there", async () => {
    const clientId = await register();
    const tokens = await exchange(clientId, await allow(clientId, "read"));
    const { tools } = await mcpTools(tokens.json.access_token);
    expect(tools).toContain("search");
    expect(tools).not.toContain("edit_note");
  });

  test("refreshing replaces both tokens; the old ones stop working", async () => {
    const clientId = await register();
    const first = (await exchange(clientId, await allow(clientId))).json;
    const refresh = (token: string) => call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: token, client_id: clientId } });
    const second = await refresh(first.refresh_token);
    expect(second.status).toBe(200);
    expect(second.json.refresh_token).not.toBe(first.refresh_token);
    expect((await mcpTools(second.json.access_token)).status).toBe(200);
    expect((await mcpTools(first.access_token)).status).toBe(401);
    expect((await refresh(first.refresh_token)).json.error).toBe("invalid_grant");
  });

  test("a replaced refresh token sent again is refused, and after a minute ends the app's access", async () => {
    const clientId = await register();
    const first = (await exchange(clientId, await allow(clientId))).json;
    const refresh = (token: string, client = clientId) => call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: token, client_id: client } });
    const second = (await refresh(first.refresh_token)).json;
    // At once: the app asking twice. Only refused.
    expect((await refresh(first.refresh_token)).json.error).toBe("invalid_grant");
    expect((await mcpTools(second.access_token)).status).toBe(200);
    const third = (await refresh(second.refresh_token)).json;
    clock += 2 * 60_000;
    // Another app cannot end it.
    await refresh(first.refresh_token, await register());
    expect(auth.oauth.grants()).toHaveLength(1);
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect(auth.oauth.grants()).toEqual([]);
    expect((await mcpTools(third.access_token)).status).toBe(401);
    expect((await refresh(third.refresh_token)).status).toBe(400);
    expect(logs.some((l) => l.includes('"Claude" disconnected: a refresh token'))).toBe(true);
  });

  test("a code not exchanged yet ends with the access revoked by a new password, or with MCP turned off", async () => {
    const clientId = await register();
    const kept = await allow(clientId);
    const change = (current: string, password: string, revokeAccess: boolean) => call("POST", "/api/auth/password", { session: true, json: { current, password, revokeAccess } });
    expect((await change(PASSWORD, "another password", false)).status).toBe(200);
    expect((await exchange(clientId, kept)).status).toBe(200);
    expect((await change("another password", PASSWORD, false)).status).toBe(200);
    const revoked = await allow(clientId);
    expect((await change(PASSWORD, "another password", true)).status).toBe(200);
    expect((await exchange(clientId, revoked)).json.error).toBe("invalid_grant");
    expect((await change("another password", PASSWORD, false)).status).toBe(200);
    const off = await allow(clientId);
    revokeInterface(auth, "mcp");
    expect((await exchange(clientId, off)).json.error).toBe("invalid_grant");
  });

  test("an access token ends after an hour; refreshing goes on", async () => {
    const clientId = await register();
    const first = (await exchange(clientId, await allow(clientId))).json;
    clock += 60 * 60 * 1000;
    const expired = await mcpTools(first.access_token);
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain('error="invalid_token"');
    const next = await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: clientId } });
    expect((await mcpTools(next.json.access_token)).status).toBe(200);
  });

  test("the Account page lists the app, and revoking it ends its tokens", async () => {
    const clientId = await register();
    const tokens = (await exchange(clientId, await allow(clientId, "read"))).json;
    await mcpTools(tokens.access_token);
    const { grants } = (await call("GET", "/api/oauth/grants", { session: true })).json;
    expect(grants).toEqual([expect.objectContaining({ clientName: "Claude", redirectHost: "claude.ai", scope: "read", interfaces: ["mcp"], lastIp: "192.0.2.9" })]);
    // OAuth's access tokens are not among the tokens made by hand.
    expect((await call("GET", "/api/tokens", { session: true })).json.tokens).toEqual([]);
    expect((await call("DELETE", `/api/oauth/grants/${grants[0].id}`, { session: true })).status).toBe(200);
    expect((await mcpTools(tokens.access_token)).status).toBe(401);
    expect((await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId } })).json.error).toBe(
      "invalid_grant",
    );
  });

  test("turning the MCP server off in Settings disconnects every app", async () => {
    const clientId = await register();
    const tokens = (await exchange(clientId, await allow(clientId))).json;
    const { etag } = (await call("GET", "/api/config", { session: true })).json;
    expect((await call("PATCH", "/api/config", { session: true, json: { etag, reset: ["mcp.enabled"] } })).status).toBe(200);
    expect(auth.oauth.grants()).toEqual([]);
    const { etag: next } = (await call("GET", "/api/config", { session: true })).json;
    await call("PATCH", "/api/config", { session: true, json: { etag: next, set: { "mcp.enabled": true } } });
    expect((await mcpTools(tokens.access_token)).status).toBe(401);
    expect((await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId } })).json.error).toBe(
      "invalid_grant",
    );
  });

  test("reset-password revokes every app", async () => {
    const clientId = await register();
    const tokens = (await exchange(clientId, await allow(clientId))).json;
    await new PasswordStore(passwordFile(dataDir)).remove();
    expect((await call("GET", "/api/auth/status")).json.state).toBe("setup");
    expect(auth.oauth.grants()).toEqual([]);
    expect((await mcpTools(tokens.access_token)).status).toBe(401);
  });

  test("reset-password ends access and refresh tokens at their next use, before the app is opened", async () => {
    const clientId = await register();
    const first = (await exchange(clientId, await allow(clientId))).json;
    const second = (await exchange(clientId, await allow(clientId))).json;
    expect((await mcpTools(first.access_token)).status).toBe(200);
    await new PasswordStore(passwordFile(dataDir)).remove();
    const refreshed = await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: second.refresh_token, client_id: clientId } });
    expect(refreshed.status).toBe(401);
    expect((await mcpTools(first.access_token)).status).toBe(401);
  });

  test("a token made by hand ends at once with reset-password, too", async () => {
    const { token } = auth.tokens.create({ name: "script", scope: "read", interfaces: ["mcp"], expiresInDays: null });
    expect((await mcpTools(token)).status).toBe(200);
    await new PasswordStore(passwordFile(dataDir)).remove();
    expect((await mcpTools(token)).status).toBe(401);
  });

  test("changing the password revokes every app and its tokens, unless asked not to", async () => {
    const clientId = await register();
    const kept = (await exchange(clientId, await allow(clientId))).json;
    const unchanged = await call("POST", "/api/auth/password", { session: true, json: { current: PASSWORD, password: "battery staple", revokeAccess: false } });
    expect(unchanged.json.revoked).toBe(0);
    expect((await mcpTools(kept.access_token)).status).not.toBe(401);
    const changed = await call("POST", "/api/auth/password", { session: true, json: { current: "battery staple", password: PASSWORD } });
    expect(changed.json.revoked).toBe(1);
    expect(auth.oauth.grants()).toEqual([]);
    expect((await mcpTools(kept.access_token)).status).toBe(401);
    expect((await call("POST", "/api/oauth/token", { form: { grant_type: "refresh_token", refresh_token: kept.refresh_token, client_id: clientId } })).json.error).toBe(
      "invalid_grant",
    );
  });
});

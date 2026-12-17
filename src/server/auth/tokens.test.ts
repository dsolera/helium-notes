import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../api";
import type { Config } from "../config";
import { NoteIndex } from "../search-index";
import { Auth, passwordFile } from "./auth";
import { PasswordStore, TEST_HASH_COST } from "./password";
import type { AuthEnv } from "./routes";
import { requireToken } from "./token-routes";
import type { TokenInfo } from "./tokens";

const PASSWORD = "correct horse";
const config: Config = { port: 3000, host: "127.0.0.1", dataDir: "", dev: true, version: "test", trustedProxies: [] };

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let logs: string[];
let clock: number;
let app: ReturnType<typeof createApi>;
let cookie: string;

/** A stand-in for `/api/mcp` and `/api/v1`, which later steps mount behind requireToken. */
let guarded: Hono<AuthEnv & { Variables: { token: TokenInfo } }>;

async function call(
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string | null; ip?: string; headers?: Record<string, string>; target?: { fetch: (request: Request, env: { ip: string }) => Response | Promise<Response> } } = {},
) {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  const res = await (options.target ?? app).fetch(
    new Request(`http://markling.test${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    { ip: options.ip ?? "192.0.2.1" },
  );
  const setCookie = res.headers.get("set-cookie")?.match(/^(markling_session=[^;]*)/);
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, any>,
    headers: res.headers,
    cookie: setCookie ? setCookie[1]! : null,
  };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const ping = (iface: "mcp" | "rest", headers: Record<string, string> = {}, options: { cookie?: string; ip?: string } = {}) =>
  call("GET", `/${iface}/ping`, { headers, target: guarded, ...options });

async function configState() {
  return (await call("GET", "/api/config", { cookie })).body;
}

/** Turns agent access (and the REST API) on through the Settings page's route. */
async function enable(...keys: ("mcp.enabled" | "rest.enabled")[]) {
  const { etag } = await configState();
  const set = Object.fromEntries(keys.map((k) => [k, true]));
  const res = await call("PATCH", "/api/config", { cookie, body: { etag, set } });
  expect(res.status).toBe(200);
}

async function makeToken(body: Record<string, unknown> = {}) {
  return call("POST", "/api/tokens", {
    cookie,
    body: { name: "Claude Code", scope: "read", interfaces: ["mcp"], expiresInDays: null, password: PASSWORD, ...body },
  });
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-tokens-"));
  logs = [];
  clock = Date.now();
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 0, log: (m) => logs.push(m), now: () => clock });
  app = createApi({ ...config, dataDir }, auth, index);
  const code = logs.findLast((l) => l.includes("setup code"))!.split(": ").at(-1)!;
  cookie = (await call("POST", "/api/auth/setup", { body: { code, password: PASSWORD } })).cookie!;
  guarded = new Hono<AuthEnv & { Variables: { token: TokenInfo } }>();
  for (const iface of ["mcp", "rest"] as const) {
    guarded.use(`/${iface}/*`, requireToken(dataDir, auth, iface));
    guarded.get(`/${iface}/ping`, (c) => c.json({ name: c.var.token.name, scope: c.var.token.scope }));
  }
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("turning agent access on from the Settings page", () => {
  test("needs no password: access still needs a token, which does", async () => {
    await enable("mcp.enabled", "rest.enabled");
    expect((await configState()).options["mcp.enabled"]).toEqual({ set: true, value: true, invalid: null });
    expect(await readFile(join(dataDir, "config.yaml"), "utf8")).toContain("mcp:\n  enabled: true\n");
    const { etag } = await configState();
    const res = await call("PATCH", "/api/config", { cookie, body: { etag, reset: ["mcp.enabled"] } });
    expect(res.body.options["mcp.enabled"].value).toBe(false);
    expect(res.body.options["rest.enabled"].value).toBe(true);
  });
});

describe("turning agent access off from the Settings page", () => {
  test("revokes the tokens made only for it; those made for both keep the other", async () => {
    await enable("mcp.enabled", "rest.enabled");
    const mcpOnly = (await makeToken({ interfaces: ["mcp"] })).body.token;
    const both = (await makeToken({ interfaces: ["mcp", "rest"] })).body.token;
    const restOnly = (await makeToken({ interfaces: ["rest"] })).body.token;
    const { etag } = await configState();
    expect((await call("PATCH", "/api/config", { cookie, body: { etag, reset: ["mcp.enabled"] } })).status).toBe(200);
    expect(logs.some((l) => l.includes("MCP server turned off: 1 token(s) and 0 connected app(s) revoked, 1 token(s) kept"))).toBe(true);

    await enable("mcp.enabled");
    expect((await ping("mcp", bearer(mcpOnly))).status).toBe(401);
    expect((await ping("mcp", bearer(both))).status).toBe(401);
    expect((await ping("rest", bearer(both))).status).toBe(200);
    expect((await ping("rest", bearer(restOnly))).status).toBe(200);
    expect((await call("GET", "/api/tokens", { cookie })).body.tokens.map((t: { interfaces: string[] }) => t.interfaces)).toEqual([["rest"], ["rest"]]);
  });

  test("turned off by hand in config.yaml, they are only suspended", async () => {
    await enable("rest.enabled");
    const token = (await makeToken({ interfaces: ["rest"] })).body.token;
    await writeFile(join(dataDir, "config.yaml"), "rest:\n  enabled: false\n");
    expect((await ping("rest", bearer(token))).status).toBe(404);
    await writeFile(join(dataDir, "config.yaml"), "rest:\n  enabled: true\n");
    expect((await ping("rest", bearer(token))).status).toBe(200);
  });
});

describe("tokens on the Account page", () => {
  test("none is made while its interface is off", async () => {
    const res = await makeToken();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "interface_off", interface: "mcp" });
    await enable("mcp.enabled");
    expect((await makeToken({ interfaces: ["mcp", "rest"] })).body.interface).toBe("rest");
  });

  test("made by hand: the secret once, then listed without it, and revoked", async () => {
    await enable("mcp.enabled");
    const made = await makeToken({ scope: "write", expiresInDays: 30 });
    expect(made.status).toBe(201);
    expect(made.body.token).toMatch(/^mk_[A-Za-z0-9_-]{43}$/);
    expect(made.body.info).toMatchObject({ name: "Claude Code", scope: "write", interfaces: ["mcp"], issued: "manual", lastUsedAt: null });
    expect(made.body.info.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const listed = await call("GET", "/api/tokens", { cookie });
    expect(listed.body.enabled).toEqual({ mcp: true, rest: false });
    expect(listed.body.tokens).toEqual([made.body.info]);
    expect(JSON.stringify(listed.body)).not.toContain(made.body.token);

    expect((await call("DELETE", `/api/tokens/${made.body.info.id}`, { cookie })).status).toBe(200);
    expect((await call("GET", "/api/tokens", { cookie })).body.tokens).toEqual([]);
    expect((await call("DELETE", `/api/tokens/${made.body.info.id}`, { cookie })).status).toBe(404);
  });

  test("asks for the password again, and refuses a wrong one", async () => {
    await enable("mcp.enabled");
    const missing = await makeToken({ password: undefined });
    expect(missing.status).toBe(403);
    expect(missing.body.error).toBe("password_required");
    const wrong = await makeToken({ password: "battery staple" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error).toBe("wrong_password");
    expect(auth.tokens.list()).toEqual([]);
    expect((await makeToken()).status).toBe(201);
  });

  test("refuses a bad name, scope, interface or expiry", async () => {
    await enable("mcp.enabled");
    expect((await makeToken({ name: "  " })).body.error).toBe("invalid_name");
    expect((await makeToken({ scope: "admin" })).body.error).toBe("invalid_request");
    expect((await makeToken({ interfaces: [] })).body.error).toBe("invalid_request");
    expect((await makeToken({ interfaces: ["app"] })).body.error).toBe("invalid_request");
    expect((await makeToken({ expiresInDays: 0 })).body.error).toBe("invalid_request");
    expect((await makeToken({ expiresInDays: 1.5 })).body.error).toBe("invalid_request");
  });

  test("only the hash is kept in the database", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    const rows = auth.sessions.db.query("SELECT * FROM tokens").all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(token.slice(3));
  });

  test("managing tokens needs a session: a token cannot", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken({ scope: "write" })).body;
    expect((await call("GET", "/api/tokens", { headers: bearer(token) })).status).toBe(401);
    expect((await call("POST", "/api/tokens", { headers: bearer(token), body: { name: "x", scope: "write", interfaces: ["mcp"], expiresInDays: null } })).status).toBe(401);
  });
});

describe("the log", () => {
  test("names tokens made, revoked and refused, and agent access turned on, never a secret", async () => {
    await enable("mcp.enabled");
    const made = await makeToken({ scope: "write", expiresInDays: 30 });
    expect((await makeToken({ password: "battery staple" })).status).toBe(403);
    expect((await ping("mcp", bearer("mk_nonsense"), { ip: "198.51.100.9" })).status).toBe(401);
    expect((await call("DELETE", `/api/tokens/${made.body.info.id}`, { cookie })).status).toBe(200);
    expect((await ping("mcp", bearer(made.body.token), { ip: "198.51.100.9" })).status).toBe(401);
    const text = logs.join("\n");
    expect(text).toContain("MCP server turned on on the Settings page");
    expect(text).toContain('Token: "Claude Code" made (write, MCP, expires in 30 days)');
    expect(text).toContain("Login failed: wrong password when making an access token");
    expect(text).toContain("Token refused on MCP: unknown or revoked token, from 198.51.100.9");
    expect(text).toContain('Token: "Claude Code" revoked');
    expect(text).not.toContain(made.body.token);
    expect(text).not.toContain(PASSWORD);
  });

  test("names an expired token and one made for another interface", async () => {
    await enable("mcp.enabled", "rest.enabled");
    const expiring = (await makeToken({ name: "Old", expiresInDays: 1 })).body.token;
    const rest = (await makeToken({ name: "Script", interfaces: ["rest"] })).body.token;
    expect((await ping("mcp", bearer(rest))).status).toBe(401);
    clock += 2 * 86_400_000;
    expect((await ping("mcp", bearer(expiring))).status).toBe(401);
    const text = logs.join("\n");
    expect(text).toContain('Token refused on MCP: token "Script" not made for MCP');
    expect(text).toContain('Token refused on MCP: token "Old" expired');
  });
});

describe("requireToken", () => {
  test("answers 404 while the interface is off, whatever is sent", async () => {
    expect((await ping("mcp")).status).toBe(404);
    expect((await ping("mcp", bearer("mk_whatever"))).status).toBe(404);
  });

  test("lets a valid token through and records its use", async () => {
    await enable("mcp.enabled");
    const { token, info } = (await makeToken()).body;
    const res = await ping("mcp", bearer(token), { ip: "198.51.100.7" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: "Claude Code", scope: "read" });
    const [listed] = (await call("GET", "/api/tokens", { cookie })).body.tokens;
    expect(listed.id).toBe(info.id);
    expect(listed.lastIp).toBe("198.51.100.7");
    expect(listed.lastUsedAt).toBe(clock);
  });

  test("refuses no token, a cookie, a wrong one, and a token for the other interface", async () => {
    await enable("mcp.enabled", "rest.enabled");
    const none = await ping("mcp");
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toStartWith("Bearer resource_metadata=");
    expect((await ping("mcp", {}, { cookie })).status).toBe(401);
    const wrong = await ping("mcp", bearer("mk_not-a-real-token"));
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toStartWith('Bearer error="invalid_token", resource_metadata=');
    const { token } = (await makeToken({ interfaces: ["rest"] })).body;
    expect((await ping("rest", bearer(token))).status).toBe(200);
    expect((await ping("mcp", bearer(token))).status).toBe(401);
  });

  test("refuses a token once revoked, or past its expiry", async () => {
    await enable("mcp.enabled");
    const revoked = (await makeToken()).body;
    await call("DELETE", `/api/tokens/${revoked.info.id}`, { cookie });
    expect((await ping("mcp", bearer(revoked.token))).status).toBe(401);

    const expiring = (await makeToken({ expiresInDays: 1 })).body;
    expect((await ping("mcp", bearer(expiring.token))).status).toBe(200);
    clock += 86_400_000;
    expect((await ping("mcp", bearer(expiring.token))).status).toBe(401);
  });

  test("a token turned off with its interface works again when it is turned back on", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: false\n");
    expect((await ping("mcp", bearer(token))).status).toBe(404);
    await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\n");
    expect((await ping("mcp", bearer(token))).status).toBe(200);
  });

  test("rate-limits wrong tokens by client address", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await ping("mcp", bearer(`mk_wrong${i}`))).status);
    expect(statuses).toContain(429);
    expect((await ping("mcp", bearer(token))).status).toBe(429);
    expect((await ping("mcp", bearer(token), { ip: "192.0.2.99" })).status).toBe(200);
  });

  test("a token never works on the app's own API", async () => {
    await enable("mcp.enabled", "rest.enabled");
    const { token } = (await makeToken({ scope: "write", interfaces: ["mcp", "rest"] })).body;
    expect((await call("GET", "/api/notes", { headers: bearer(token) })).status).toBe(401);
    expect((await call("GET", "/api/search?q=x", { headers: bearer(token) })).status).toBe(401);
  });
});

describe("revoking all tokens", () => {
  test("reset-password revokes every token", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    await new PasswordStore(passwordFile(dataDir)).remove();
    expect((await call("GET", "/api/auth/status")).body.state).toBe("setup");
    expect(auth.tokens.list()).toEqual([]);
    expect((await ping("mcp", bearer(token))).status).toBe(401);
  });

  test("changing the password revokes every token, unless asked not to", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    const changed = await call("POST", "/api/auth/password", { cookie, body: { current: PASSWORD, password: "battery staple" } });
    expect(changed.status).toBe(200);
    expect(changed.body.revoked).toBe(1);
    expect(auth.tokens.list()).toEqual([]);
    expect((await ping("mcp", bearer(token))).status).toBe(401);
  });

  test("changing the password with revokeAccess false, or logging out other devices, leaves them", async () => {
    await enable("mcp.enabled");
    const { token } = (await makeToken()).body;
    const changed = await call("POST", "/api/auth/password", { cookie, body: { current: PASSWORD, password: "battery staple", revokeAccess: false } });
    expect(changed.status).toBe(200);
    expect(changed.body.revoked).toBe(0);
    expect((await call("POST", "/api/sessions/end-others", { cookie })).status).toBe(200);
    expect((await ping("mcp", bearer(token))).status).toBe(200);
  });
});

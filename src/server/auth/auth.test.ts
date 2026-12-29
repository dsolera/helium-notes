import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi, MAX_PUBLIC_BODY_BYTES } from "../api";
import { NoteIndex } from "../search-index";
import type { Config } from "../config";
import { Auth, logLine } from "./auth";
import { TEST_HASH_COST } from "./password";
import { PasswordStore } from "./password";
import { passwordFile } from "./auth";
import { describeDevice } from "./device";
import { Database } from "bun:sqlite";
import { SESSION_IDLE_TIMEOUT_MS, SessionStore } from "./sessions";
import { LoginThrottle } from "./throttle";

const PHONE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const LAPTOP_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let logs: string[];
let clock: number;
let app: ReturnType<typeof createApi>;

const config: Config = { port: 3000, host: "127.0.0.1", dataDir: "", dev: true, version: "test", trustedProxies: [] };

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-auth-"));
  logs = [];
  clock = Date.UTC(2026, 10, 25);
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 0, log: (m) => logs.push(m), now: () => clock });
  app = createApi({ ...config, dataDir }, auth, index);
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

interface Res {
  status: number;
  body: Record<string, unknown>;
  cookie: string | null;
  headers: Headers;
}

async function call(
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string | null; ua?: string; ip?: string; headers?: Record<string, string> } = {},
): Promise<Res> {
  const headers: Record<string, string> = { "User-Agent": options.ua ?? PHONE_UA, ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.cookie) headers.Cookie = options.cookie;
  const res = await app.fetch(
    new Request(`http://helium.test${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    { ip: options.ip ?? "192.0.2.1" },
  );
  const setCookie = res.headers.get("set-cookie");
  const match = setCookie?.match(/^(helium_session=[^;]*)/);
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
    cookie: match && !match[1]!.endsWith("=") ? match[1]! : null,
    headers: res.headers,
  };
}

function setupCode(): string {
  const line = logs.findLast((l) => l.includes("enter this setup code"));
  return line!.split(": ").at(-1)!;
}

async function setUp(password = "correct horse"): Promise<string> {
  const res = await call("POST", "/api/auth/setup", { body: { code: setupCode(), password } });
  expect(res.status).toBe(200);
  return res.cookie!;
}

async function login(password: string, ua = LAPTOP_UA, ip = "192.0.2.2"): Promise<Res> {
  return call("POST", "/api/auth/login", { body: { password }, ua, ip });
}

describe("first run", () => {
  test("prints a setup code and reports the setup state", async () => {
    expect(setupCode()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await call("GET", "/api/auth/status")).body.state).toBe("setup");
  });

  test("refuses setup with a wrong code and accepts the right one, in any case", async () => {
    const wrong = await call("POST", "/api/auth/setup", { body: { code: "AAAA-AAAA-AAAA", password: "long enough" } });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe("wrong_setup_code");

    const res = await call("POST", "/api/auth/setup", {
      body: { code: setupCode().toLowerCase(), password: "long enough" },
    });
    expect(res.status).toBe(200);
    expect(res.cookie).not.toBeNull();
    expect((await call("GET", "/api/auth/status", { cookie: res.cookie })).body.state).toBe("authenticated");
  });

  test("refuses a short password", async () => {
    const res = await call("POST", "/api/auth/setup", { body: { code: setupCode(), password: "short" } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("weak_password");
  });

  test("cannot be repeated once a password is set", async () => {
    const code = setupCode();
    await setUp();
    const again = await call("POST", "/api/auth/setup", { body: { code, password: "another one" } });
    expect(again.status).toBe(409);
  });

  test("stores only a hash of the password", async () => {
    await setUp("correct horse");
    const stored = await Bun.file(passwordFile(dataDir)).text();
    expect(stored).toStartWith("$argon2id$");
    expect(stored).not.toContain("correct horse");
  });
});

describe("login and sessions", () => {
  test("protects the API and lets a logged-in device through", async () => {
    await setUp();
    expect((await call("GET", "/api/sessions")).status).toBe(401);
    expect((await call("GET", "/api/health")).status).toBe(200);

    const wrong = await login("wrong password");
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe("wrong_password");

    const res = await login("correct horse");
    expect(res.status).toBe(200);
    expect((await call("GET", "/api/sessions", { cookie: res.cookie })).status).toBe(200);
  });

  test("sets a hardened cookie, Secure behind an HTTPS proxy", async () => {
    await setUp();
    const res = await call("POST", "/api/auth/login", {
      body: { password: "correct horse" },
      headers: { "X-Forwarded-Proto": "https" },
    });
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");

    const plain = await login("correct horse");
    expect(plain.headers.get("set-cookie")).not.toContain("Secure");
  });

  test("each session's last address: from its login, then from its latest request", async () => {
    const phone = await setUp();
    const laptop = (await call("POST", "/api/auth/login", { body: { password: "correct horse" }, ip: "198.51.100.7" })).cookie!;
    const lastIps = async () =>
      Object.fromEntries(
        ((await call("GET", "/api/sessions", { cookie: phone })).body.sessions as { current: boolean; lastIp: string | null }[]).map((s) => [
          s.current ? "phone" : "laptop",
          s.lastIp,
        ]),
      );
    expect(await lastIps()).toEqual({ phone: "192.0.2.1", laptop: "198.51.100.7" });
    // A new address is recorded at once, without waiting for the once-a-minute renewal.
    await call("GET", "/api/sessions", { cookie: laptop, ip: "203.0.113.9" });
    expect(await lastIps()).toEqual({ phone: "192.0.2.1", laptop: "203.0.113.9" });
  });

  test("keeps one session per device and lists them with the current one marked", async () => {
    const phone = await setUp();
    const laptop = (await login("correct horse")).cookie!;
    const pwa = (await call("POST", "/api/auth/login", { body: { password: "correct horse", installed: true } })).cookie!;

    const res = await call("GET", "/api/sessions", { cookie: laptop });
    const sessions = res.body.sessions as { device: string; current: boolean }[];
    expect(sessions).toHaveLength(3);
    expect(sessions.filter((s) => s.current).map((s) => s.device)).toEqual(["Firefox on Linux"]);
    expect(sessions.map((s) => s.device).sort()).toEqual([
      "Chrome on Android",
      "Chrome on Android (installed app)",
      "Firefox on Linux",
    ]);

    // Logging out on one device leaves the others logged in.
    await call("POST", "/api/auth/logout", { cookie: laptop });
    expect((await call("GET", "/api/sessions", { cookie: laptop })).status).toBe(401);
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
    expect((await call("GET", "/api/sessions", { cookie: pwa })).status).toBe(200);
  });

  test("ending a session refuses its next request and tells the browser to wipe", async () => {
    const phone = await setUp();
    const laptop = (await login("correct horse")).cookie!;

    const list = await call("GET", "/api/sessions", { cookie: laptop });
    const phoneId = (list.body.sessions as { id: string; current: boolean }[]).find((s) => !s.current)!.id;
    expect((await call("DELETE", `/api/sessions/${phoneId}`, { cookie: laptop })).status).toBe(200);

    const refused = await call("GET", "/api/sessions", { cookie: phone });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toBe("unauthenticated");
    expect(refused.headers.get("clear-site-data")).toContain('"storage"');

    // An offline device that comes back first asks for its status: it is wiped as well.
    const status = await call("GET", "/api/auth/status", { cookie: phone });
    expect(status.body.state).toBe("login");
    expect(status.headers.get("clear-site-data")).toContain('"cache"');
  });

  test("logging out deletes the session's cookie only, not every cookie of the domain", async () => {
    const phone = await setUp();
    const out = await call("POST", "/api/auth/logout", { cookie: phone });
    expect(out.headers.get("set-cookie")).toMatch(/^helium_session=;.*Max-Age=0/);
    // "cookies" would take a front sign-in's cookie too (Cloudflare Access).
    expect(out.headers.get("clear-site-data")).toBe('"cache", "storage"');
  });

  test("ends every other session", async () => {
    const phone = await setUp();
    const laptop = (await login("correct horse")).cookie!;
    const tablet = (await login("correct horse")).cookie!;

    const res = await call("POST", "/api/sessions/end-others", { cookie: phone });
    expect(res.body.ended).toBe(2);
    expect((await call("GET", "/api/sessions", { cookie: laptop })).status).toBe(401);
    expect((await call("GET", "/api/sessions", { cookie: tablet })).status).toBe(401);
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
  });

  test("survives a restart", async () => {
    const phone = await setUp();
    auth.close();
    auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 0, log: (m) => logs.push(m), now: () => clock });
    app = createApi({ ...config, dataDir }, auth, index);
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
  });

  test("ends a session after a long idle time, but not while it is used", async () => {
    const phone = await setUp();
    const laptop = (await login("correct horse")).cookie!;
    clock += SESSION_IDLE_TIMEOUT_MS / 2;
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
    clock += SESSION_IDLE_TIMEOUT_MS / 2 + 1000;
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
    expect((await call("GET", "/api/sessions", { cookie: laptop })).status).toBe(401);
  });

  test("idle timeout is 30 days", () => {
    expect(SESSION_IDLE_TIMEOUT_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  test("a session used regularly never expires, and its cookie expiry is renewed", async () => {
    const phone = await setUp();
    const first = await call("GET", "/api/auth/status", { cookie: phone });
    expect(first.headers.get("set-cookie")).toBeNull(); // Just created: nothing to renew yet.

    // Used every 29 days for three years.
    for (let i = 0; i < 38; i++) {
      clock += 29 * 24 * 60 * 60 * 1000;
      const res = await call("GET", "/api/sessions", { cookie: phone });
      expect(res.status).toBe(200);
      const cookie = res.headers.get("set-cookie")!;
      expect(cookie).toContain(`${phone};`);
      expect(cookie).toContain(`Max-Age=${SESSION_IDLE_TIMEOUT_MS / 1000}`);
    }

    // Not renewed again within the touch interval.
    expect((await call("GET", "/api/sessions", { cookie: phone })).headers.get("set-cookie")).toBeNull();
  });
});

describe("password change and reset", () => {
  test("changing the password ends every other session", async () => {
    const phone = await setUp();
    const laptop = (await login("correct horse")).cookie!;

    const wrong = await call("POST", "/api/auth/password", {
      cookie: phone,
      body: { current: "nope nope", password: "battery staple" },
    });
    expect(wrong.status).toBe(403);

    const res = await call("POST", "/api/auth/password", {
      cookie: phone,
      body: { current: "correct horse", password: "battery staple" },
    });
    expect(res.status).toBe(200);
    expect(res.body.ended).toBe(1);
    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(200);
    expect((await call("GET", "/api/sessions", { cookie: laptop })).status).toBe(401);
    expect((await login("correct horse")).status).toBe(401);
    expect((await login("battery staple")).status).toBe(200);
  });

  test("removing the password file (reset-password) ends all sessions and offers setup again", async () => {
    const phone = await setUp();
    const firstCode = setupCode();
    await new PasswordStore(passwordFile(dataDir)).remove();

    expect((await call("GET", "/api/sessions", { cookie: phone })).status).toBe(401);
    expect((await call("GET", "/api/auth/status")).body.state).toBe("setup");
    expect(setupCode()).not.toBe(firstCode);
    expect(auth.sessions.list()).toHaveLength(0);
  });
});

test("requests anyone can send are held to a small body, whatever the path's limit is with a session", async () => {
  const send = (path: string, size: number) =>
    app.fetch(new Request(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": String(size) }, body: "{}" }), { ip: "192.0.2.1" });
  for (const path of ["/api/auth/login", "/api/auth/setup", "/api/oauth/register", "/api/oauth/token", "/api/share/v1/invitation", "/api/share/v1/accept"]) {
    expect((await send(path, MAX_PUBLIC_BODY_BYTES + 1)).status).toBe(413);
    expect((await send(path, MAX_PUBLIC_BODY_BYTES)).status).not.toBe(413);
  }
  expect((await send("/api/note", MAX_PUBLIC_BODY_BYTES + 1)).status).toBe(401);
});

describe("the log", () => {
  test("every line is one line, and not endless", () => {
    expect(logLine("a\nb\r\n\tc\u001b[31m")).toBe("a b c [31m");
    expect(logLine("x".repeat(10_000)).length).toBeLessThan(2100);
  });

  test("names failed and good logins, logouts, devices ended and password changes, with the device and address", async () => {
    const cookie = await setUp();
    expect((await login("wrong one", LAPTOP_UA, "203.0.113.5")).status).toBe(401);
    const laptop = (await login("correct horse")).cookie!;
    expect((await call("POST", "/api/sessions/end-others", { cookie })).status).toBe(200);
    expect((await call("POST", "/api/auth/password", { cookie, body: { current: "nope nope", password: "new and long" } })).status).toBe(403);
    expect((await call("POST", "/api/auth/password", { cookie, body: { current: "correct horse", password: "new and long" } })).status).toBe(200);
    expect((await call("POST", "/api/auth/logout", { cookie })).status).toBe(200);
    expect(laptop).toBeTruthy();
    const text = logs.join("\n");
    expect(text).toContain("Login: password set with the setup code, ");
    expect(text).toContain("Login failed: wrong password, from 203.0.113.5");
    expect(text).toMatch(/Login: logged in, .+ at 192\.0\.2\.2/);
    expect(text).toContain("Login: 1 other device(s) logged out from the Account page");
    expect(text).toContain("Login failed: wrong current password when changing the password");
    expect(text).toContain("Password changed, ");
    expect(text).toMatch(/Login: logged out, .+ at 192\.0\.2\.1/);
    for (const secret of ["wrong one", "correct horse", "nope nope", "new and long"]) expect(text).not.toContain(secret);
  });

  test("says when further attempts are held back", async () => {
    await setUp();
    for (let i = 0; i < 6; i++) await login("wrong one", LAPTOP_UA, "203.0.113.5");
    expect(logs.at(-1)).toMatch(/Login failed: wrong password, from 203\.0\.113\.5; further attempts held back \d+ s$/);
  });

  test("names what is deleted for good, exports and imports", async () => {
    const cookie = await setUp();
    await Bun.write(join(dataDir, "notes", "Garden plan.md"), "# Garden plan\n");
    const note = await call("GET", "/api/note?path=Garden%20plan", { cookie });
    const deleted = await call("DELETE", "/api/note?path=Garden%20plan", { cookie, body: { base: note.body.version } });
    expect(deleted.status).toBe(200);
    expect((await call("DELETE", `/api/bin?id=${encodeURIComponent(deleted.body.bin as string)}`, { cookie })).status).toBe(200);
    const res = await app.fetch(new Request("http://helium.test/api/export", { headers: { Cookie: cookie, "User-Agent": PHONE_UA } }), { ip: "192.0.2.1" });
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    const text = logs.join("\n");
    expect(text).toMatch(/Deleted for good from the bin: Garden plan \(deleted .+ by .+\), .+ at 192\.0\.2\.1/);
    expect(text).toMatch(/Export: ZIP download of the data folder started \(\d+ files, [\d.]+ MB\), .+ at 192\.0\.2\.1/);
  });
});

describe("rate limiting", () => {
  test("blocks repeated failures, also for the right password, then allows again", async () => {
    await setUp();
    for (let i = 0; i < 5; i++) expect((await login("wrong password")).status).toBe(401);
    expect((await login("wrong password")).status).toBe(401); // 6th failure: now blocked
    const blocked = await login("correct horse");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("2");

    // Another address is not affected.
    expect((await login("correct horse", LAPTOP_UA, "192.0.2.99")).status).toBe(200);

    clock += 2_000;
    expect((await login("correct horse")).status).toBe(200);
  });

  test("counts parallel attempts one by one", async () => {
    await setUp();
    const results = await Promise.all(Array.from({ length: 10 }, () => login("wrong password")));
    expect(results.filter((r) => r.status === 401)).toHaveLength(6);
    expect(results.filter((r) => r.status === 429)).toHaveLength(4);
  });

  test("limits failures from every address together", async () => {
    await setUp();
    // 21 failures, each from another address: none blocked on its own, but together past the limit.
    for (let i = 1; i <= 21; i++) expect((await login("wrong password", LAPTOP_UA, `198.51.100.${i}`)).status).toBe(401);
    const blocked = await login("correct horse", LAPTOP_UA, "203.0.113.7");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("2");
    clock += 2_000;
    expect((await login("correct horse", LAPTOP_UA, "203.0.113.7")).status).toBe(200);
  });

  test("a wrong password is answered after a short delay, a right one at once", async () => {
    await setUp();
    auth.close();
    auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 300, log: () => {}, now: () => clock });
    app = createApi({ ...config, dataDir }, auth, index);
    let start = performance.now();
    expect((await login("wrong password")).status).toBe(401);
    expect(performance.now() - start).toBeGreaterThanOrEqual(290);
    start = performance.now();
    expect((await login("correct horse")).status).toBe(200);
    expect(performance.now() - start).toBeLessThan(290);
  });

  test("throttle delays double and are capped", () => {
    let now = 0;
    const t = new LoginThrottle({ freeAttempts: 1, baseDelayMs: 1000, maxDelayMs: 5000, forgetAfterMs: 60_000 }, () => now);
    t.recordFailure("k");
    expect(t.retryAfterMs("k")).toBe(0);
    t.recordFailure("k");
    expect(t.retryAfterMs("k")).toBe(1000);
    t.recordFailure("k");
    expect(t.retryAfterMs("k")).toBe(2000);
    t.recordFailure("k");
    t.recordFailure("k");
    expect(t.retryAfterMs("k")).toBe(5000);
    now += 70_000;
    expect(t.retryAfterMs("k")).toBe(0);
    t.recordFailure("k");
    expect(t.retryAfterMs("k")).toBe(0); // forgotten: free attempts again
  });
});

describe("cross-site requests", () => {
  test("no answer of the API may be framed by another page", async () => {
    for (const res of [await call("GET", "/api/health"), await call("GET", "/api/sessions"), await call("GET", "/api/nothing")]) {
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
  });

  test("no answer of the API may be kept by a search engine", async () => {
    for (const path of ["/api/health", "/api/icon", "/api/sessions", "/api/nothing"]) {
      expect((await call("GET", path)).headers.get("x-robots-tag")).toBe("noindex");
    }
  });

  test("rejects a POST from another origin and accepts one from the same host", async () => {
    await setUp();
    const evil = await call("POST", "/api/auth/login", {
      body: { password: "correct horse" },
      headers: { Origin: "https://evil.example", Host: "notes.example" },
    });
    expect(evil.status).toBe(403);

    const ok = await call("POST", "/api/auth/login", {
      body: { password: "correct horse" },
      headers: { Origin: "https://notes.example", Host: "internal:3000", "X-Forwarded-Host": "notes.example" },
    });
    expect(ok.status).toBe(200);
  });
});

describe("device names", () => {
  test.each([
    [PHONE_UA, false, "Chrome on Android"],
    [LAPTOP_UA, true, "Firefox on Linux (installed app)"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      false,
      "Safari on iPhone",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
      false,
      "Edge on Windows",
    ],
    ["", false, "Unknown device"],
  ])("%s", (ua, installed, expected) => {
    expect(describeDevice(ua, installed)).toBe(expected);
  });
});

test("sessions from before last addresses were kept are upgraded, with none until their next request", async () => {
  const file = join(dataDir, "old-sessions.db");
  const old = new Database(file, { create: true });
  old.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
      last_used_at INTEGER NOT NULL, user_agent TEXT NOT NULL, installed INTEGER NOT NULL DEFAULT 0);
    PRAGMA user_version = 1;
  `);
  old.close();
  const store = new SessionStore(file);
  const { token } = store.create("UA", false);
  store.close();
  const db = new Database(file);
  db.exec("UPDATE sessions SET last_ip = NULL");
  db.close();
  const again = new SessionStore(file);
  expect(again.list()[0]!.lastIp).toBeNull();
  expect(again.validate(token, "192.0.2.44")!.session.lastIp).toBe("192.0.2.44");
  expect(again.validate(token)!.session.lastIp).toBe("192.0.2.44");
  again.close();
});


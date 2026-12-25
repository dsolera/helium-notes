/** Two-factor login (Requirements: 58): the codes, and every place that asks for one. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../api";
import type { Config } from "../config";
import { NoteIndex } from "../search-index";
import { Auth, passwordFile, totpFile } from "./auth";
import { PasswordStore, TEST_HASH_COST } from "./password";
import { fromBase32, stepAt, toBase32, totpCode, TotpStore } from "./totp";

const PASSWORD = "correct horse";
const config: Config = { port: 3000, host: "127.0.0.1", dataDir: "", dev: true, version: "test", trustedProxies: [] };

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let logs: string[];
let clock: number;
let app: ReturnType<typeof createApi>;
let cookie: string;

const open = () => Auth.open({ dataDir, hashCost: TEST_HASH_COST, wrongPasswordDelayMs: 0, log: (m) => logs.push(m), now: () => clock });

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-totp-"));
  await mkdir(join(dataDir, "notes"));
  await writeFile(join(dataDir, "config.yaml"), "mcp:\n  enabled: true\nsharing:\n  enabled: true\n");
  logs = [];
  clock = Date.UTC(2026, 11, 25);
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await open();
  app = createApi({ ...config, dataDir }, auth, index);
  await auth.completeSetup(PASSWORD);
  cookie = (await login({})).cookie!;
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown, withCookie: string | null = cookie, ip = "192.0.2.1") {
  const res = await app.fetch(
    new Request(`http://helium.test${path}`, {
      method,
      headers: { ...(withCookie ? { Cookie: withCookie } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { ip },
  );
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, any>,
    cookie: res.headers.get("set-cookie")?.match(/^(helium_session=[^;]+)/)?.[1] ?? null,
  };
}

const login = (body: object, ip?: string) => call("POST", "/api/auth/login", { password: PASSWORD, ...body }, null, ip);
const codeOf = (key: string, steps = 0) => totpCode(fromBase32(key)!, stepAt(clock) + steps);
const nextStep = () => (clock += 30_000);
/** A code that is wrong now, whatever the key. */
const wrongCode = (key: string) => {
  const near = [-1, 0, 1].map((s) => codeOf(key, s));
  return ["000000", "111111", "222222", "333333"].find((c) => !near.includes(c))!;
};

/** Turns two-factor login on and moves to the next code. */
async function turnOn(): Promise<{ key: string; recoveryCodes: string[] }> {
  const { key } = (await call("POST", "/api/auth/totp", { password: PASSWORD })).body as { key: string };
  const res = await call("POST", "/api/auth/totp/confirm", { code: codeOf(key) });
  expect(res.status).toBe(200);
  nextStep();
  return { key, recoveryCodes: res.body.recoveryCodes };
}

describe("codes", () => {
  test("RFC 6238's test vectors (SHA-1, the last six digits)", () => {
    const key = Buffer.from("12345678901234567890");
    const vectors: [number, string][] = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ];
    for (const [seconds, code] of vectors) expect(totpCode(key, stepAt(seconds * 1000))).toBe(code);
  });

  test("base32, there and back", () => {
    expect(toBase32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    for (let n = 0; n < 24; n++) {
      const bytes = Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
      expect(fromBase32(toBase32(bytes))).toEqual(bytes);
    }
    expect(fromBase32("abc1")).toBeNull();
  });
});

describe("turning it on and off", () => {
  test("the password, then the first code; on only after that one", async () => {
    expect((await call("GET", "/api/auth/totp")).body).toEqual({ on: false, recoveryCodes: null });
    expect((await call("POST", "/api/auth/totp", {})).body.error).toBe("password_required");
    expect((await call("POST", "/api/auth/totp", { password: "nope nope" })).body.error).toBe("wrong_password");
    const { key, uri } = (await call("POST", "/api/auth/totp", { password: PASSWORD })).body;
    expect(uri).toBe(`otpauth://totp/Helium%20Notes%3Ahelium.test?secret=${key}&issuer=Helium%20Notes`);
    expect((await login({})).status).toBe(200);
    expect((await call("POST", "/api/auth/totp/confirm", { code: wrongCode(key) })).body.error).toBe("wrong_code");
    expect((await call("GET", "/api/auth/totp")).body.on).toBe(false);

    const { body } = await call("POST", "/api/auth/totp/confirm", { code: codeOf(key) });
    expect(body.recoveryCodes).toHaveLength(10);
    for (const code of body.recoveryCodes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
    expect((await call("GET", "/api/auth/totp")).body).toEqual({ on: true, recoveryCodes: 10 });
    expect((await call("POST", "/api/auth/totp", { password: PASSWORD })).body.error).toBe("two_factor_on");

    expect((await stat(totpFile(dataDir))).mode & 0o777).toBe(0o600);
    const file = await readFile(totpFile(dataDir), "utf8");
    for (const code of body.recoveryCodes) expect(file).not.toContain(code.replaceAll("-", ""));
  });

  test("the key waits for its own session, ten minutes", async () => {
    const other = (await login({})).cookie;
    const { key } = (await call("POST", "/api/auth/totp", { password: PASSWORD })).body;
    expect((await call("POST", "/api/auth/totp/confirm", { code: codeOf(key) }, other)).body.error).toBe("two_factor_expired");
    clock += 10 * 60_000;
    expect((await call("POST", "/api/auth/totp/confirm", { code: codeOf(key) })).body.error).toBe("two_factor_expired");
  });

  test("a first code right for another time says that a clock is wrong", async () => {
    const { key } = (await call("POST", "/api/auth/totp", { password: PASSWORD })).body;
    const res = await call("POST", "/api/auth/totp/confirm", { code: codeOf(key, -14) });
    expect(res.body).toEqual({ error: "clock_off", minutes: 7 });
    expect(await auth.totp.isOn()).toBe(false);
  });

  test("off with a code, not with the password", async () => {
    const { key } = await turnOn();
    expect((await call("DELETE", "/api/auth/totp", { password: PASSWORD })).body.error).toBe("code_required");
    expect((await call("DELETE", "/api/auth/totp", { code: codeOf(key) })).status).toBe(200);
    expect((await login({})).status).toBe(200);
    expect((await call("DELETE", "/api/auth/totp", { code: "000000" })).body.error).toBe("two_factor_off");
  });

  test("disable-2fa (the file deleted) turns it off at once; sessions stay", async () => {
    await turnOn();
    expect(await new TotpStore(totpFile(dataDir)).remove()).toBe(true);
    expect((await login({})).status).toBe(200);
    expect((await call("GET", "/api/sessions")).status).toBe(200);
  });

  test("removing the password turns it off too", async () => {
    await turnOn();
    await new PasswordStore(passwordFile(dataDir)).remove();
    expect((await call("GET", "/api/auth/status")).body).toEqual({ state: "setup" });
    expect(await auth.totp.isOn()).toBe(false);
  });

  test("a file that cannot be read refuses logins, and the log says what to do", async () => {
    await turnOn();
    for (const broken of ["", "{}", '{"key":"AAAA","recovery":[]}']) {
      await writeFile(totpFile(dataDir), broken);
      expect((await login({})).body.error).toBe("code_required");
      expect((await login({ code: "123456" })).body.error).toBe("two_factor_unreadable");
    }
    expect(logs.at(-1)).toContain("disable-2fa");
  });
});

describe("logging in", () => {
  test("the password, then a code; said only once the password is right", async () => {
    const { key } = await turnOn();
    expect((await call("GET", "/api/auth/status", undefined, null)).body).toEqual({ state: "login" });
    expect((await call("GET", "/api/auth/status")).body).toEqual({ state: "authenticated", twoFactor: true });
    expect((await login({ password: "nope nope", code: codeOf(key) })).body.error).toBe("wrong_password");
    const half = await login({});
    expect([half.status, half.body.error, half.cookie]).toEqual([401, "code_required", null]);
    const wrong = await login({ code: wrongCode(key) });
    expect([wrong.status, wrong.body.error, wrong.cookie]).toEqual([401, "wrong_code", null]);
    const spaced = codeOf(key).replace(/^(...)/, "$1 ");
    expect((await login({ code: spaced })).status).toBe(200);
  });

  test("a code works once; the one before and after are accepted, older ones not", async () => {
    const { key } = await turnOn();
    clock += 5 * 60_000;
    expect((await login({ code: codeOf(key, -2) })).body.error).toBe("wrong_code");
    expect((await login({ code: codeOf(key, -1) })).status).toBe(200);
    expect((await login({ code: codeOf(key) })).status).toBe(200);
    expect((await login({ code: codeOf(key) })).body.error).toBe("code_used");
    expect((await login({ code: codeOf(key, -1) })).body.error).toBe("code_used");
    expect((await login({ code: codeOf(key, 1) })).status).toBe(200);
  });

  test("the same code sent twice at once logs in once", async () => {
    const { key } = await turnOn();
    const code = codeOf(key);
    const results = await Promise.all([login({ code }), login({ code })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  test("the right password alone does not clear the failures of wrong codes", async () => {
    const { key } = await turnOn();
    for (let i = 0; i < 6; i++) {
      expect((await login({ code: wrongCode(key) })).status).toBe(401);
      if (i < 5) expect((await login({})).body.error).toBe("code_required");
    }
    expect((await login({ code: codeOf(key) })).status).toBe(429);
    expect((await login({})).status).toBe(429);
    expect(logs.at(-1)).toContain("right password, wrong two-factor code when logging in");
  });
});

describe("recovery codes", () => {
  test("each logs in once, however it is typed, also after a restart", async () => {
    const { recoveryCodes } = await turnOn();
    expect((await login({ code: recoveryCodes[0]!.toLowerCase().replaceAll("-", " ") })).status).toBe(200);
    expect((await login({ code: recoveryCodes[0] })).body.error).toBe("wrong_code");
    expect((await call("GET", "/api/auth/totp")).body.recoveryCodes).toBe(9);
    expect(logs.join("\n")).toContain("a recovery code used when logging in, 9 left");
    auth.close();
    auth = await open();
    app = createApi({ ...config, dataDir }, auth, index);
    expect((await login({ code: recoveryCodes[0] })).body.error).toBe("wrong_code");
    expect((await login({ code: recoveryCodes[1] })).status).toBe(200);
  });

  test("a new set replaces the old one", async () => {
    const { key, recoveryCodes } = await turnOn();
    expect((await call("POST", "/api/auth/totp/recovery-codes", { password: PASSWORD })).body.error).toBe("code_required");
    const res = await call("POST", "/api/auth/totp/recovery-codes", { code: codeOf(key) });
    expect(res.body.recoveryCodes).toHaveLength(10);
    expect((await login({ code: recoveryCodes[0] })).body.error).toBe("wrong_code");
    expect((await login({ code: res.body.recoveryCodes[0] })).status).toBe(200);
  });
});

describe("asked again", () => {
  const token = { name: "Script", scope: "read", interfaces: ["mcp"], expiresInDays: 30 };

  test("making a token and sharing a folder ask for a code instead of the password", async () => {
    expect((await call("POST", "/api/tokens", { ...token, password: PASSWORD })).status).toBe(201);
    const { key } = await turnOn();
    for (const [path, body] of [
      ["/api/tokens", token],
      ["/api/shares", { folder: "Shared" }],
    ] as const) {
      const denied = await call("POST", path, { ...body, password: PASSWORD });
      expect([denied.status, denied.body.error]).toEqual([403, "code_required"]);
      expect((await call("POST", path, { ...body, code: wrongCode(key) })).body.error).toBe("wrong_code");
      expect((await call("POST", path, { ...body, code: codeOf(key) })).status).toBe(201);
      nextStep();
    }
  });

  test("changing the password asks for both; a wrong password uses up no code", async () => {
    const { key, recoveryCodes } = await turnOn();
    const change = (body: object) => call("POST", "/api/auth/password", { password: "battery staple", ...body });
    expect((await change({ current: PASSWORD })).body.error).toBe("code_required");
    expect((await change({ current: "nope nope", code: codeOf(key) })).body.error).toBe("wrong_password");
    expect((await change({ current: recoveryCodes[0], code: codeOf(key) })).body.error).toBe("wrong_password");
    expect((await change({ current: PASSWORD, code: wrongCode(key) })).body.error).toBe("wrong_code");
    expect((await change({ current: PASSWORD, code: codeOf(key) })).status).toBe(200);
    nextStep();
    expect((await login({ password: "battery staple", code: codeOf(key) })).status).toBe(200);
  });

  test("no code, key or password in the log", async () => {
    const { key, recoveryCodes } = await turnOn();
    const wrong = wrongCode(key);
    const code = codeOf(key);
    await login({ code: wrong });
    await login({ code });
    await login({ code: recoveryCodes[0] });
    const text = logs.join("\n");
    expect(text).toContain("Two-factor login turned on");
    for (const secret of [key, wrong, code, recoveryCodes[0]!, PASSWORD]) expect(text).not.toContain(secret);
  });
});

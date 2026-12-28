/**
 * Guards against serving notes, attachments or other data without a session.
 *
 * - The route table is pinned: a new top-level route fails this test and must be reviewed.
 * - Every API route except the explicitly public ones refuses requests without a session.
 * - A real server, with marker files in its data folder, never returns their contents to a
 *   client without a session, whatever path it asks for (including path traversal sent raw).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { NoteIndex } from "./search-index";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { isTokenPath, PUBLIC_PATHS, TOKEN_PATHS, TOKEN_PREFIXES } from "./auth/routes";
import type { Config } from "./config";
import { createRoutes, startServer } from "./server";

const MARKER = "HELIUM-SECRET-7f3a9c";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let config: Config;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "helium-server-"));
  // Notes in subfolders, with attachments anywhere among them (Requirements: Storage).
  for (const sub of ["notes/journal", "notes/projects/attachments", "notes/projects/deep/attachments"]) {
    await mkdir(join(dataDir, sub), { recursive: true });
  }
  await writeFile(join(dataDir, "notes", "secret.md"), `# Secret\n${MARKER} note\n`);
  await writeFile(join(dataDir, "notes", "index.html"), `<p>${MARKER} html file among the notes</p>`);
  await writeFile(join(dataDir, "notes", "journal", "2026-11-25.md"), `${MARKER} journal\n`);
  await writeFile(join(dataDir, "notes", "projects", "Plan.md"), `${MARKER} note in a subfolder\n`);
  await writeFile(join(dataDir, "notes", "projects", "attachments", "secret.txt"), `${MARKER} attachment\n`);
  await writeFile(join(dataDir, "notes", "projects", "deep", "attachments", "photo.jpg"), `${MARKER} photo\n`);
  // Agent access and the REST API on, so the probes reach them rather than their 404 while off.
  await writeFile(join(dataDir, "config.yaml"), `# ${MARKER} config\nmcp:\n  enabled: true\nrest:\n  enabled: true\nsharing:\n  enabled: true\n`);
  await writeFile(join(dataDir, ".index.db"), `${MARKER} index\n`);
  // History and the bin hold notes too (Requirements: 47).
  await mkdir(join(dataDir, "history", "secret.md"), { recursive: true });
  await writeFile(join(dataDir, "history", "secret.md", "2026-12-12T10-00-00Z_outside.md"), `${MARKER} version\n`);
  await mkdir(join(dataDir, "bin", "2026-12-12T10-00-00Z_x", "files"), { recursive: true });
  await writeFile(join(dataDir, "bin", "2026-12-12T10-00-00Z_x", "files", "gone.txt"), `${MARKER} binned\n`);
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
});

afterAll(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("route table", () => {
  test("only the API, OAuth's discovery documents, the fonts, the app shell, the service worker and the manifest are served", () => {
    const paths = Object.keys(createRoutes(config, auth, index)).sort();
    expect(paths).toEqual([
      "/*",
      "/.well-known/*",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/api/mcp",
      "/api/*",
      "/fonts/*",
      "/fonts/FantasqueSansMono-Bold.woff2",
      "/fonts/FantasqueSansMono-BoldItalic.woff2",
      "/fonts/FantasqueSansMono-Italic.woff2",
      "/fonts/FantasqueSansMono-Regular.woff2",
      "/fonts/MapleMono-Italic.woff2",
      "/fonts/MapleMono-Regular.woff2",
      "/fonts/MapleMono-SemiBold.woff2",
      "/fonts/MapleMono-SemiBoldItalic.woff2",
      "/fonts/MonaspaceArgon-Italic.woff2",
      "/fonts/MonaspaceArgon-Regular.woff2",
      "/fonts/MonaspaceArgon-SemiBold.woff2",
      "/fonts/MonaspaceArgon-SemiBoldItalic.woff2",
      "/fonts/MonaspaceNeon-Italic.woff2",
      "/fonts/MonaspaceNeon-Regular.woff2",
      "/fonts/MonaspaceNeon-SemiBold.woff2",
      "/fonts/MonaspaceNeon-SemiBoldItalic.woff2",
      "/manifest.webmanifest",
      "/sw.js",
    ]);
  });
});

describe("API", () => {
  test("the public endpoints are exactly the expected ones", () => {
    expect([...PUBLIC_PATHS].sort()).toEqual([
      "/api/auth/login",
      "/api/auth/logout",
      "/api/auth/setup",
      "/api/auth/status",
      "/api/health",
      "/api/icon",
      "/api/icon/apple-touch",
      "/api/icon/large",
      "/api/icon/maskable",
      "/api/icon/png",
      "/api/oauth/register",
      "/api/oauth/token",
    ]);
  });

  test("every answer names the server's version, without a session too", async () => {
    const api = createApi(config, auth, index);
    for (const path of ["/api/auth/status", "/api/notes", "/api/nothing"]) {
      const res = await api.fetch(new Request(`http://helium.test${path}`), {});
      expect({ path, version: res.headers.get("X-Helium-Version") }).toEqual({ path, version: "test" });
    }
  });

  test("the endpoints guarded by a token instead of a session are exactly the expected ones", async () => {
    expect([...TOKEN_PATHS].sort()).toEqual(["/api/mcp"]);
    expect([...TOKEN_PREFIXES]).toEqual(["/api/v1/", "/api/share/v1/"]);
    const api = createApi(config, auth, index);
    for (const path of TOKEN_PATHS) {
      for (const method of ["GET", "POST", "DELETE"]) {
        const res = await api.fetch(new Request(`http://helium.test${path}`, { method }), {});
        expect({ path, method, status: res.status }).toEqual({ path, method, status: 401 });
        expect(await res.text()).not.toContain(MARKER);
      }
    }
  });

  test("every REST route refuses a request without a token", async () => {
    const api = createApi(config, auth, index);
    const routes = api.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api/v1"));
    expect(routes.length).toBeGreaterThan(10);
    for (const route of routes) {
      const path = route.path.replace(/\*$/, "secret");
      const res = await api.fetch(new Request(`http://helium.test${path}`, { method: route.method }), {});
      expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({ route: `${route.method} ${route.path}`, status: 401 });
      expect(await res.text()).not.toContain(MARKER);
    }
  });

  test("every route other instances call for a shared folder refuses a request without its key", async () => {
    // Sharing is on in this data folder's config.yaml: off, they answer 404 like an unknown path.
    const api = createApi(config, auth, index);
    // Only the invitation's preview and its acceptance take no key: they need the invitation's secret.
    const open = new Set(["POST /api/share/v1/invitation", "POST /api/share/v1/accept"]);
    const routes = api.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api/share/v1") && !open.has(`${r.method} ${r.path}`));
    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) {
      const path = route.path.replace(/\*$/, "secret");
      const res = await api.fetch(new Request(`http://helium.test${path}`, { method: route.method }), {});
      expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({ route: `${route.method} ${route.path}`, status: 401 });
      expect(await res.text()).not.toContain(MARKER);
    }
    for (const path of open) {
      const res = await api.fetch(new Request(`http://helium.test${path.split(" ")[1]}`, { method: "POST", body: "{}" }), {});
      expect(res.status).toBe(403);
    }
  });

  test("every other route refuses a request without a session", async () => {
    const api = createApi(config, auth, index);
    const routes = api.routes.filter((r) => r.method !== "ALL" && !PUBLIC_PATHS.has(r.path) && !isTokenPath(r.path));
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const path = route.path.replace(/:[^/]+/g, "x");
      const res = await api.fetch(new Request(`http://helium.test${path}`, { method: route.method }), {});
      expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
        route: `${route.method} ${route.path}`,
        status: 401,
      });
    }
  });

  test("unknown API paths are refused too, not just missing", async () => {
    const api = createApi(config, auth, index);
    for (const path of ["/api/notes/secret", "/api/notes/secret.md", "/api/attachments/secret.txt", "/api/files"]) {
      const res = await api.fetch(new Request(`http://helium.test${path}`), {});
      expect(res.status).toBe(401);
    }
  });
});

/**
 * Sends a request with the path exactly as given (fetch would normalize `..` and `%2e%2e`) and
 * reads one complete response, by Content-Length or chunked encoding: the server may keep the
 * connection open.
 */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    let done = false;
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    });

    const finish = () => {
      if (done) return;
      done = true;
      socket.destroy();
      const text = buffer.toString("utf8");
      resolve({ status: Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1] ?? 0), body: text });
    };

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const headers = buffer.subarray(0, headerEnd).toString("latin1").toLowerCase();
      const body = buffer.subarray(headerEnd + 4);
      const length = /\r\ncontent-length: *(\d+)/.exec(headers);
      if (length && body.length >= Number(length[1])) finish();
      else if (/\r\ntransfer-encoding: *chunked/.test(headers) && body.includes("\r\n0\r\n\r\n")) finish();
    });
    socket.on("error", (err) => (done ? undefined : reject(err)));
    socket.on("end", finish);
  });
}

const PROBES = [
  "/",
  "/notes/secret.md",
  "/secret.md",
  "/secret",
  "/data/notes/secret.md",
  "/notes/index.html",
  "/index.html",
  "/Journal/2026-11-25.md",
  "/notes/Journal/2026-11-25.md",
  "/notes/projects/Plan.md",
  "/projects/Plan.md",
  "/notes/projects/attachments/secret.txt",
  "/projects/attachments/secret.txt",
  "/notes/projects/deep/attachments/photo.jpg",
  "/projects/deep/attachments/photo.jpg",
  "/config.yaml",
  "/.index.db",
  "/.auth/password",
  "/.auth/totp",
  "/.auth/sessions.db",
  "/.auth/vapid.json",
  "/../notes/secret.md",
  "/../../data/notes/secret.md",
  "/%2e%2e/notes/secret.md",
  "/%2e%2e/%2e%2e/data/notes/secret.md",
  "/..%2fnotes%2fsecret.md",
  "/fonts/../notes/secret.md",
  "/fonts/%2e%2e/notes/secret.md",
  "/fonts/..%2f..%2fdata%2fnotes%2fsecret.md",
  "/api/../notes/secret.md",
  "/api/%2e%2e/notes/secret.md",
  "/api/notes/secret.md",
  "/api/notes/secret",
  "/api/attachments/secret.txt",
  // Agent access answers only with a token.
  "/api/mcp",
  "/api/mcp/../notes/secret.md",
  "/api/mcp/%2e%2e/notes/secret.md",
  "/api/mcp?path=notes/secret.md",
  "/api/mcp/secret",
  // The REST API answers only with a token.
  "/api/v1/notes/secret",
  "/api/v1/notes/projects/Plan",
  "/api/v1/notes/..%2Fsecret",
  "/api/v1/notes/%2e%2e/secret",
  "/api/v1/files/projects/attachments/secret.txt",
  "/api/v1/files/../notes/secret.md",
  "/api/v1/search?q=HELIUM",
  "/api/v1",
  // OAuth's discovery documents are public: settings only, nothing else under /.well-known/.
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/../notes/secret.md",
  "/.well-known/%2e%2e/notes/secret.md",
  "/.well-known/oauth-protected-resource/../../config.yaml",
  "/.well-known/secret.md",
  "/api/oauth/token?code=notes/secret.md",
  "/oauth/authorize?redirect_uri=/notes/secret.md",
  // The icon routes are public: nothing but the icon may be reachable through them.
  "/api/icon/../notes/secret.md",
  "/api/icon/%2e%2e/notes/secret.md",
  "/api/icon/../../config.yaml",
  "/api/icon?path=notes/secret.md",
  "/api/icon/secret.md",
  "/api/icon/png/../../.index.db",
  "/api/icon/large/../../notes/secret.md",
  "/api/icon/maskable?path=notes/secret.md",
  // The service worker and the manifest are public and fixed.
  "/sw.js",
  "/sw.js/../notes/secret.md",
  "/sw.js?path=notes/secret.md",
  "/manifest.webmanifest",
  "/manifest.webmanifest/../config.yaml",
  "//notes/secret.md",
  "/notes//secret.md",
  "/PAGES/SECRET.MD",
  "/notes/secret.md%00",
  "/notes/secret.md?raw",
  // Bun's development bundle is served under /_bun/.
  "/_bun/notes/secret.md",
  "/_bun/asset/../../notes/secret.md",
  "/_bun/client/../../notes/secret.md",
  "/_bun/client/%2e%2e/%2e%2e/notes/secret.md",
];

describe.each([false, true])("server without a session (development: %p)", (dev) => {
  let server: ReturnType<typeof startServer>;

  beforeAll(() => {
    server = startServer({ ...config, dev }, auth, index, 0);
  });

  afterAll(() => {
    server.stop(true);
  });

  test.each(PROBES)("%s does not return data", async (path) => {
    const res = await rawGet(server.port!, path);
    expect(res.status).toBeGreaterThan(0);
    expect(res.body).not.toContain(MARKER);
  });

  test("the data folder's absolute path does not return data", async () => {
    for (const path of [`${dataDir}/notes/secret.md`, `/${encodeURIComponent(dataDir)}/notes/secret.md`]) {
      const res = await rawGet(server.port!, path);
      expect(res.body).not.toContain(MARKER);
    }
  });

  test("the page tells search engines to leave it out, at every address", async () => {
    for (const path of ["/", "/settings/account", "/Projects/Plan"]) {
      expect((await rawGet(server.port!, path)).body).toMatch(/<meta name="robots" content="noindex"\s*\/?>/);
    }
  });

  test("source files and project files are not served", async () => {
    for (const path of ["/package.json", "/src/server/index.ts", "/src/server/auth/auth.ts", "/compose.yaml"]) {
      const res = await rawGet(server.port!, path);
      expect(res.body).not.toContain("loadConfig");
      expect(res.body).not.toContain('"name": "helium-notes"');
      expect(res.body).not.toContain("services:");
    }
  });
});

/**
 * The installable app: the manifest and its icons, and the service worker script, run against a
 * stand-in for the browser's service worker scope.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config";
import { devSourceStamp, pwaRoutes, serviceWorkerScript } from "./pwa";
import { FONT_PATHS } from "./fonts";

/** A PNG header (signature and IHDR) for an image of that size: enough to read the size. */
function pngHeader(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(16);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "latin1");
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(16)]);
}

let dataDir: string;
let routes: ReturnType<typeof pwaRoutes>;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-pwa-"));
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "9.8.7", trustedProxies: [] };
  routes = pwaRoutes(config);
});

afterAll(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(join(dataDir, "icon.svg"), { force: true });
  await rm(join(dataDir, "icon.png"), { force: true });
});

async function getManifest() {
  const res = await routes["/manifest.webmanifest"]();
  expect(res.headers.get("content-type")).toBe("application/manifest+json");
  expect(res.headers.get("cache-control")).toBe("no-cache");
  return (await res.json()) as { start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
}

describe("manifest", () => {
  test("installable: standalone, starts at Home, default icons with a maskable one", async () => {
    const m = await getManifest();
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`)).toEqual([
      "/api/icon any any",
      "/api/icon/large 512x512 any",
      "/api/icon/maskable 512x512 maskable",
    ]);
  });

  test("a share target for text, links and files, posted to /share", async () => {
    const m = (await (await routes["/manifest.webmanifest"]()).json()) as { share_target: Record<string, unknown> };
    expect(m.share_target).toEqual({
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] },
    });
  });

  test("a custom icon.png is the only icon, at its real size", async () => {
    await writeFile(join(dataDir, "icon.png"), pngHeader(1024, 1024));
    await writeFile(join(dataDir, "icon.svg"), "<svg/>");
    const m = await getManifest();
    expect(m.icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`)).toEqual(["/api/icon/large 1024x1024 any"]);
  });

  test("a custom icon.svg alone is the only icon", async () => {
    await writeFile(join(dataDir, "icon.svg"), "<svg/>");
    const m = await getManifest();
    expect(m.icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`)).toEqual(["/api/icon any any"]);
  });
});

/** Stand-ins for what a service worker sees, recording what the script does with them. */
function fakeWorker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  const fetched: string[] = [];
  const shown: { title: string; options: { body?: string; tag?: string; data?: unknown } }[] = [];
  const badges: number[] = [];
  const opened: string[] = [];
  const posted: unknown[] = [];
  const windows: { postMessage: (m: unknown) => void; focus: () => Promise<void> }[] = [];
  let online = true;

  const keyOf = (req: Request | string) => new URL(typeof req === "string" ? req : req.url, "https://m.test").pathname;
  const cache = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const c = store.get(name)!;
    return {
      put: async (req: Request | string, res: Response) => void c.set(keyOf(req), res),
      add: async (req: string) => void c.set(keyOf(req), await fakeFetch(req)),
      match: async (req: Request | string) => c.get(keyOf(req))?.clone(),
      keys: async () => [...c.keys()].map((path) => new Request(`https://m.test${path}`)),
    };
  };
  const caches = {
    open: async (name: string) => cache(name),
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
    match: async (req: Request | string, opts: { cacheName: string }) => cache(opts.cacheName).match(req),
  };
  async function fakeFetch(req: Request | string): Promise<Response> {
    const path = keyOf(req);
    fetched.push(path);
    if (!online) throw new TypeError("Failed to fetch");
    const body =
      path === "/"
        ? '<script type="module" src="/app-1.js"></script><link href="./app-1.css"><a href="https://x.test/y">'
        : path === "/app-1.js"
          ? 'import{a,b}from"/chunk-1.js";import"./side-1.js";import{c}from"https://x.test/z.js";const e=()=>import("/editor-1.js");'
          : path === "/chunk-1.js"
            ? 'import{d}from"/app-1.js";export const a=1'
            : `body of ${path}`;
    // Same-origin responses are "basic" in a browser; constructed ones are "default".
    return Object.defineProperty(new Response(body), "type", { value: "basic" });
  }

  const scope = {
    location: new URL("https://m.test/sw.js"),
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: async (url: string) => void opened.push(url),
    },
    registration: { showNotification: async (title: string, options: (typeof shown)[number]["options"]) => void shown.push({ title, options }) },
    navigator: { setAppBadge: async (n: number) => void badges.push(n), clearAppBadge: async () => void badges.push(0) },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
  };

  /** Dispatches an event and waits for what it asked the browser to wait for. */
  async function dispatch(type: string, extra: object = {}) {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listeners.get(type)?.({ ...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (response = p) });
    const res = await response;
    await Promise.all(waits);
    return res;
  }

  return {
    listeners,
    store,
    fetched,
    shown,
    badges,
    opened,
    posted,
    openWindow: () => windows.push({ postMessage: (m) => posted.push(m), focus: async () => {} }),
    setOnline: (value: boolean) => (online = value),
    dispatch,
    globals: { self: scope, caches, fetch: fakeFetch },
  };
}

function run(worker: ReturnType<typeof fakeWorker>) {
  const { self, caches, fetch } = worker.globals;
  new Function("self", "caches", "fetch", serviceWorkerScript("9.8.7"))(self, caches, fetch);
}

const request = (path: string, init: { method?: string; mode?: string } = {}) => ({
  url: `https://m.test${path}`,
  method: init.method ?? "GET",
  mode: init.mode ?? "cors",
});

describe("service worker", () => {
  test("served as a script, with the version in it so each release updates the worker", async () => {
    const res = await routes["/sw.js"]();
    expect(res.headers.get("content-type")).toStartWith("text/javascript");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toContain('"9.8.7"');
  });

  test("in development, the script also names the source's last change, so each change gives a new worker", async () => {
    const dev = pwaRoutes({ port: 0, host: "127.0.0.1", dataDir, dev: true, version: "9.8.7", trustedProxies: [] });
    const script = await (await dev["/sw.js"]()).text();
    expect(script).toMatch(/"9\.8\.7\+dev\.\d{13}"/);
    // The stamp follows the files: the latest modification time in the folders, nested ones too.
    const src = join(dataDir, "src");
    await mkdir(join(src, "deep"), { recursive: true });
    await writeFile(join(src, "a.ts"), "a");
    await writeFile(join(src, "deep", "b.ts"), "b");
    await utimes(join(src, "a.ts"), new Date(1_000_000), new Date(1_000_000));
    await utimes(join(src, "deep", "b.ts"), new Date(2_000_000), new Date(2_000_000));
    expect(await devSourceStamp([src])).toBe(2_000_000);
    await utimes(join(src, "a.ts"), new Date(3_000_000), new Date(3_000_000));
    expect(await devSourceStamp([src])).toBe(3_000_000);
    expect(await devSourceStamp([join(dataDir, "missing")])).toBe(0);
  });

  test("the script is self-contained: it runs with only the worker's globals", () => {
    const worker = fakeWorker();
    run(worker);
    expect([...worker.listeners.keys()].sort()).toEqual(["activate", "fetch", "install", "notificationclick", "push", "pushsubscriptionchange"]);
  });

  test("install keeps the shell, the files it loads, the scripts they import and the fonts, not other sites", async () => {
    const worker = fakeWorker();
    run(worker);
    await worker.dispatch("install");
    expect([...worker.store.get("markling-9.8.7")!.keys()].sort()).toEqual(
      ["/", "/app-1.css", "/app-1.js", "/chunk-1.js", "/side-1.js", ...FONT_PATHS].sort(),
    );
    // Each once, though chunk-1 imports app-1 back; the editor, loaded on use, is not fetched.
    expect(worker.fetched.filter((p) => p === "/app-1.js")).toHaveLength(1);
    expect(worker.fetched).not.toContain("/editor-1.js");
  });

  test("install keeps again the fonts an earlier version kept (another font in use), not its other files", async () => {
    const worker = fakeWorker();
    worker.store.set("markling-9.8.6", new Map([["/fonts/MonaspaceXenon-Regular.woff2", new Response("")], ["/old-1.js", new Response("")]]));
    run(worker);
    await worker.dispatch("install");
    const kept = [...worker.store.get("markling-9.8.7")!.keys()];
    expect(kept).toContain("/fonts/MonaspaceXenon-Regular.woff2");
    expect(kept).not.toContain("/old-1.js");
  });

  test("activate deletes the caches of other versions", async () => {
    const worker = fakeWorker();
    worker.store.set("markling-0.1.0", new Map());
    worker.store.set("something-else", new Map());
    run(worker);
    await worker.dispatch("activate");
    expect([...worker.store.keys()].sort()).toEqual(["something-else"]);
  });

  test("the API, other methods and other sites are left alone", async () => {
    const worker = fakeWorker();
    run(worker);
    for (const req of [
      request("/api/notes/secret"),
      request("/api/icon"),
      request("/note", { method: "POST" }),
      request("/sw.js"),
      request("/manifest.webmanifest"),
      { url: "https://other.test/app.js", method: "GET", mode: "cors" },
    ]) {
      expect(await worker.dispatch("fetch", { request: req })).toBeUndefined();
    }
    expect(worker.fetched).toEqual([]);
  });

  test("online, app files come from the network and are kept; offline, the kept copy is used", async () => {
    const worker = fakeWorker();
    run(worker);
    const online = await worker.dispatch("fetch", { request: request("/fonts/a.woff2") });
    expect(await online!.text()).toBe("body of /fonts/a.woff2");
    expect(worker.store.get("markling-9.8.7")!.has("/fonts/a.woff2")).toBe(true);

    worker.setOnline(false);
    const offline = await worker.dispatch("fetch", { request: request("/fonts/a.woff2") });
    expect(await offline!.text()).toBe("body of /fonts/a.woff2");
  });

  test("a share is kept for the page and answered with a redirect to /share, online or not", async () => {
    const worker = fakeWorker();
    run(worker);
    worker.setOnline(false);
    const form = new FormData();
    form.set("title", "Seeds");
    form.set("text", "https://x.test/seeds");
    form.append("files", new File(["png bytes"], "image.png", { type: "image/png" }));
    form.append("files", new File([], ""));
    const req = new Request("https://m.test/share", { method: "POST", body: form });
    const res = await worker.dispatch("fetch", { request: req });
    expect(res?.status).toBe(303);
    expect(res?.headers.get("location")).toBe("https://m.test/share");
    const inbox = worker.store.get("share-inbox")!;
    expect(await inbox.get("/share-inbox/meta")!.clone().json()).toEqual({
      title: "Seeds",
      text: "https://x.test/seeds",
      url: "",
      files: [{ name: "image.png", type: "image/png", key: "/share-inbox/0" }],
    });
    expect(await inbox.get("/share-inbox/0")!.clone().text()).toBe("png bytes");
    expect(worker.fetched).toEqual([]);
  });

  test("offline, any page opens the kept shell", async () => {
    const worker = fakeWorker();
    run(worker);
    await worker.dispatch("install");
    worker.setOnline(false);
    const res = await worker.dispatch("fetch", { request: request("/projects/Plan", { mode: "navigate" }) });
    expect(await res!.text()).toContain("/app-1.js");
  });
});

describe("service worker: notifications of tasks due", () => {
  const message = { title: "1 overdue, 2 due today", body: "• Order seeds", url: "/search?q=is%3Aopen", count: 3 };

  test("a push shows the notification under one tag, and the count on the app's badge", async () => {
    const worker = fakeWorker();
    run(worker);
    await worker.dispatch("push", { data: { json: () => message } });
    expect(worker.shown).toEqual([
      { title: message.title, options: { body: message.body, tag: "due", icon: "/api/icon/large", data: { url: message.url } } as never },
    ]);
    expect(worker.badges).toEqual([3]);
    await worker.dispatch("push", { data: { json: () => ({ ...message, count: 0 }) } });
    expect(worker.badges).toEqual([3, 0]);
  });

  test("tapping it opens its search: in the window open, or in a new one", async () => {
    const worker = fakeWorker();
    run(worker);
    let closed = 0;
    const notification = { data: { url: message.url }, close: () => closed++ };
    await worker.dispatch("notificationclick", { notification });
    expect(worker.opened).toEqual(["/search?q=is%3Aopen"]);
    worker.openWindow();
    await worker.dispatch("notificationclick", { notification });
    expect(worker.posted).toEqual([{ type: "open", path: "/search?q=is%3Aopen" }]);
    expect(closed).toBe(2);
    // Only an address in the app.
    await worker.dispatch("notificationclick", { notification: { data: { url: "https://evil.test/x" }, close: () => {} } });
    expect(worker.posted.at(-1)).toEqual({ type: "open", path: "/" });
  });
});

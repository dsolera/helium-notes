/// <reference lib="webworker" />
/**
 * The service worker (Requirements: 31): makes Markling installable and lets the installed app
 * open without a connection. See docs/decisions.md, "Installable app (PWA)".
 *
 * It keeps only the app itself (the shell page, its scripts and styles, the fonts), never
 * content: requests to /api go straight to the network and are never cached, so notes,
 * attachments and everything else from the data folder stay behind the session check.
 *
 * Served by the server as `/sw.js` (src/server/pwa.ts), which writes this function's source into
 * the script and calls it with the service worker's global scope, Markling's version and the
 * files to keep that the page does not name (the fonts, loaded by the code). So it must stay
 * self-contained: no imports, and nothing from outside the function body.
 */
export function serviceWorker(sw: ServiceWorkerGlobalScope, version: string, extraFiles: string[] = []): void {
  /** One cache per version: a new version starts afresh and the old cache is deleted. */
  const CACHE = `markling-${version}`;
  /** Every page address serves the same shell; it is kept under this key. */
  const SHELL = "/";
  /** How long to wait for a server that does not answer before using the copy kept. */
  const NETWORK_WAIT_MS = 5000;

  /** The app's own files: same origin, not the API, not the service worker or its manifest. */
  const isAppFile = (url: URL) =>
    url.origin === sw.location.origin &&
    !url.pathname.startsWith("/api/") &&
    url.pathname !== "/sw.js" &&
    url.pathname !== "/manifest.webmanifest";

  /**
   * The scripts a script imports before it runs (`import … from "/chunk-1.js"`, `import "./x.js"`):
   * the production build splits the code into chunks, and the page's script does not run
   * without them. Not `import("…")`, loaded later when used (the editor, code grammars).
   */
  const staticImports = (code: string, from: URL) =>
    [...code.matchAll(/(?:\bfrom|\bimport)\s*["']((?:\.{0,2}\/)[^"']+\.m?js)["']/g)].map((m) => new URL(m[1]!, from));

  // Keep the shell, the scripts and styles it loads with the scripts they import, and the fonts,
  // so the app opens offline even right after an update. Files loaded later (the editor, code
  // grammars) are kept when first used.
  sw.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE);
        const res = await fetch(SHELL, { cache: "no-cache" });
        if (!res.ok) throw new Error(`The app shell answered ${res.status}`);
        const html = await res.clone().text();
        await cache.put(SHELL, res);
        const queue: URL[] = [
          ...[...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => new URL(m[1]!, sw.location.href)),
          ...extraFiles.map((file) => new URL(file, sw.location.href)),
        ];
        const seen = new Set<string>([SHELL]);
        // One file at a time: a handful, and each script may name more.
        while (queue.length) {
          const url = queue.shift()!;
          const file = url.pathname + url.search;
          if (!isAppFile(url) || seen.has(file)) continue;
          seen.add(file);
          try {
            const res = await fetch(file, { cache: "no-cache" });
            if (!res.ok) continue;
            if (/\.m?js$/.test(url.pathname)) queue.push(...staticImports(await res.clone().text(), url));
            await cache.put(file, res);
          } catch {
            // Kept when first used instead.
          }
        }
        await sw.skipWaiting();
      })(),
    );
  });

  sw.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        for (const name of await caches.keys()) {
          if (name.startsWith("markling-") && name !== CACHE) await caches.delete(name);
        }
        await sw.clients.claim();
      })(),
    );
  });

  // Network first, so a device online always runs the latest version; the kept copy when the
  // server cannot be reached or does not answer in time.
  sw.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (!isAppFile(url)) return;
    const key = req.mode === "navigate" ? SHELL : req;

    const network = fetch(req);
    // Registered before anything reads the response, so the copy is taken first.
    const kept = network
      .then((res) => (res.ok && res.type === "basic" ? caches.open(CACHE).then((c) => c.put(key, res.clone())) : undefined))
      .catch(() => undefined);
    event.waitUntil(kept);

    event.respondWith(
      (async () => {
        let timer: number | undefined;
        const timeout = new Promise<undefined>((resolve) => (timer = sw.setTimeout(resolve, NETWORK_WAIT_MS)));
        try {
          const res = await Promise.race([network, timeout]);
          if (res) return res;
        } catch {
          // Offline: the copy kept, below.
        } finally {
          sw.clearTimeout(timer);
        }
        const cached = await caches.match(key, { cacheName: CACHE });
        // Nothing kept: wait for the network after all (and fail as the browser would).
        return cached ?? network;
      })(),
    );
  });
}

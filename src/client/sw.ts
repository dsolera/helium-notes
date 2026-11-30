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
 * the script and calls it with the service worker's global scope and Markling's version. So it
 * must stay self-contained: no imports, and nothing from outside the function body.
 */
export function serviceWorker(sw: ServiceWorkerGlobalScope, version: string): void {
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

  // Keep the shell, and the scripts and styles it loads, so the app opens offline even right
  // after an update. Files loaded later (the editor, code grammars) are kept when first used.
  sw.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE);
        const res = await fetch(SHELL, { cache: "no-cache" });
        if (!res.ok) throw new Error(`The app shell answered ${res.status}`);
        const html = await res.clone().text();
        await cache.put(SHELL, res);
        const files = new Set<string>();
        for (const match of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
          const url = new URL(match[1]!, sw.location.href);
          if (isAppFile(url) && url.pathname !== SHELL) files.add(url.pathname + url.search);
        }
        await Promise.allSettled([...files].map((file) => cache.add(file)));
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

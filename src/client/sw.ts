/// <reference lib="webworker" />
/**
 * The service worker (Requirements: 31): makes Helium Notes installable and lets the installed app
 * open without a connection, and shows the notifications of tasks due (Requirements: 21, push.ts).
 * See docs/decisions.md, "Installable app (PWA)" and "Notifications of tasks due".
 *
 * It keeps only the app itself (the shell page, its scripts and styles, the fonts), never
 * content: requests to /api go straight to the network and are never cached, so notes,
 * attachments and everything else from the data folder stay behind the session check.
 *
 * Served by the server as `/sw.js` (src/server/pwa.ts), which writes this function's source into
 * the script and calls it with the service worker's global scope, Helium Notes' version and the
 * files to keep that the page does not name (the default font, loaded by the code; another font
 * in use is kept when first loaded, then carried into each new version's cache). So it must stay
 * self-contained: no imports, and nothing from outside the function body.
 */
export function serviceWorker(sw: ServiceWorkerGlobalScope, version: string, extraFiles: string[] = []): void {
  /** One cache per version: a new version starts afresh and the old cache is deleted. */
  const CACHE = `helium-${version}`;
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
        // The fonts an earlier version kept (another font chosen in Settings): kept again, so the
        // app still opens offline in that font after an update, without keeping every font.
        for (const name of await caches.keys()) {
          if (!name.startsWith("helium-") || name === CACHE) continue;
          for (const old of await (await caches.open(name)).keys()) {
            const url = new URL(old.url);
            if (url.pathname.startsWith("/fonts/")) queue.push(url);
          }
        }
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
          if (name.startsWith("helium-") && name !== CACHE) await caches.delete(name);
        }
        await sw.clients.claim();
      })(),
    );
  });

  /** Where a share waits for the page (share.ts): the wipe clears it with every other cache. */
  const SHARE_CACHE = "share-inbox";

  /**
   * Something shared from another app (Requirements: 35; the manifest's share_target): its title,
   * text, link and files are kept in SHARE_CACHE, replacing an earlier share, and the page at
   * /share makes a note of them. Handled here rather than by the server so that it works offline
   * (the text becomes a note created offline) and needs nothing new on the server.
   */
  async function receiveShare(req: Request): Promise<Response> {
    try {
      const form = await req.formData();
      await caches.delete(SHARE_CACHE);
      const cache = await caches.open(SHARE_CACHE);
      const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && (f.size > 0 || Boolean(f.name)));
      const field = (name: string) => {
        const value = form.get(name);
        return typeof value === "string" ? value : "";
      };
      const meta = {
        title: field("title"),
        text: field("text"),
        url: field("url"),
        files: files.map((f, i) => ({ name: f.name, type: f.type, key: `/share-inbox/${i}` })),
      };
      for (const [i, file] of files.entries()) {
        await cache.put(`/share-inbox/${i}`, new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream" } }));
      }
      await cache.put("/share-inbox/meta", new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
    } catch {
      // Nothing kept: the page says nothing was received.
    }
    return Response.redirect(new URL("/share", sw.location.origin).href, 303);
  }

  // Network first, so a device online always runs the latest version; the kept copy when the
  // server cannot be reached or does not answer in time.
  sw.addEventListener("fetch", (event) => {
    const req = event.request;
    const url = new URL(req.url);
    if (req.method === "POST" && url.origin === sw.location.origin && url.pathname === "/share") {
      event.respondWith(receiveShare(req));
      return;
    }
    if (req.method !== "GET") return;
    if (!isAppFile(url)) return;
    const key = req.mode === "navigate" ? SHELL : req;

    const network = fetch(req);
    // Registered before anything reads the response, so the copy is taken first.
    const kept = network
      // Not the page in place of a script or style: a file the server no longer has must not be
      // kept as one, to be served again as corrupted content.
      .then((res) =>
        res.ok && res.type === "basic" && (key === SHELL || !/^text\/html/.test(res.headers.get("content-type") ?? ""))
          ? caches.open(CACHE).then((c) => c.put(key, res.clone()))
          : undefined,
      )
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

  /**
   * A notification from the server (push.ts): the daily one of tasks due (`DueMessage`), shown
   * under one tag, so a new one replaces the last, its count on the app's badge where the browser
   * has one; or a reminder of a task with a time (`ReminderMessage`), under a tag of its own, the
   * badge left as it is.
   */
  sw.addEventListener("push", (event) => {
    let message: { title: string; body: string; url: string; count?: number; tag?: string } = { title: "Helium Notes", body: "", url: "/" };
    try {
      message = { ...message, ...(event.data?.json() as Partial<typeof message>) };
    } catch {
      // Not JSON: the title alone.
    }
    event.waitUntil(
      (async () => {
        await sw.registration.showNotification(message.title, {
          body: message.body,
          tag: message.tag ?? "due",
          icon: "/api/icon/large",
          data: { url: message.url },
        });
        if (typeof message.count === "number" && "setAppBadge" in sw.navigator) {
          await (message.count ? sw.navigator.setAppBadge(message.count) : sw.navigator.clearAppBadge()).catch(() => undefined);
        }
      })(),
    );
  });

  /**
   * Tapping it opens its search (a reminder: its note at the task's line): in a window of the app
   * already open (the page navigates, main.ts, as for an in-app link, so an edit in progress is
   * saved first), or else in a new one.
   */
  sw.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL((event.notification.data as { url?: string } | null)?.url ?? "/", sw.location.origin);
    const path = url.origin === sw.location.origin ? url.pathname + url.search + url.hash : "/";
    event.waitUntil(
      (async () => {
        const [open] = await sw.clients.matchAll({ type: "window" });
        if (!open) return void (await sw.clients.openWindow(path));
        open.postMessage({ type: "open", path });
        await open.focus().catch(() => undefined);
      })(),
    );
  });

  /** The browser renewed the subscription: the server is told the new one (`PUT /api/push`). */
  sw.addEventListener("pushsubscriptionchange", (event) => {
    const change = event as ExtendableEvent & { oldSubscription?: PushSubscription | null; newSubscription?: PushSubscription | null };
    change.waitUntil(
      (async () => {
        const subscription =
          change.newSubscription ?? (change.oldSubscription ? await sw.registration.pushManager.subscribe(change.oldSubscription.options) : null);
        if (!subscription) return;
        await fetch("/api/push", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription) });
      })().catch(() => undefined),
    );
  });
}

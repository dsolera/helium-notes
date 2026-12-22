/**
 * A public demo (Requirements: 56; server/demo.ts): the server says so with the session's status
 * (`GET /api/auth/status`, `demo: true`). What it turns off is hidden here: the `demo` class on
 * the page hides everything marked `not-in-demo` (styles.css: the menu's Account and Log out,
 * the Settings rows and groups a demo has no use for), and the pages it has no use for open Home.
 * The server refuses them all anyway (403 `demo`).
 */
let demo = false;

export function setDemo(on: boolean): void {
  demo = on;
  document.documentElement.classList.toggle("demo", on);
}

export function isDemo(): boolean {
  return demo;
}

/**
 * A demo cannot be installed: a service worker kept from before (the same address used as a
 * normal Helium Notes) is removed, as its script is gone from the server.
 */
export function removeServiceWorkers(): void {
  void navigator.serviceWorker
    ?.getRegistrations()
    .then((registrations) => Promise.all(registrations.map((r) => r.unregister())))
    .catch(() => {});
}

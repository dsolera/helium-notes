import { api, errorMessage, setSessionEndedHandler } from "./api";
import { h } from "./dom";
import { homeView, loginView, passwordView, sessionsView, setupView, type ViewContext } from "./views";
import { wipeLocalData } from "./wipe";

const app = document.getElementById("app")!;

const routes: Record<string, (ctx: ViewContext) => Node> = {
  "/": homeView,
  "/sessions": sessionsView,
  "/password": passwordView,
};

const ctx: ViewContext = {
  restart: () => void start(),
  navigate(path) {
    if (path !== location.pathname) history.pushState(null, "", path);
    void start();
  },
};

function layout(content: Node, withNav: boolean): Node {
  const nav =
    withNav &&
    h(
      "nav",
      { class: "nav" },
      h("a", { href: "/", "data-nav": true }, "Notes"),
      h("a", { href: "/sessions", "data-nav": true }, "Sessions"),
      h("button", { type: "button", class: "link", onclick: logout }, "Log out"),
    );
  return h(
    "div",
    { class: "shell" },
    h("header", { class: "topbar" }, h("span", { class: "brand" }, "Markling"), nav),
    h("main", { class: "content" }, content),
  );
}

function render(content: Node, withNav: boolean): void {
  app.replaceChildren(layout(content, withNav));
}

function showRoute(): void {
  const view = routes[location.pathname] ?? homeView;
  render(view(ctx), true);
}

async function logout(): Promise<void> {
  try {
    await api("POST", "/api/auth/logout");
  } catch {
    // Logged out locally anyway.
  }
  await wipeLocalData();
  void start();
}

/** Whether an app screen (not setup or login) is shown. */
let signedIn = false;

/**
 * Asks the server whether this device still has a session, then shows the current route or the
 * setup/login screen. Run on start, on every navigation, when the app comes back to the
 * foreground and when the connection returns, so a session ended from another device is noticed
 * (and this device wiped) even on screens that make no other request.
 */
async function start(options: { onlyIfEnded?: boolean } = {}): Promise<void> {
  let state: string;
  try {
    ({ state } = await api<{ state: string }>("GET", "/api/auth/status"));
  } catch (err) {
    // Offline: keep what is on screen (and on the device); it is checked again once back online.
    if (options.onlyIfEnded) return;
    render(h("section", { class: "card narrow" }, h("h1", {}, "Markling"), h("p", {}, errorMessage(err))), false);
    return;
  }

  if (state === "authenticated") {
    if (!options.onlyIfEnded || !signedIn) {
      signedIn = true;
      showRoute();
    }
    return;
  }

  // No valid session on this device: make sure nothing from an ended session stays on it.
  signedIn = false;
  await wipeLocalData();
  render(state === "setup" ? setupView(ctx) : loginView(ctx), false);
}

setSessionEndedHandler(() => void start());

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void start({ onlyIfEnded: true });
});
window.addEventListener("online", () => void start({ onlyIfEnded: true }));

// In-app links: navigate without reloading the page.
document.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest?.("a[data-nav]");
  if (!(link instanceof HTMLAnchorElement) || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  ctx.navigate(link.pathname);
});

window.addEventListener("popstate", () => void start());

void start();

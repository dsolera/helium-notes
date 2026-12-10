/**
 * OAuth's consent page (`/oauth/authorize`; server/auth/oauth.ts): where an app that connects
 * with OAuth (a claude.ai connector) sends the user to be allowed. Shown once logged in (the
 * login screen comes first, at the same address). It names the app as it registered and, since
 * that name is the app's own claim, the address it will return to; the user chooses read only
 * or read and write, enters the password again, and allows or refuses. Either way the browser
 * goes back to the app. A request that cannot be trusted (an app or address not registered) is
 * shown as an error and never sent back.
 */
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { passwordInput, revealablePasswordField, usernameHint, type View } from "./views";

export const AUTHORIZE_PAGE = "/oauth/authorize";

/** The authorization request's parameters, as the app put them in the address. */
function requestParams(): Record<string, string> {
  const params: Record<string, string> = {};
  for (const key of ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "scope", "resource"]) {
    const value = new URLSearchParams(location.search).get(key);
    if (value !== null) params[key] = value;
  }
  return params;
}

export function oauthView(): View {
  const request = requestParams();
  const body = h("div", {}, h("p", { class: "muted" }, "Loading…"));
  const content = h("section", { class: "card narrow oauth-consent" }, body);

  void api<{ client: string; redirectHost: string; scope: "read" | "write" }>("GET", `/api/oauth/request?${new URLSearchParams(request)}`).then(
    ({ client, redirectHost, scope }) => body.replaceChildren(consentForm(request, client, redirectHost, scope)),
    (err) => {
      const message =
        err instanceof ApiError && err.code === "mcp_off"
          ? "Agent access is off. Turn on the MCP server in Settings → Agents and API access, then connect the app again."
          : err instanceof ApiError && typeof err.data.message === "string"
            ? err.data.message
            : errorMessage(err);
      body.replaceChildren(h("p", { class: "error", role: "alert" }, message), h("p", {}, h("a", { href: "/", "data-nav": true }, "Back to Markling")));
    },
  );
  return { title: "Connect an app", content };
}

function consentForm(request: Record<string, string>, client: string, redirectHost: string, asked: "read" | "write"): HTMLFormElement {
  const scope = h("select", { name: "scope" }, h("option", { value: "read" }, "Read only"), h("option", { value: "write" }, "Read and write"));
  scope.value = asked;
  const password = passwordInput("current", "current-password");
  const error = h("p", { class: "error", role: "alert" });
  const allow = h("button", { type: "submit", class: "primary" }, "Allow");
  const deny = h("button", { type: "button" }, "Deny");

  async function answer(allowIt: boolean): Promise<void> {
    error.textContent = "";
    allow.disabled = deny.disabled = true;
    try {
      const { redirect } = await api<{ redirect: string }>("POST", "/api/oauth/authorize", {
        request,
        allow: allowIt,
        scope: scope.value,
        password: password.value,
      });
      location.assign(redirect);
    } catch (err) {
      error.textContent = errorMessage(err);
      allow.disabled = deny.disabled = false;
      if (err instanceof ApiError && err.code === "wrong_password") password.select();
    }
  }

  deny.addEventListener("click", () => void answer(false));
  const form = h(
    "form",
    { class: "form" },
    h("p", {}, h("strong", {}, client), " asks to use your notes through Markling's MCP server. You will then go back to ", h("strong", {}, redirectHost), "."),
    h("p", { class: "muted" }, "Allow it only if you just connected this app yourself. It can be revoked any time in Account → Agents and API access."),
    h("label", { class: "field" }, h("span", {}, "Access"), scope),
    usernameHint(),
    revealablePasswordField("Your password", password),
    error,
    h("div", { class: "dialog-actions" }, deny, allow),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void answer(true);
  });
  queueMicrotask(() => password.focus());
  return form;
}

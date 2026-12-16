/**
 * The Agents and API access group of the Account page (Requirements: 42): the access tokens, each with
 * what it may do, where it works and when it was last used, revoked with a tap; and New… to make
 * one, whose secret is shown once. Tokens are made only for what is turned on in Settings (the
 * MCP server, the REST API); while both are off the group says so, and still lists the tokens
 * so they can be revoked.
 */
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { group, note, row } from "./rows";
import { showToast } from "./toast";
import { formatDate, passwordInput, revealablePasswordField, usernameHint } from "./views";

type TokenInterface = "mcp" | "rest";

/** `GET /api/tokens` (server/auth/token-routes.ts). */
interface TokenInfo {
  id: string;
  name: string;
  scope: "read" | "write";
  interfaces: TokenInterface[];
  issued: "manual" | "oauth";
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
  lastIp: string | null;
}

/** An app allowed through OAuth (`GET /api/oauth/grants`, server/auth/oauth-store.ts). */
interface Grant {
  id: string;
  clientName: string;
  redirectHost: string;
  scope: "read" | "write";
  interfaces: TokenInterface[];
  createdAt: number;
  lastUsedAt: number | null;
  lastIp: string | null;
  expiresAt: number;
}

interface TokenList {
  tokens: TokenInfo[];
  enabled: Record<TokenInterface, boolean>;
}

const INTERFACE_NAMES: Record<TokenInterface, string> = { mcp: "MCP server", rest: "REST API" };

/** The expiries offered when making a token, in days; null for never. */
const EXPIRIES: [string, number | null][] = [
  ["30 days", 30],
  ["90 days", 90],
  ["1 year", 365],
  ["Never", null],
];

export function tokensSection(): HTMLElement {
  const rows = h("div", { class: "settings-rows" }, row("Tokens", note("Loading…")));
  const message = h("p", { class: "error", role: "alert" });
  const create = h("button", { type: "button", class: "small-button", hidden: true }, "New…");
  let enabled: Record<TokenInterface, boolean> = { mcp: false, rest: false };

  async function load(): Promise<void> {
    try {
      const [list, { grants }] = await Promise.all([api<TokenList>("GET", "/api/tokens"), api<{ grants: Grant[] }>("GET", "/api/oauth/grants")]);
      enabled = list.enabled;
      const on = enabled.mcp || enabled.rest;
      create.hidden = !on;
      const off = !on
        ? [
            row(
              "Turned off",
              note(
                "Turn on the MCP server or the REST API in ",
                h("a", { href: "/settings/config", "data-nav": true }, "Settings"),
                ", then make a token here for each agent or script.",
              ),
            ),
          ]
        : [];
      const none = on && !list.tokens.length && !grants.length ? [row("No tokens", note("Make one for each agent or script, with New…."))] : [];
      rows.replaceChildren(...off, ...none, ...grants.map(grantRow), ...list.tokens.map(tokenRow));
      message.textContent = "";
    } catch (err) {
      message.textContent = errorMessage(err);
    }
  }

  /** An app connected through OAuth: it renews its own access; Revoke ends it at once. */
  function grantRow(g: Grant): HTMLElement {
    const revoke = h("button", { type: "button", class: "small-button danger" }, "Revoke");
    revoke.addEventListener("click", async () => {
      if (!confirm(`Disconnect "${g.clientName}"? It can no longer reach your notes until it is connected again.`)) return;
      revoke.disabled = true;
      try {
        await api("DELETE", `/api/oauth/grants/${encodeURIComponent(g.id)}`);
        showToast("App disconnected.");
        await load();
      } catch (err) {
        message.textContent = errorMessage(err);
        revoke.disabled = false;
      }
    });
    const where = g.interfaces.map((i) => INTERFACE_NAMES[i]).join(" and ");
    const used = g.lastUsedAt === null ? "never used" : `last used ${formatDate(g.lastUsedAt)}${g.lastIp ? ` from ${g.lastIp}` : ""}`;
    return row(
      [g.clientName, h("span", { class: "badge" }, g.scope === "write" ? "Read and write" : "Read only")],
      note(`Connected app (${g.redirectHost}), ${where}. Connected ${formatDate(g.createdAt)}, ${used}; ends ${formatDate(g.expiresAt)} unless used before.`),
      revoke,
    );
  }

  function tokenRow(t: TokenInfo): HTMLElement {
    const revoke = h("button", { type: "button", class: "small-button danger" }, "Revoke");
    revoke.addEventListener("click", async () => {
      if (!confirm(`Revoke the token "${t.name}"? Whatever uses it can no longer reach your notes.`)) return;
      revoke.disabled = true;
      try {
        await api("DELETE", `/api/tokens/${encodeURIComponent(t.id)}`);
        showToast("Token revoked.");
        await load();
      } catch (err) {
        message.textContent = errorMessage(err);
        revoke.disabled = false;
      }
    });
    const where = t.interfaces.map((i) => INTERFACE_NAMES[i]).join(" and ");
    const used = t.lastUsedAt === null ? "never used" : `last used ${formatDate(t.lastUsedAt)}${t.lastIp ? ` from ${t.lastIp}` : ""}`;
    const expires = t.expiresAt === null ? "never expires" : `expires ${formatDate(t.expiresAt)}`;
    return row(
      [t.name, h("span", { class: "badge" }, t.scope === "write" ? "Read and write" : "Read only")],
      note(`${where}. Made ${formatDate(t.createdAt)}, ${used}; ${expires}.`),
      revoke,
    );
  }

  create.addEventListener("click", () => showNewTokenDialog(enabled, () => void load()));

  void load();
  const section = group("Agents and API access", [], create);
  section.querySelector(".settings-rows")!.replaceWith(rows);
  section.append(message);
  return section;
}

/**
 * New token: its name, read only or read and write, where it works, its expiry and the password,
 * asked again; then its secret, once.
 */
function showNewTokenDialog(enabled: Record<TokenInterface, boolean>, done: () => void): void {
  if (document.querySelector(".token-dialog")) return;
  const name = h("input", { type: "text", name: "name", required: true, maxlength: 100, autocomplete: "off", placeholder: "Claude Code on the laptop" });
  const scope = h(
    "select",
    { name: "scope" },
    h("option", { value: "read" }, "Read only"),
    h("option", { value: "write" }, "Read and write"),
  );
  const expiry = h("select", { name: "expiry" }, ...EXPIRIES.map(([label, days]) => h("option", { value: String(days) }, label)));
  expiry.value = "90";
  const boxes = (["mcp", "rest"] as const)
    .filter((i) => enabled[i])
    .map((i, n) => ({ iface: i, box: h("input", { type: "checkbox", checked: n === 0 }) }));
  const password = passwordInput("current", "current-password");
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, "Make token");
  const form = h(
    "form",
    { class: "form" },
    dialogHead("token-title", "New token", () => dialog.close()),
    h("label", { class: "field" }, h("span", {}, "Name"), name),
    h("label", { class: "field" }, h("span", {}, "Access"), scope),
    boxes.length > 1 &&
      h(
        "div",
        { class: "dialog-files", role: "group", "aria-label": "Works with" },
        h("p", { class: "muted" }, "Works with"),
        ...boxes.map(({ iface, box }) => h("label", { class: "dialog-check" }, box, h("span", {}, INTERFACE_NAMES[iface]))),
      ),
    h("label", { class: "field" }, h("span", {}, "Expires after"), expiry),
    usernameHint(),
    revealablePasswordField("Your password", password),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit),
  );
  const dialog = h("dialog", { class: "dialog token-dialog", "aria-labelledby": "token-title" }, form);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    const interfaces = boxes.filter((b) => b.box.checked).map((b) => b.iface);
    if (!interfaces.length) return void (error.textContent = "Choose where it works.");
    submit.disabled = true;
    try {
      const { token } = await api<{ token: string }>("POST", "/api/tokens", {
        name: name.value.trim(),
        scope: scope.value,
        interfaces,
        expiresInDays: expiry.value === "null" ? null : Number(expiry.value),
        password: password.value,
      });
      done();
      showSecret(token);
    } catch (err) {
      error.textContent = errorMessage(err);
      submit.disabled = false;
      if (err instanceof ApiError && err.code === "wrong_password") password.select();
    }
  });

  /** The token itself, once: to copy now, as it is never shown again. */
  function showSecret(token: string): void {
    const field = h("input", { type: "text", readonly: true, value: token, class: "token-secret", "aria-label": "Token", spellcheck: "false" });
    const copy = h("button", { type: "button" }, "Copy");
    copy.addEventListener("click", async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(token);
        showToast("Token copied.");
      } catch {
        // No clipboard access (plain HTTP): the token is selected, to copy by hand.
      }
    });
    form.replaceChildren(
      dialogHead("token-title", "Copy the token now", () => dialog.close()),
      h(
        "p",
        {},
        "It is not shown again. The agent or script sends it in the header ",
        h("code", {}, "Authorization: Bearer <token>"),
        ". Revoke it here when it is no longer needed.",
      ),
      h("div", { class: "field" }, field),
      h("div", { class: "dialog-actions" }, copy, h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, "Done")),
    );
    field.focus();
    field.select();
  }

  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  name.focus();
}

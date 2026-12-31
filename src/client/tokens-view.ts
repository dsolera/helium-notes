/**
 * The Agents and API access group of the Account page (Requirements: 42): the access tokens, each with
 * what it may do, where it works and when it was last used, revoked with a tap; and New… to make
 * one, whose secret is shown once. Tokens are made only for what is turned on in Settings (the
 * MCP server, the REST API); while both are off the group says so, and still lists the tokens
 * so they can be revoked.
 */
import { joinList, t, tNodes } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { settingLink } from "./setting-link";
import { identityField } from "./identity";
import { group, note, row } from "./rows";
import { showToast } from "./toast";
import { whenText } from "./views";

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

const INTERFACE_NAMES: Record<TokenInterface, () => string> = { mcp: () => t("config.mcpEnabled.label"), rest: () => t("config.restEnabled.label") };

/** Where a token or an app works: `MCP server and REST API`. */
const whereNames = (interfaces: TokenInterface[]) => joinList(interfaces.map((i) => INTERFACE_NAMES[i]()));

/** The expiries offered when making a token, in days; null for never. */
const EXPIRIES: [() => string, number | null][] = [
  [() => t("tokens.days", { count: 30 }), 30],
  [() => t("tokens.days", { count: 90 }), 90],
  [() => t("tokens.years", { count: 1 }), 365],
  [() => t("tokens.never"), null],
];

/** When a token or an app was last used, and from where. */
function lastUsed(at: number | null, ip: string | null | undefined): string {
  if (at === null) return t("tokens.neverUsed");
  return ip ? t("tokens.lastUsedFrom", { when: whenText(at), ip }) : t("tokens.lastUsed", { when: whenText(at) });
}

export function tokensSection(): HTMLElement {
  const rows = h("div", { class: "settings-rows" }, row(t("tokens.tokens"), note(t("common.loading"))));
  const message = h("p", { class: "error", role: "alert" });
  const create = h("button", { type: "button", class: "small-button", hidden: true }, t("tokens.new"));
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
              t("tokens.turnedOff"),
              note(...tNodes("tokens.turnOn", { settings: settingLink("mcp.enabled") })),
            ),
          ]
        : [];
      const none = on && !list.tokens.length && !grants.length ? [row(t("tokens.none"), note(t("tokens.noneHint")))] : [];
      rows.replaceChildren(...off, ...none, ...grants.map(grantRow), ...list.tokens.map(tokenRow));
      message.textContent = "";
    } catch (err) {
      message.textContent = errorMessage(err);
    }
  }

  /** An app connected through OAuth: it renews its own access; Revoke ends it at once. */
  function grantRow(g: Grant): HTMLElement {
    const revoke = h("button", { type: "button", class: "small-button danger" }, t("tokens.revoke"));
    revoke.addEventListener("click", async () => {
      if (!confirm(t("tokens.disconnectQuestion", { app: g.clientName }))) return;
      revoke.disabled = true;
      try {
        await api("DELETE", `/api/oauth/grants/${encodeURIComponent(g.id)}`);
        showToast(t("tokens.disconnected"));
        await load();
      } catch (err) {
        message.textContent = errorMessage(err);
        revoke.disabled = false;
      }
    });
    return row(
      [g.clientName, h("span", { class: "badge" }, g.scope === "write" ? t("tokens.readWrite") : t("tokens.readOnly"))],
      note(
        t("tokens.appNote", {
          host: g.redirectHost,
          where: whereNames(g.interfaces),
          connected: whenText(g.createdAt),
          used: lastUsed(g.lastUsedAt, g.lastIp),
          ends: whenText(g.expiresAt),
        }),
      ),
      revoke,
    );
  }

  function tokenRow(token: TokenInfo): HTMLElement {
    const revoke = h("button", { type: "button", class: "small-button danger" }, t("tokens.revoke"));
    revoke.addEventListener("click", async () => {
      if (!confirm(t("tokens.revokeQuestion", { name: token.name }))) return;
      revoke.disabled = true;
      try {
        await api("DELETE", `/api/tokens/${encodeURIComponent(token.id)}`);
        showToast(t("tokens.revoked"));
        await load();
      } catch (err) {
        message.textContent = errorMessage(err);
        revoke.disabled = false;
      }
    });
    const expires = token.expiresAt === null ? t("tokens.neverExpires") : t("tokens.expires", { when: whenText(token.expiresAt) });
    return row(
      [token.name, h("span", { class: "badge" }, token.scope === "write" ? t("tokens.readWrite") : t("tokens.readOnly"))],
      note(t("tokens.tokenNote", { where: whereNames(token.interfaces), made: whenText(token.createdAt), used: lastUsed(token.lastUsedAt, token.lastIp), expires })),
      revoke,
    );
  }

  create.addEventListener("click", () => showNewTokenDialog(enabled, () => void load()));

  void load();
  const section = group(t("settings.groupAgents"), [], create);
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
  const name = h("input", { type: "text", name: "name", required: true, maxlength: 100, autocomplete: "off", placeholder: t("tokens.namePlaceholder") });
  const scope = h(
    "select",
    { name: "scope" },
    h("option", { value: "read" }, t("tokens.readOnly")),
    h("option", { value: "write" }, t("tokens.readWrite")),
  );
  const expiry = h("select", { name: "expiry" }, ...EXPIRIES.map(([label, days]) => h("option", { value: String(days) }, label())));
  expiry.value = "90";
  const boxes = (["mcp", "rest"] as const)
    .filter((i) => enabled[i])
    .map((i, n) => ({ iface: i, box: h("input", { type: "checkbox", checked: n === 0 }) }));
  const identity = identityField();
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, t("tokens.make"));
  const form = h(
    "form",
    { class: "form" },
    dialogHead("token-title", t("tokens.newTitle"), () => dialog.close()),
    h("label", { class: "field" }, h("span", {}, t("rename.name")), name),
    h("label", { class: "field" }, h("span", {}, t("tokens.access")), scope),
    boxes.length > 1 &&
      h(
        "div",
        { class: "dialog-files", role: "group", "aria-label": t("tokens.worksWith") },
        h("p", { class: "muted" }, t("tokens.worksWith")),
        ...boxes.map(({ iface, box }) => h("label", { class: "dialog-check" }, box, h("span", {}, INTERFACE_NAMES[iface]()))),
      ),
    h("label", { class: "field" }, h("span", {}, t("tokens.expiresAfter")), expiry),
    identity.element,
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
  );
  const dialog = h("dialog", { class: "dialog token-dialog", "aria-labelledby": "token-title" }, form);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    const interfaces = boxes.filter((b) => b.box.checked).map((b) => b.iface);
    if (!interfaces.length) return void (error.textContent = t("tokens.chooseWhere"));
    submit.disabled = true;
    try {
      const { token } = await api<{ token: string }>("POST", "/api/tokens", {
        name: name.value.trim(),
        scope: scope.value,
        interfaces,
        expiresInDays: expiry.value === "null" ? null : Number(expiry.value),
        ...identity.body(),
      });
      done();
      showSecret(token);
    } catch (err) {
      // Turned off meanwhile, on another device or by hand.
      if (err instanceof ApiError && err.code === "interface_off") {
        error.replaceChildren(...tNodes("error.interfaceOff", { settings: settingLink(err.data.interface === "rest" ? "rest.enabled" : "mcp.enabled") }));
      } else error.textContent = errorMessage(err);
      submit.disabled = false;
      identity.failed(err);
    }
  });

  /** The token itself, once: to copy now, as it is never shown again. */
  function showSecret(token: string): void {
    const field = h("input", { type: "text", readonly: true, value: token, class: "token-secret", "aria-label": t("tokens.token"), spellcheck: "false" });
    const copy = h("button", { type: "button" }, t("tokens.copy"));
    copy.addEventListener("click", async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(token);
        showToast(t("tokens.copied"));
      } catch {
        // No clipboard access (plain HTTP): the token is selected, to copy by hand.
      }
    });
    form.replaceChildren(
      dialogHead("token-title", t("tokens.copyNow"), () => dialog.close()),
      h("p", {}, ...tNodes("tokens.copyNowText", { header: h("code", {}, "Authorization: Bearer <token>") })),
      h("div", { class: "field" }, field),
      h("div", { class: "dialog-actions" }, copy, h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, t("note.done"))),
    );
    field.focus();
    field.select();
  }

  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  name.focus();
}

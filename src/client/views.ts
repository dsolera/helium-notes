import { currentLanguage, t, tNodes } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { field, h } from "./dom";
import { showToast } from "./toast";
import { icon } from "./header";
import { formatDate, formatSize } from "../shared/format";
import { group, linkRow, note, row } from "./rows";
import { STORAGE_PAGE, type StorageUsage } from "./storage-view";
import { settingsFind } from "./settings-find";
import { tokensSection } from "./tokens-view";
import { type CodeField, codeField, isTwoFactor, setTwoFactor } from "./identity";
import { twoFactorRow } from "./two-factor";

/** A screen: its title, shown in the header, and its content. */
export interface View {
  title: string;
  content: Node;
  /** Buttons for this screen in the top bar. */
  actions?: Node[];
  /** Makes the title in the top bar a button (a note's name: rename it), with this tooltip. */
  onTitle?: { label: string; run: () => void };
  /** Called before the screen is replaced (navigation): save what is pending. */
  dispose?: () => void;
  /** Called when the app is hidden or closed: save what is pending now. */
  onHide?: () => void;
  /** The `e` shortcut: starts editing (a note in view mode). */
  edit?: () => void;
  /** Whether it must not be replaced by itself (a note being edited, offline when the server comes back). */
  busy?: () => boolean;
  /** The browser's Back or Forward: true when it was a step within this screen (in or out of the editor). */
  onPop?: () => boolean;
}

export interface ViewContext {
  /** Re-checks the session state and shows the matching screen. */
  restart: () => void;
  navigate: (path: string) => void;
  /** Goes back to the page before, when the app opened this one; to Home otherwise. */
  back: () => void;
}

interface SessionInfo {
  id: string;
  device: string;
  createdAt: number;
  lastUsedAt: number;
  /** The address of its latest request, as the server saw it; null when not known yet. */
  lastIp: string | null;
  /** Gets the notifications of tasks due. */
  notifications: boolean;
  current: boolean;
}

/** Whether Helium Notes runs as the installed PWA, shown on the Account page. */
export function isInstalled(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches;
}

export function passwordInput(name: string, autocomplete: string): HTMLInputElement {
  return h("input", { type: "password", name, autocomplete, required: true });
}

const EYE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';

/**
 * A password field with a button at its end that shows the password as text, and hides it again.
 * The button never takes the focus, so the caret (and a phone's keyboard) stays in the field.
 * The password is hidden again on submit, so password managers see a password field.
 */
export function revealablePasswordField(label: string, input: HTMLInputElement): HTMLElement {
  input.id ||= `password-${input.name}`;
  const button = h("button", { type: "button", class: "icon-only password-toggle", "aria-label": t("password.show"), title: t("password.show"), "aria-pressed": "false" });
  const show = (visible: boolean) => {
    input.type = visible ? "text" : "password";
    const name = visible ? t("password.hide") : t("password.show");
    button.setAttribute("aria-label", name);
    button.title = name;
    button.setAttribute("aria-pressed", String(visible));
    button.replaceChildren(icon(visible ? EYE_OFF_ICON : EYE_ICON));
  };
  show(false);
  button.addEventListener("pointerdown", (e) => e.preventDefault());
  button.addEventListener("click", () => {
    show(input.type === "password");
    input.focus();
  });
  input.addEventListener("invalid", () => show(false));
  queueMicrotask(() => input.form?.addEventListener("submit", () => show(false)));
  return h("div", { class: "field" }, h("label", { for: input.id }, label), h("div", { class: "password-input" }, input, button));
}

/** A form with an error line, which disables itself while submitting. */
function form(
  submitLabel: string,
  children: Node[],
  onSubmit: (data: FormData) => Promise<string | void>,
): HTMLFormElement {
  const error = h("p", { class: "error", role: "alert" });
  const notice = h("p", { class: "notice", role: "status" });
  const button = h("button", { type: "submit", class: "primary" }, submitLabel);
  const el = h("form", { class: "form" }, ...children, error, notice, button);
  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    notice.textContent = "";
    button.disabled = true;
    try {
      const message = await onSubmit(new FormData(el));
      if (message) notice.textContent = message;
    } catch (err) {
      error.textContent = err instanceof Error && err.name === "FormError" ? err.message : errorMessage(err);
    } finally {
      button.disabled = false;
    }
  });
  return el;
}

function formError(message: string): Error {
  const err = new Error(message);
  err.name = "FormError";
  return err;
}

function value(data: FormData, name: string): string {
  const v = data.get(name);
  return typeof v === "string" ? v : "";
}

/** Hidden username so password managers save and fill the password correctly. */
export function usernameHint(): HTMLInputElement {
  return h("input", { type: "text", name: "username", autocomplete: "username", value: "helium", hidden: true });
}

export function setupView(ctx: ViewContext): View {
  const code = h("input", {
    type: "text",
    name: "code",
    autocomplete: "one-time-code",
    autocapitalize: "characters",
    spellcheck: "false",
    required: true,
  });
  const content = h(
    "section",
    { class: "card narrow" },
    h(
      "p",
      {},
      ...tNodes("setup.intro", { command: h("code", {}, "docker logs helium-notes") }),
    ),
    form(
      t("setup.submit"),
      [
        usernameHint(),
        field(t("setup.code"), code),
        revealablePasswordField(t("password.new"), passwordInput("password", "new-password")),
        revealablePasswordField(t("password.repeat"), passwordInput("repeat", "new-password")),
      ],
      async (data) => {
        if (value(data, "password") !== value(data, "repeat")) throw formError(t("password.noMatch"));
        await api("POST", "/api/auth/setup", {
          code: value(data, "code"),
          password: value(data, "password"),
          installed: isInstalled(),
        });
        ctx.restart();
      },
    ),
  );
  return { title: t("setup.title"), content };
}

export function loginView(ctx: ViewContext): View {
  const password = passwordInput("password", "current-password");
  password.id = "login-password";
  password.autofocus = true;
  // With two-factor login on, the server asks for a code once the password is right (it says so
  // to no one else): the field appears under it, and both are sent together.
  const second = h("div", {});
  let code: CodeField | null = null;
  const content = h(
    "section",
    { class: "card narrow" },
    form(t("login.submit"), [usernameHint(), revealablePasswordField(t("password.password"), password), second], async (data) => {
      try {
        await api("POST", "/api/auth/login", { password: value(data, "password"), installed: isInstalled(), ...(code ? { code: code.input.value } : {}) });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        if (err.code === "code_required" && !code) {
          code = codeField();
          second.replaceChildren(code.element);
          code.input.focus();
          return;
        }
        if (err.code === "wrong_code" || err.code === "code_used") code?.input.select();
        throw err;
      }
      ctx.restart();
    }),
  );
  return { title: t("login.submit"), content };
}

/** The row opening the Storage page, with the space used in all, once measured. */
function storageRow(): HTMLElement {
  const total = h("span", { class: "settings-value" });
  void api<StorageUsage>("GET", "/api/storage").then(
    (u) => (total.textContent = formatSize(u.notes.bytes + u.attachments.bytes + u.history.bytes + u.bin.bytes + u.other.bytes)),
    () => {},
  );
  return linkRow(STORAGE_PAGE, t("storage.title"), note(t("account.storageHint")), total);
}

export interface NoteEntry {
  path: string;
  modified: number;
}

/**
 * The Account page (Requirements: 39, 40), from Account in the menu, next to Log out, in the rows
 * of the Settings page (rows.ts): the devices logged in, each of which can be ended (a lost phone),
 * saying which get notifications (turned on in Settings), then the password, changed in a dialog,
 * and a link to the Storage page (storage-view.ts: space used, download, import), with the total.
 */
export function accountView(ctx: ViewContext): View {
  const devices = h("div", { class: "settings-rows" }, row(t("account.devices"), note(t("common.loading"))));
  const message = h("p", { class: "error", role: "alert" });
  const endOthers = h("button", { type: "button", class: "small-button danger", hidden: true }, t("account.endOthers"));

  async function load(): Promise<void> {
    try {
      const { sessions } = await api<{ sessions: SessionInfo[] }>("GET", "/api/sessions");
      devices.replaceChildren(...sessions.map(sessionRow));
      endOthers.hidden = sessions.length < 2;
    } catch (err) {
      message.textContent = errorMessage(err);
    }
  }

  /**
   * A device in the list. Other devices have End; this one has no button: Log out, in the menu,
   * is how to leave it.
   */
  function sessionRow(s: SessionInfo): HTMLElement {
    const end = !s.current && h("button", { type: "button", class: "small-button danger" }, t("account.end"));
    if (end)
      end.addEventListener("click", async () => {
        if (!confirm(t("account.endQuestion", { device: s.device }))) return;
        end.disabled = true;
        try {
          await api("DELETE", `/api/sessions/${encodeURIComponent(s.id)}`);
          await load();
        } catch (err) {
          message.textContent = errorMessage(err);
          end.disabled = false;
        }
      });
    const used = s.current ? t("account.inUse") : t("tokens.lastUsed", { when: whenText(s.lastUsedAt) });
    const where = s.lastIp ? t("account.usedFrom", { used, ip: s.lastIp }) : used;
    return row(
      [s.device, s.current && h("span", { class: "badge" }, t("account.thisDevice"))],
      note(
        s.notifications
          ? t("account.sessionNotified", { when: whenText(s.createdAt), used: where })
          : t("account.session", { when: whenText(s.createdAt), used: where }),
      ),
      end,
    );
  }

  endOthers.addEventListener("click", async () => {
    if (!confirm(t("account.endOthersQuestion"))) return;
    endOthers.disabled = true;
    try {
      const { ended } = await api<{ ended: number }>("POST", "/api/sessions/end-others");
      message.textContent = "";
      showToast(t("account.ended", { count: ended }));
      await load();
    } catch (err) {
      message.textContent = errorMessage(err);
    } finally {
      endOthers.disabled = false;
    }
  });

  const changePassword = h("button", { type: "button", class: "small-button" }, t("account.change"));
  changePassword.addEventListener("click", () =>
    showPasswordDialog((ended, revoked) => {
      showToast([t("password.changed"), t("password.othersEnded", { count: ended }), revoked ? t("password.accessRevoked", { count: revoked }) : ""].filter(Boolean).join(" "));
      void load();
    }),
  );

  const devicesGroup = group(t("account.devices"), [], endOthers);
  devicesGroup.querySelector(".settings-rows")!.replaceWith(devices);
  /** With its id for finding it (settings-index.ts). */
  const found = (id: string, el: HTMLElement) => {
    el.dataset.setting = id;
    return el;
  };
  const content = h(
    "div",
    { class: "settings account" },
    h("p", { class: "settings-intro" }, t("account.intro")),
    message,
    found("devices", devicesGroup),
    group(t("account.login"), [
      found("password", row(t("password.password"), note(t("account.passwordHint")), changePassword)),
      found("two-factor", twoFactorRow()),
    ]),
    found("tokens", tokensSection()),
    group(t("account.data"), [found("storage", storageRow())]),
  );
  const find = settingsFind("account", content);
  // Once the devices are listed, above the rest: what is shown then stays where it is.
  void load().then(find.ready);
  return { title: t("menu.account"), content, actions: find.actions, onPop: find.onPop, dispose: find.dispose };
}

/**
 * Change password, in a dialog over the Account page; `done` gets how many other devices were
 * logged out, and how many access tokens and connected apps were revoked (the checkbox, on by
 * default: a password changed for fear of a break-in should also end access given meanwhile).
 * With two-factor login on, it asks for a code as well as the current password.
 */
function showPasswordDialog(done: (ended: number, revoked: number) => void): void {
  if (document.querySelector(".password-dialog")) return;
  const current = passwordInput("current", "current-password");
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, t("password.change"));
  const revoke = h("input", { type: "checkbox", checked: true });
  const second = h("div", {});
  let code: CodeField | null = null;
  const askCode = () => {
    code = codeField();
    second.replaceChildren(code.element);
  };
  if (isTwoFactor()) askCode();
  const form = h(
    "form",
    { class: "form" },
    dialogHead("password-title", t("password.changeTitle"), () => dialog.close()),
    usernameHint(),
    revealablePasswordField(t("password.current"), current),
    second,
    revealablePasswordField(t("password.new"), passwordInput("password", "new-password")),
    revealablePasswordField(t("password.repeatNew"), passwordInput("repeat", "new-password")),
    h("label", { class: "dialog-check" }, revoke, h("span", {}, t("password.revokeAll"))),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
  );
  const dialog = h("dialog", { class: "dialog password-dialog", "aria-labelledby": "password-title" }, form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    error.textContent = "";
    if (value(data, "password") !== value(data, "repeat")) return void (error.textContent = t("password.newNoMatch"));
    submit.disabled = true;
    try {
      const { ended, revoked } = await api<{ ended: number; revoked: number }>("POST", "/api/auth/password", {
        current: value(data, "current"),
        password: value(data, "password"),
        revokeAccess: revoke.checked,
        ...(code ? { code: code.input.value } : {}),
      });
      dialog.close();
      done(ended, revoked);
    } catch (err) {
      error.textContent = errorMessage(err);
      if (err instanceof ApiError && err.code === "code_required" && !code) {
        // Turned on from another device since this page was opened.
        setTwoFactor(true);
        askCode();
        code!.input.focus();
      } else if (err instanceof ApiError && (err.code === "wrong_code" || err.code === "code_used")) code?.input.select();
      submit.disabled = false;
    }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  current.focus();
}


/** When something happened or ends, for devices and tokens: in words within a day, else the date and time (shared/format.ts). */
export function whenText(ms: number): string {
  const relative = new Intl.RelativeTimeFormat(currentLanguage(), { numeric: "auto" });
  const minutes = Math.round((ms - Date.now()) / 60_000);
  // Not Intl's "this minute", which reads oddly in most languages ("questo minuto").
  if (minutes === 0) return ms > Date.now() ? relative.format(1, "minute") : t("when.justNow");
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return formatDate(ms, { time: "minutes" });
}

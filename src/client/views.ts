import { dialogHead } from "./dialog-head";
import { api, errorMessage } from "./api";
import { field, h } from "./dom";
import { showToast } from "./toast";
import { icon } from "./header";
import { formatSize } from "./attachments-view";
import { importRow } from "./import-view";
import { readCookie, writeCookie } from "./device-cookie";
import { group, note, row } from "./rows";
import { tokensSection } from "./tokens-view";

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
}

export interface ViewContext {
  /** Re-checks the session state and shows the matching screen. */
  restart: () => void;
  navigate: (path: string) => void;
  /** Goes back to the page before, when the app opened this one; to Home otherwise. */
  back: () => void;
}

interface StoragePart {
  bytes: number;
  files: number;
}

/** `GET /api/storage` (server/usage.ts). */
interface StorageUsage {
  notes: StoragePart;
  attachments: StoragePart;
  history: StoragePart;
  bin: StoragePart;
  other: StoragePart;
}

/** The cookie remembering what this device adds to the download: `history`, `bin`, both comma-separated. */
const EXPORT_COOKIE = "markling-export";

/**
 * The Storage group of the Account page: the space used in the data folder, split between notes,
 * attachments and the rest, measured after the page shows (a walk of the whole folder), and the
 * data folder to download as a ZIP file (server/export.ts), and notes to import from one
 * (import-view.ts).
 */
function storageSection(): HTMLElement {
  const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const size = (bytes: number, cls = "") => h("span", { class: `storage-size ${cls}`.trim() }, formatSize(bytes));
  const measuring = row("Space used", note("Measuring…"));
  // A plain link, not fetch: the browser saves the file as it arrives, without holding it in memory.
  // The history and the bin only when ticked (remembered on this device): they can be large.
  const chosen = new Set((readCookie(EXPORT_COOKIE) ?? "").split(","));
  const link = h("a", { download: "", class: "button-link small-button" }, "Download");
  const historyBox = h("input", { type: "checkbox", checked: chosen.has("history") });
  const binBox = h("input", { type: "checkbox", checked: chosen.has("bin") });
  const historySize = h("span", { class: "muted export-size" });
  const binSize = h("span", { class: "muted export-size" });
  const update = () => {
    const parts = [historyBox.checked && "history", binBox.checked && "bin"].filter(Boolean) as string[];
    link.href = "/api/export" + (parts.length ? "?" + parts.map((p) => `${p}=1`).join("&") : "");
    writeCookie(EXPORT_COOKIE, parts.length ? parts.join(",") : null);
  };
  historyBox.addEventListener("change", update);
  binBox.addEventListener("change", update);
  update();
  const download = row(
    "Download data folder",
    h(
      "div",
      {},
      note("A ZIP file, to keep a copy or move Markling. The search index, password and logins are left out."),
      h("label", { class: "dialog-check" }, historyBox, h("span", {}, "Include history ", historySize)),
      h("label", { class: "dialog-check" }, binBox, h("span", {}, "Include the bin ", binSize)),
    ),
    link,
  );
  const section = group("Storage", [measuring, download, importRow()]);
  void api<StorageUsage>("GET", "/api/storage").then(
    ({ notes, attachments, history, bin, other }) => {
      historySize.textContent = `(${formatSize(history.bytes)})`;
      binSize.textContent = `(${formatSize(bin.bytes)})`;
      measuring.replaceWith(
        row("Notes", note(plural(notes.files, "note", "notes")), size(notes.bytes)),
        row("Attachments", note(plural(attachments.files, "file", "files")), size(attachments.bytes)),
        row("History", note("Earlier versions of notes"), size(history.bytes)),
        row("Bin", note("Deleted notes and files"), size(bin.bytes)),
        row("Other", note("Index, templates, settings, sessions"), size(other.bytes)),
        row("Total", null, size(notes.bytes + attachments.bytes + history.bytes + bin.bytes + other.bytes, "storage-total")),
      );
    },
    (err) => measuring.querySelector(".settings-note")!.replaceChildren(h("span", { class: "error" }, errorMessage(err))),
  );
  return section;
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

/** Whether Markling runs as the installed PWA, shown on the Account page. */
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
  const button = h("button", { type: "button", class: "icon-only password-toggle", "aria-label": "Show password", title: "Show password", "aria-pressed": "false" });
  const show = (visible: boolean) => {
    input.type = visible ? "text" : "password";
    const name = visible ? "Hide password" : "Show password";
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
  return h("input", { type: "text", name: "username", autocomplete: "username", value: "markling", hidden: true });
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
      "Choose the password that protects your notes. To prove this is your server, enter the setup code printed in its log (for example with ",
      h("code", {}, "docker logs markling"),
      ").",
    ),
    form(
      "Set password",
      [
        usernameHint(),
        field("Setup code", code),
        revealablePasswordField("New password", passwordInput("password", "new-password")),
        revealablePasswordField("Repeat password", passwordInput("repeat", "new-password")),
      ],
      async (data) => {
        if (value(data, "password") !== value(data, "repeat")) throw formError("The passwords do not match.");
        await api("POST", "/api/auth/setup", {
          code: value(data, "code"),
          password: value(data, "password"),
          installed: isInstalled(),
        });
        ctx.restart();
      },
    ),
  );
  return { title: "Welcome to Markling", content };
}

export function loginView(ctx: ViewContext): View {
  const password = passwordInput("password", "current-password");
  password.id = "login-password";
  password.autofocus = true;
  const content = h(
    "section",
    { class: "card narrow" },
    form("Log in", [usernameHint(), revealablePasswordField("Password", password)], async (data) => {
      await api("POST", "/api/auth/login", { password: value(data, "password"), installed: isInstalled() });
      ctx.restart();
    }),
  );
  return { title: "Log in", content };
}

export interface NoteEntry {
  path: string;
  modified: number;
}

/**
 * The Account page (Requirements: 39, 40), from Account in the menu, next to Log out, in the rows
 * of the Settings page (rows.ts): the devices logged in, each of which can be ended (a lost phone),
 * saying which get notifications (turned on in Settings), then the password, changed in a dialog,
 * and the space used in the data folder.
 */
export function accountView(ctx: ViewContext): View {
  const devices = h("div", { class: "settings-rows" }, row("Devices", note("Loading…")));
  const message = h("p", { class: "error", role: "alert" });
  const endOthers = h("button", { type: "button", class: "small-button danger", hidden: true }, "Log out others");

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
    const end = !s.current && h("button", { type: "button", class: "small-button danger" }, "End");
    if (end)
      end.addEventListener("click", async () => {
        if (!confirm(`End the session on ${s.device}? That device is logged out and its Markling data is wiped.`)) return;
        end.disabled = true;
        try {
          await api("DELETE", `/api/sessions/${encodeURIComponent(s.id)}`);
          await load();
        } catch (err) {
          message.textContent = errorMessage(err);
          end.disabled = false;
        }
      });
    const used = s.current ? "in use now" : `last used ${formatDate(s.lastUsedAt)}`;
    return row(
      [s.device, s.current && h("span", { class: "badge" }, "This device")],
      note(`Logged in ${formatDate(s.createdAt)}, ${used}${s.lastIp ? ` from ${s.lastIp}` : ""}${s.notifications ? ". Gets notifications" : ""}.`),
      end,
    );
  }

  endOthers.addEventListener("click", async () => {
    if (!confirm("Log out every device except this one? Their Markling data is wiped.")) return;
    endOthers.disabled = true;
    try {
      const { ended } = await api<{ ended: number }>("POST", "/api/sessions/end-others");
      message.textContent = "";
      showToast(`${ended} ${ended === 1 ? "device" : "devices"} logged out.`);
      await load();
    } catch (err) {
      message.textContent = errorMessage(err);
    } finally {
      endOthers.disabled = false;
    }
  });

  const changePassword = h("button", { type: "button", class: "small-button" }, "Change…");
  changePassword.addEventListener("click", () =>
    showPasswordDialog((ended, revoked) => {
      const access = revoked ? ` ${revoked} access ${revoked === 1 ? "token or connected app" : "tokens and connected apps"} revoked.` : "";
      showToast(`Password changed. ${ended} other ${ended === 1 ? "device" : "devices"} logged out.${access}`);
      void load();
    }),
  );

  void load();
  const devicesGroup = group("Devices", [], endOthers);
  devicesGroup.querySelector(".settings-rows")!.replaceWith(devices);
  const content = h(
    "div",
    { class: "settings account" },
    h("p", { class: "settings-intro" }, "End a session you do not recognize, or one on a lost device: it is logged out and its Markling data wiped."),
    message,
    devicesGroup,
    group("Login", [row("Password", note("Changing it logs out every other device and wipes its Markling data."), changePassword)]),
    tokensSection(),
    storageSection(),
  );
  return { title: "Account", content };
}

/**
 * Change password, in a dialog over the Account page; `done` gets how many other devices were
 * logged out, and how many access tokens and connected apps were revoked (the checkbox, on by
 * default: a password changed for fear of a break-in should also end access given meanwhile).
 */
function showPasswordDialog(done: (ended: number, revoked: number) => void): void {
  if (document.querySelector(".password-dialog")) return;
  const current = passwordInput("current", "current-password");
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, "Change");
  const revoke = h("input", { type: "checkbox", checked: true });
  const form = h(
    "form",
    { class: "form" },
    dialogHead("password-title", "Change password", () => dialog.close()),
    usernameHint(),
    revealablePasswordField("Current password", current),
    revealablePasswordField("New password", passwordInput("password", "new-password")),
    revealablePasswordField("Repeat new password", passwordInput("repeat", "new-password")),
    h("label", { class: "dialog-check" }, revoke, h("span", {}, "Also revoke every access token and connected app")),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit),
  );
  const dialog = h("dialog", { class: "dialog password-dialog", "aria-labelledby": "password-title" }, form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    error.textContent = "";
    if (value(data, "password") !== value(data, "repeat")) return void (error.textContent = "The new passwords do not match.");
    submit.disabled = true;
    try {
      const { ended, revoked } = await api<{ ended: number; revoked: number }>("POST", "/api/auth/password", {
        current: value(data, "current"),
        password: value(data, "password"),
        revokeAccess: revoke.checked,
      });
      dialog.close();
      done(ended, revoked);
    } catch (err) {
      error.textContent = errorMessage(err);
      submit.disabled = false;
    }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  current.focus();
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function formatDate(ms: number): string {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return absolute.format(ms);
}

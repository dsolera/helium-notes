import { api, errorMessage } from "./api";
import { field, h } from "./dom";
import { icon } from "./header";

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

interface SessionInfo {
  id: string;
  device: string;
  createdAt: number;
  lastUsedAt: number;
  current: boolean;
}

/** Whether Markling runs as the installed PWA, shown on the sessions page. */
function isInstalled(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches;
}

function passwordInput(name: string, autocomplete: string): HTMLInputElement {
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
function revealablePasswordField(label: string, input: HTMLInputElement): HTMLElement {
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
function usernameHint(): HTMLInputElement {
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

/** A notice for Home when it is next shown (after a note is deleted, which opens Home). */
let homeNotice: string | null = null;

/** Shows `text` in a banner the next time Home opens. */
export function noticeOnHome(text: string): void {
  homeNotice = text;
}

/** The notice for Home, once: Home shows it and it is gone. */
export function takeHomeNotice(): string | null {
  const text = homeNotice;
  homeNotice = null;
  return text;
}

export function sessionsView(ctx: ViewContext): View {
  const list = h("ul", { class: "sessions" });
  const message = h("p", { class: "notice", role: "status" });
  const endOthers = h("button", { type: "button", class: "danger" }, "End all other sessions");

  async function load(): Promise<void> {
    try {
      const { sessions } = await api<{ sessions: SessionInfo[] }>("GET", "/api/sessions");
      list.replaceChildren(...sessions.map(row));
      endOthers.hidden = sessions.length < 2;
    } catch (err) {
      message.textContent = errorMessage(err);
    }
  }

  function row(s: SessionInfo): HTMLLIElement {
    const end = h("button", { type: "button", class: s.current ? "" : "danger" }, s.current ? "Log out" : "End");
    end.addEventListener("click", async () => {
      const question = s.current
        ? "Log out on this device? Data Markling keeps on it is wiped."
        : `End the session on ${s.device}? That device is logged out and its Markling data is wiped.`;
      if (!confirm(question)) return;
      end.disabled = true;
      try {
        await api("DELETE", `/api/sessions/${encodeURIComponent(s.id)}`);
        if (s.current) ctx.restart();
        else await load();
      } catch (err) {
        message.textContent = errorMessage(err);
        end.disabled = false;
      }
    });
    return h(
      "li",
      { class: "session" },
      h(
        "div",
        { class: "session-info" },
        h("strong", {}, s.device),
        s.current && h("span", { class: "badge" }, "This device"),
        h("small", {}, `Logged in ${formatDate(s.createdAt)}`),
        h("small", {}, s.current ? "In use now" : `Last used ${formatDate(s.lastUsedAt)}`),
      ),
      end,
    );
  }

  endOthers.addEventListener("click", async () => {
    if (!confirm("End every session except this one? Those devices are logged out and their Markling data is wiped.")) {
      return;
    }
    endOthers.disabled = true;
    try {
      const { ended } = await api<{ ended: number }>("POST", "/api/sessions/end-others");
      message.textContent = `${ended} ${ended === 1 ? "session" : "sessions"} ended.`;
      await load();
    } catch (err) {
      message.textContent = errorMessage(err);
    } finally {
      endOthers.disabled = false;
    }
  });

  void load();
  const content = h(
    "section",
    {},
    h("p", {}, "Devices and browsers logged in to Markling. End a session you do not recognize, or one on a lost device."),
    list,
    message,
    endOthers,
  );
  return { title: "Sessions", content };
}

export function passwordView(): View {
  const content = h(
    "section",
    { class: "narrow" },
    h("p", {}, "Every other device is logged out and its Markling data is wiped."),
    form(
      "Change password",
      [
        usernameHint(),
        revealablePasswordField("Current password", passwordInput("current", "current-password")),
        revealablePasswordField("New password", passwordInput("password", "new-password")),
        revealablePasswordField("Repeat new password", passwordInput("repeat", "new-password")),
      ],
      async (data) => {
        if (value(data, "password") !== value(data, "repeat")) throw formError("The new passwords do not match.");
        const { ended } = await api<{ ended: number }>("POST", "/api/auth/password", {
          current: value(data, "current"),
          password: value(data, "password"),
        });
        return `Password changed. ${ended} other ${ended === 1 ? "session" : "sessions"} ended.`;
      },
    ),
  );
  return { title: "Change password", content };
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function formatDate(ms: number): string {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return absolute.format(ms);
}

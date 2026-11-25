import { api, ApiError, errorMessage } from "./api";
import { field, h } from "./dom";
import { noteFolder, noteName, noteUrl } from "./links";
import { createRenderer } from "./markdown";

/** A screen: its title, shown in the header, and its content. */
export interface View {
  title: string;
  content: Node;
}

export interface ViewContext {
  /** Re-checks the session state and shows the matching screen. */
  restart: () => void;
  navigate: (path: string) => void;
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
        field("New password", passwordInput("password", "new-password")),
        field("Repeat password", passwordInput("repeat", "new-password")),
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
  password.autofocus = true;
  const content = h(
    "section",
    { class: "card narrow" },
    form("Log in", [usernameHint(), field("Password", password)], async (data) => {
      await api("POST", "/api/auth/login", { password: value(data, "password"), installed: isInstalled() });
      ctx.restart();
    }),
  );
  return { title: "Log in", content };
}

interface NoteEntry {
  path: string;
  modified: number;
}

/** Home: every note, top-level ones first, then one group per folder. */
export function homeView(): View {
  const content = h("section", { class: "note-list" }, h("p", { class: "muted" }, "Loading…"));
  api<{ notes: NoteEntry[] }>("GET", "/api/notes").then(
    ({ notes }) => {
      if (!notes.length) {
        content.replaceChildren(h("p", { class: "muted" }, "No notes yet. Markdown files in the notes folder show up here."));
        return;
      }
      const groups = new Map<string, NoteEntry[]>();
      for (const note of notes) {
        const folder = noteFolder(note.path);
        groups.set(folder, [...(groups.get(folder) ?? []), note]);
      }
      const folders = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
      content.replaceChildren(
        ...folders.map((folder) =>
          h(
            "div",
            { class: "note-group" },
            folder && h("h2", { class: "folder" }, folder + "/"),
            h(
              "ul",
              {},
              ...groups.get(folder)!.map((note) =>
                h("li", {}, h("a", { href: noteUrl(note.path), "data-nav": true }, noteName(note.path))),
              ),
            ),
          ),
        ),
      );
    },
    (err) => content.replaceChildren(h("p", { class: "error" }, errorMessage(err))),
  );
  return { title: "Home", content };
}

let render: ReturnType<typeof createRenderer> | null = null;

/** A note in view mode: its Markdown rendered, with wikilinks and attachments resolved. */
export function noteView(path: string): View {
  const body = h("article", { class: "markdown" }, h("p", { class: "muted" }, "Loading…"));
  const folder = noteFolder(path);
  Promise.all([
    api<{ content: string }>("GET", `/api/note?path=${encodeURIComponent(path)}`),
    api<{ notes: NoteEntry[] }>("GET", "/api/notes"),
  ]).then(
    ([note, { notes }]) => {
      render ??= createRenderer();
      // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
      body.innerHTML = render(note.content, { path, notes: notes.map((n) => n.path) });
    },
    (err) =>
      body.replaceChildren(
        h(
          "p",
          { class: err instanceof ApiError && err.status === 404 ? "muted" : "error" },
          err instanceof ApiError && err.status === 404 ? "This note does not exist yet." : errorMessage(err),
        ),
      ),
  );
  const content = h("div", { class: "note" }, folder && h("p", { class: "note-folder" }, folder + "/"), body);
  return { title: noteName(path), content };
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
        field("Current password", passwordInput("current", "current-password")),
        field("New password", passwordInput("password", "new-password")),
        field("Repeat new password", passwordInput("repeat", "new-password")),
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

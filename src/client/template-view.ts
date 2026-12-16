/**
 * Templates (Requirements: 13): their list (`/settings/templates`, reached from the Settings
 * page) and the page editing one (`/settings/template?name=…`). A template is edited as a note is,
 * with the same editor, toolbar and saving (saver.ts: saved as it is typed, kept on the device
 * meanwhile, never over a change made elsewhere), but it has no view mode: rendered, its
 * placeholders would show unfilled and its widgets would run as if it were a note. Nor
 * attachments or a location: a template lives outside the notes folder.
 *
 * Default and Journal are always listed, and can be edited, but neither renamed nor deleted:
 * Reset puts their built-in text back instead (the server refuses the rest too: notes.ts).
 */
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { enableWhenChanged, field, h } from "./dom";
import { templateDrafts } from "./drafts";
import type { Editor } from "./editor";
import { BIN_ICON, chevron, DONE_ICON, icon } from "./header";
import { ConflictError, NoteSaver, RefusedError, type Conflict, type SaveFn, type SaveState } from "./saver";
import { showToast } from "./toast";
import { formattingToolbar, type Toolbar } from "./toolbar";
import type { View, ViewContext } from "./views";

export const TEMPLATES_PAGE = "/settings/templates";
export const TEMPLATE_PAGE = "/settings/template";

/** The page editing the template `name`. */
export function templateUrl(name: string): string {
  return `${TEMPLATE_PAGE}?name=${encodeURIComponent(name)}`;
}

/** `GET /api/templates`'s `items` (server/templates.ts). */
interface TemplateItem {
  name: string;
  fixed: boolean;
  exists: boolean;
  firstLine: string;
}

/** What Default and Journal are for, under their names. */
const USES: Record<string, string> = {
  Default: "New notes start from it, and so do links to notes not written yet.",
  Journal: "Journal entries start from it.",
};

/** The words for a name the server refused (notes.ts). */
function nameError(err: unknown, name: string): string {
  const code = err instanceof ApiError ? err.code : null;
  if (code === "taken") return `There is already a template named "${name}".`;
  if (code === "reserved") return "Default and Journal are the names of the built-in templates.";
  if (code === "invalid_name") return "A name cannot contain / or \\, nor start with a dot or a space.";
  return errorMessage(err);
}

/** The list of templates: Default and Journal under Built-in, the others under Yours, whose heading has New template. */
export function templatesView(ctx: ViewContext): View {
  const status = h("p", { class: "muted", role: "status" }, "Loading…");
  let items: TemplateItem[] = [];
  const builtInRows = h("div", { class: "settings-rows" });
  const ownRows = h("div", { class: "settings-rows" });
  const group = (id: string, title: string, rows: HTMLElement, action?: HTMLElement) =>
    h(
      "section",
      { class: "settings-group", "aria-labelledby": id },
      h("div", { class: "settings-group-head" }, h("h2", { id, class: "settings-group-title" }, title), action),
      rows,
    );
  const content = h(
    "div",
    { class: "settings templates-page" },
    h("p", { class: "settings-intro" }, "New notes start from the template chosen in New note. Placeholders such as {{title}} are filled in then."),
    status,
    group("templates-built-in", "Built-in", builtInRows),
    group("templates-own", "Yours", ownRows, h("button", { type: "button", class: "small-button", onclick: () => showNewTemplateDialog() }, "+ New template")),
  );

  const row = (t: TemplateItem) =>
    h(
      "a",
      { href: templateUrl(t.name), "data-nav": true, class: "settings-row settings-link" },
      h(
        "span",
        { class: "settings-row-main" },
        h("span", { class: "settings-row-text" }, h("span", { class: "settings-label" }, t.name), h("span", { class: "settings-note" }, USES[t.name] ?? (t.firstLine || "Empty"))),
        h("span", { class: "settings-control" }, chevron()),
      ),
    );

  void api<{ items: TemplateItem[] }>("GET", "/api/templates").then(
    (r) => {
      items = r.items;
      status.remove();
      builtInRows.replaceChildren(...items.filter((t) => t.fixed).map(row));
      const own = items.filter((t) => !t.fixed);
      ownRows.replaceChildren(...(own.length ? own.map(row) : [h("p", { class: "settings-row settings-note" }, "None yet.")]));
    },
    (err) => (status.textContent = errorMessage(err)),
  );

  /** Asks for a name and what to start from (empty, or a copy of a template), creates it and opens it. */
  function showNewTemplateDialog(): void {
    const nameInput = h("input", { type: "text", name: "name", required: true, spellcheck: "false", autocapitalize: "sentences", enterkeyhint: "done" });
    const from = h(
      "select",
      { name: "from" },
      h("option", { value: "" }, "Empty"),
      ...items.map((t) => h("option", { value: t.name }, `A copy of ${t.name}`)),
    );
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "submit", class: "primary" }, "Create");
    const dialog = h(
      "dialog",
      { class: "dialog template-dialog", "aria-labelledby": "template-new-title" },
      h(
        "form",
        { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void create()) },
        dialogHead("template-new-title", "New template", () => dialog.close()),
        field("Name", nameInput),
        h("label", { class: "field" }, h("span", {}, "Start from"), from),
        error,
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"),
          submit,
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
    nameInput.focus();

    async function create(): Promise<void> {
      const name = nameInput.value.trim();
      if (!name) return void (error.textContent = "Give the template a name.");
      submit.disabled = true;
      error.textContent = "";
      try {
        const text = from.value
          ? (await api<{ content: string }>("GET", `/api/template/source?name=${encodeURIComponent(from.value)}`)).content
          : "";
        await api("PUT", `/api/template/source?name=${encodeURIComponent(name)}`, { content: text, base: null });
        dialog.close();
        ctx.navigate(templateUrl(name));
      } catch (err) {
        submit.disabled = false;
        error.textContent = nameError(err, name);
      }
    }
  }

  return { title: "Templates", content };
}

/** The save state, in full: the Done button's tooltip and the status read out. */
const STATUS: Record<SaveState, string> = {
  saved: "Saved",
  pending: "Saving…",
  saving: "Saving…",
  offline: "Offline. Your changes are kept on this device and saved once the server is back.",
  error: "Could not save. Your changes are kept on this device.",
  conflict: "Not saved: this template was changed somewhere else.",
};

/** The save state, in short, next to the Done check mark. */
const STATUS_LABEL: Partial<Record<SaveState, string>> = { offline: "Offline", error: "Not saved", conflict: "Not saved" };

/** One template, open in the editor from the start. */
export function templateView(ctx: ViewContext): View {
  const name = new URLSearchParams(location.search).get("name") ?? "";
  const enc = encodeURIComponent(name);
  const banner = h("div", { class: "banners" });
  const status = h("span", { class: "visually-hidden", role: "status" });
  const body = h("div", { class: "note-body" }, h("p", { class: "muted" }, "Loading…"));
  /** Above the editor: what the template is for and the placeholders, then Reset for Default and Journal. */
  const bar = h("div", { class: "template-bar" });
  const content = h("div", { class: "note template-page" }, bar, banner, body);
  const action = h("button", { type: "button", class: "icon-button", hidden: true, onclick: () => void done() });

  let editor: Editor | null = null;
  let saver: NoteSaver | null = null;
  let toolbar: Toolbar | null = null;
  /** The text Reset puts back: Default's and Journal's; null for the others (no Reset). */
  let builtIn: string | null = null;
  let closed = false;

  /** Back to the list: the page before, when the app opened this one from there. */
  function leave(): void {
    if ((history.state as { inApp?: boolean } | null)?.inApp) return ctx.back();
    history.replaceState(null, "", TEMPLATES_PAGE);
    ctx.restart();
  }

  function message(text: string, buttons: [string, () => void][] = [], kind = "notice"): void {
    banner.replaceChildren(
      h(
        "div",
        { class: `banner ${kind}`, role: kind === "error" ? "alert" : "status" },
        h("p", {}, text),
        buttons.length > 0 &&
          h("div", { class: "banner-actions" }, ...buttons.map(([label, onclick]) => h("button", { type: "button", onclick }, label))),
      ),
    );
  }

  const save: SaveFn = async (text, base, keepalive) => {
    try {
      return await api<{ version: string }>("PUT", `/api/template/source?name=${enc}`, { content: text, base }, { keepalive });
    } catch (err) {
      if (err instanceof ApiError && err.code === "conflict") {
        const data = err.data as { version?: string | null; content?: string | null };
        throw new ConflictError({ version: data.version ?? null, content: data.content ?? null });
      }
      if (err instanceof ApiError && err.status < 500) throw new RefusedError(err.message);
      throw err;
    }
  };

  async function load(): Promise<void> {
    let source: { content: string; version: string | null; builtIn: string | null };
    try {
      source = await api("GET", `/api/template/source?name=${enc}`);
    } catch (err) {
      if (closed) return;
      body.replaceChildren(
        h("p", { class: "error" }, err instanceof ApiError && err.code === "not_found" ? "There is no template with this name: it was renamed or deleted." : errorMessage(err)),
      );
      return;
    }
    if (closed) return;
    builtIn = source.builtIn;
    // Edits this device kept and did not save (the app closed meanwhile): back in the editor,
    // saved over the version they started from, or a conflict to settle when that changed.
    const draft = templateDrafts.get(name);
    if (draft && draft.content !== source.content) {
      showToast("Your unsaved changes to this template were restored.");
      await edit(draft.content, draft.base, draft.base === source.version ? source.content : null);
    } else {
      templateDrafts.remove(name);
      await edit(source.content, source.version, source.content);
    }
    // Renaming and deleting are on the name in the top bar, as for a note; Default and Journal,
    // which have neither, get Reset here instead.
    bar.replaceChildren(
      h("p", { class: "settings-note" }, USES[name] ? `${USES[name]} ` : "", "Type {{ for a placeholder."),
      ...(builtIn !== null
        ? [h("div", { class: "template-actions" }, h("button", { type: "button", class: "small-button", onclick: confirmReset }, "Reset to built-in…"))]
        : []),
    );
  }

  async function edit(text: string, base: string | null, saved: string | null): Promise<void> {
    let createEditor: typeof import("./editor").createEditor;
    try {
      ({ createEditor } = await import("./editor"));
    } catch (err) {
      body.replaceChildren(h("p", { class: "error" }, errorMessage(err)));
      return;
    }
    if (closed) return;
    content.closest(".shell")?.classList.add("is-editing");
    const host = h("div", { class: "note-editor" });
    body.replaceChildren(host);
    showState("saved");
    action.hidden = false;
    saver = new NoteSaver({ path: name, base, saved, save, drafts: templateDrafts, onState: showState, onConflict: showConflict });
    toolbar = formattingToolbar(content.closest(".shell") ?? document.body, (a) => editor?.run(a), ["attach", "location"]);
    editor = createEditor(host, text, (changed) => saver!.change(changed), {
      template: true,
      onHistory: (undo, redo) => toolbar?.setHistory(undo, redo),
      onTable: (table) => toolbar?.setTable(table),
      onDone: () => void done(),
      onSave: () => void saver?.flush(),
      findHost: toolbar.findHost,
      onFind: (open) => toolbar?.setPressed("find", open),
    });
    window.addEventListener("online", onOnline);
    if (saved !== text) saver.change(text);
    editor.focus();
  }

  const onOnline = () => void saver?.flush();

  function showState(state: SaveState): void {
    const label = STATUS_LABEL[state];
    action.dataset.state = state;
    action.replaceChildren(...(label ? [h("span", { class: "save-label" }, label)] : []), icon(DONE_ICON));
    action.title = state === "saved" ? "Done" : `Done. ${STATUS[state]}`;
    action.setAttribute("aria-label", action.title);
    status.textContent = state === "pending" ? "" : STATUS[state];
  }

  function showConflict(other: Conflict): void {
    const keepMine: [string, () => void] = [
      "Keep my version",
      () => {
        banner.replaceChildren();
        void saver?.overwrite(other.version);
      },
    ];
    if (other.content === null || other.version === null) {
      message("This template was deleted somewhere else while you were editing it.", [
        keepMine,
        [
          "Discard mine",
          () => {
            templateDrafts.remove(name);
            leave();
          },
        ],
      ]);
      return;
    }
    message("This template was changed somewhere else while you were editing it. Your version is kept on this device.", [
      keepMine,
      [
        "Use the other version",
        () => {
          banner.replaceChildren();
          saver?.takeOther(other.version!, other.content!);
          editor?.setContent(other.content!);
        },
      ],
    ]);
  }

  /** Back to the list once everything is saved; otherwise says why it stays. */
  async function done(): Promise<void> {
    if (!saver) return;
    const s = saver;
    action.disabled = true;
    await Promise.race([s.flush(), new Promise((r) => setTimeout(r, s.current === "offline" || s.current === "error" ? 0 : 5000))]);
    action.disabled = false;
    if (closed || saver !== s) return;
    if (s.isSaved) return leave();
    if (s.current === "conflict") return;
    message(
      s.current === "error"
        ? "The server did not accept the changes. They are kept on this device."
        : "Can't reach the server. Your changes are kept on this device, and saved as soon as it is back while this template is open.",
      [["Leave anyway", () => leave()]],
      "error",
    );
  }

  /** Puts the built-in text back, after asking: an edit like any other, which Undo takes back. */
  function confirmReset(): void {
    if (builtIn === null || !editor) return;
    const text = builtIn;
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "reset-title", "aria-describedby": "reset-text" },
      h("h2", { id: "reset-title" }, `Reset ${name}?`),
      h("p", { id: "reset-text" }, "Its text is replaced by the one Markling started with. Undo takes it back while this page is open."),
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"),
        h(
          "button",
          {
            type: "button",
            class: "primary",
            onclick: () => {
              dialog.close();
              editor?.setContent(text);
              editor?.focus();
            },
          },
          "Reset",
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  /** Renames the template, or (the bin at the left) deletes it. Not Default or Journal. */
  function showRenameDialog(): void {
    if (!saver || document.querySelector(".template-dialog")) return;
    const nameInput = h("input", { type: "text", name: "name", value: name, required: true, spellcheck: "false", autocapitalize: "sentences", enterkeyhint: "done" });
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "submit", class: "primary" }, "Rename");
    // Rename and Cancel only once the name is changed (× closes it as it is).
    const cancel = h("button", { type: "button", onclick: () => dialog.close() }, "Cancel");
    const changed = enableWhenChanged([{ input: nameInput }], [submit, cancel]);
    const dialog = h(
      "dialog",
      { class: "dialog template-dialog", "aria-labelledby": "template-rename-title" },
      h(
        "form",
        { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void rename()) },
        dialogHead("template-rename-title", "Rename or delete", () => dialog.close()),
        field("Name", nameInput),
        error,
        h(
          "div",
          { class: "dialog-actions" },
          h(
            "button",
            {
              type: "button",
              class: "danger icon-only dialog-aside",
              "aria-label": "Delete template…",
              title: "Delete template…",
              onclick: () => (dialog.close(), showDeleteDialog()),
            },
            icon(BIN_ICON),
          ),
          cancel,
          submit,
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
    nameInput.select();

    async function rename(): Promise<void> {
      const to = nameInput.value.trim();
      if (!to) return void (error.textContent = "Give the template a name.");
      if (to === name) return dialog.close();
      submit.disabled = true;
      error.textContent = "";
      try {
        // What is typed goes first, under the old name.
        await saver?.flush();
        if (saver && !saver.isSaved) throw new Error("unsaved");
        await api("POST", "/api/template/rename", { from: name, to });
        dialog.close();
        history.replaceState(history.state, "", templateUrl(to));
        ctx.restart();
      } catch (err) {
        changed();
        error.textContent = err instanceof ApiError ? nameError(err, to) : "Your changes are not saved yet, so the template was not renamed. Try again once they are.";
      }
    }
  }

  function showDeleteDialog(): void {
    const error = h("p", { class: "error", role: "alert" });
    const submit = h("button", { type: "button", class: "danger", onclick: () => void remove() }, "Delete");
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "template-delete-title", "aria-describedby": "template-delete-text" },
      h("h2", { id: "template-delete-title" }, "Delete this template?"),
      h("p", { id: "template-delete-text" }, `"${name}" will be deleted. Notes made from it keep what it gave them. This cannot be undone.`),
      error,
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"),
        submit,
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();

    async function remove(): Promise<void> {
      submit.disabled = true;
      error.textContent = "";
      try {
        await saver?.flush();
        const version = saver?.version;
        if (!saver?.isSaved || !version) throw new Error("unsaved");
        const s = saver;
        await api("DELETE", `/api/template?name=${enc}`, { base: version });
        await s.discard();
        dialog.close();
        showToast(`Deleted the template "${name}".`);
        leave();
      } catch (err) {
        submit.disabled = false;
        error.textContent =
          err instanceof ApiError && err.code === "conflict"
            ? "This template was changed somewhere else, so it was not deleted. Close this and check it first."
            : err instanceof ApiError
              ? errorMessage(err)
              : "Your changes are not saved yet, so the template was not deleted. Try again once they are.";
      }
    }
  }

  void load();

  const fixed = name === "Default" || name === "Journal";
  return {
    title: name,
    content,
    actions: [status, action],
    onTitle: fixed ? undefined : { label: "Rename or delete", run: showRenameDialog },
    onHide: () => void saver?.flush(true),
    dispose() {
      closed = true;
      window.removeEventListener("online", onOnline);
      content.closest(".shell")?.classList.remove("is-editing");
      if (saver) {
        const s = saver;
        void s.flush(true).finally(() => s.dispose());
      }
      editor?.destroy();
      toolbar?.destroy();
    },
  };
}

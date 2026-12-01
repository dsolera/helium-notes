import { api, ApiError, errorMessage, NetworkError } from "./api";
import { field, h } from "./dom";
import { noteFolder, notePathFromUrl, noteUrl } from "../shared/links";
import { editWhenOpened } from "./note-view";
import { showQuickNoteDialog } from "./quick-note-view";
import type { NoteEntry, ViewContext } from "./views";

/** The default template's name: `Default.md` in the templates folder, chosen at first when it exists. */
const DEFAULT_TEMPLATE = "Default";

/**
 * The New note dialog (Requirements: 13, 18), from the `+` in the top bar: a name (the date and
 * time at first, selected so typing replaces it), a folder (the
 * open note's, at first) and a template (templates.ts on the server): Default when there is one,
 * then the others, then, last and set apart, Blank (the built-in one: the name as the heading),
 * the default only when there is no Default. A native list cannot be styled on phones, so Blank
 * is told apart by its label and a separator. Create fills the
 * template, creates the note at once (a save that refuses an existing note) and opens it for
 * editing.
 */
export function showNewNoteDialog(ctx: ViewContext): void {
  if (document.querySelector(".new-note-dialog")) return;
  const here = notePathFromUrl(location.pathname);
  const nameInput = h("input", { type: "text", name: "name", value: defaultNoteName(new Date()), required: true, spellcheck: "false", enterkeyhint: "done", autocomplete: "off" });
  const folderInput = h("input", {
    type: "text",
    name: "folder",
    value: here ? noteFolder(here) : "",
    list: "new-note-folders",
    placeholder: "top of the notes folder",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "done",
    autocomplete: "off",
  });
  const blankOption = h("option", { value: "", class: "template-blank" }, "Blank (no template)");
  const templateSelect = h("select", { name: "template" }, blankOption);
  const folders = h("datalist", { id: "new-note-folders" });
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, "Create");
  const dialog = h(
    "dialog",
    { class: "dialog new-note-dialog", "aria-labelledby": "new-note-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void create()) },
      h("h2", { id: "new-note-title" }, "New note"),
      field("Name", nameInput),
      field("Folder", folderInput),
      folders,
      h("label", { class: "field" }, h("span", {}, "Template"), templateSelect),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit),
    ),
  );
  dialog.addEventListener("close", () => dialog.remove());

  // The folders and templates arrive while the name is typed; without them, the dialog still works.
  void api<{ notes: NoteEntry[] }>("GET", "/api/notes").then(
    ({ notes }) => {
      const names = [...new Set(notes.map((n) => noteFolder(n.path)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      folders.replaceChildren(...names.map((f) => h("option", { value: f })));
    },
    () => {},
  );
  void api<{ templates: string[] }>("GET", "/api/templates").then(
    ({ templates }) => {
      const names = [...templates.filter((t) => t === DEFAULT_TEMPLATE), ...templates.filter((t) => t !== DEFAULT_TEMPLATE)];
      const options = names.map((t) => h("option", { value: t }, t));
      // A separator line where the browser draws one (Chrome, Safari); ignored elsewhere.
      templateSelect.replaceChildren(...options, ...(options.length ? [h("hr")] : []), blankOption);
      templateSelect.value = templates.includes(DEFAULT_TEMPLATE) ? DEFAULT_TEMPLATE : "";
    },
    () => {},
  );

  async function create(): Promise<void> {
    const name = nameInput.value.trim();
    const folder = folderInput.value.trim().replace(/^\/+|\/+$/g, "");
    if (!name) return void (error.textContent = "The name cannot be empty.");
    if (name.includes("/")) return void (error.textContent = "A name cannot contain /: put the folder in Folder.");
    if (name.startsWith(".") || folder.split("/").some((s) => s.startsWith("."))) {
      return void (error.textContent = "Names starting with a dot are hidden from Markling.");
    }
    const path = folder ? `${folder}/${name}` : name;
    const template = templateSelect.value;
    submit.disabled = true;
    error.textContent = "";
    try {
      const query = `title=${encodeURIComponent(name)}${template ? `&name=${encodeURIComponent(template)}` : "&blank=1"}`;
      const { content } = await api<{ content: string }>("GET", `/api/template?${query}`);
      // No base: the server refuses if a note is already there.
      await api("PUT", `/api/note?path=${encodeURIComponent(path)}`, { content, base: null });
      dialog.close();
      editWhenOpened(path);
      ctx.navigate(noteUrl(path));
    } catch (err) {
      submit.disabled = false;
      // Offline: a quick note instead, saved once the server is back (Requirements: 34).
      if (err instanceof NetworkError) {
        dialog.close();
        showQuickNoteDialog();
        return;
      }
      const code = err instanceof ApiError ? err.code : null;
      error.textContent =
        code === "conflict"
          ? `There is already a note called "${name}" ${folder ? `in ${folder}` : "at the top of the notes folder"}.`
          : code === "not_found"
            ? `The template "${template}" is no longer there.`
            : code === "invalid_path"
              ? "Markling cannot use that name."
              : errorMessage(err);
    }
  }

  document.body.append(dialog);
  dialog.showModal();
  // The suggested name is selected, so typing replaces it; Create keeps it.
  nameInput.focus();
  nameInput.select();
}

/** The name suggested for a new note: the local date and time, as "2026-11-30 14.05". */
export function defaultNoteName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}`;
}

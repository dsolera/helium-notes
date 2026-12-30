import { t } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage, NetworkError } from "./api";
import { defaultNoteName } from "../shared/values";
import { field, h } from "./dom";
import { noteFolder, notePathFromUrl, noteUrl, NAME_CHARACTERS, foldersAllowed, noteNameAllowed } from "../shared/links";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { editWhenOpened } from "./edit-next";
import { drafts } from "./drafts";
import { keepTemplates, keptIndex, keptTemplates, type KeptTemplates } from "./offline-notes";
import { fillTemplateAt, templateFolder, type FilledTemplate } from "../shared/template-fill";
import type { NoteEntry, ViewContext } from "./views";

/** The default template's name: `Default.md` in the templates folder, chosen at first when it exists. */
const DEFAULT_TEMPLATE = "Default";

/**
 * The New note dialog (Requirements: 13, 18), from the `+` in the top bar: a name (the date and
 * time at first, selected so typing replaces it), a folder (the
 * open note's, at first) and a template (templates.ts on the server): Default when there is one,
 * then the others, then, last and set apart, Blank (the built-in one: the name as the heading),
 * the default only when there is no Default. A native list cannot be styled on phones, so Blank
 * is told apart by its label and a separator. A template naming a folder for its notes puts it in
 * the folder field instead of the open note's, until a folder is typed or picked. Create fills the
 * template, creates the note at once (a save that refuses an existing note) and opens it for
 * editing.
 *
 * Offline (Requirements: 34), the folders come from the list kept on the device, the templates
 * from their text kept there (keepTemplatesOffline), filled here, and the note is created on the
 * device: kept as a draft of a note not created yet and opened in the editor, then created once
 * the server is back (saver.ts, draft-sync.ts), under a numbered name if one was taken meanwhile.
 */
export function showNewNoteDialog(ctx: ViewContext): void {
  if (document.querySelector(".new-note-dialog")) return;
  const here = notePathFromUrl(location.pathname);
  const hereFolder = here ? noteFolder(here) : "";
  const nameInput = h("input", { type: "text", name: "name", value: defaultNoteName(new Date()), required: true, spellcheck: "false", autocapitalize: "sentences", enterkeyhint: "done", autocomplete: "off" });
  const folderInput = h("input", {
    type: "text",
    name: "folder",
    value: hereFolder,
    placeholder: t("common.topFolder"),
    autocapitalize: "sentences",
    spellcheck: "false",
    enterkeyhint: "done",
    autocomplete: "off",
  });
  const blankOption = h("option", { value: "", class: "template-blank" }, t("newNote.blank"));
  const templateSelect = h("select", { name: "template" }, blankOption);
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, t("templates.create"));
  const dialog = h(
    "dialog",
    { class: "dialog new-note-dialog", "aria-labelledby": "new-note-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), void create()) },
      dialogHead("new-note-title", t("nav.newNote"), () => dialog.close()),
      field(t("rename.name"), nameInput),
      field(t("rename.folder"), folderInput),
      h("label", { class: "field" }, h("span", {}, t("newNote.template")), templateSelect),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
    ),
  );
  dialog.addEventListener("close", () => dialog.remove());

  // The chosen template's folder, or the open note's when it names none; never over the user's own.
  let texts: Record<string, string> = {};
  let folderChosen = false;
  const chosen = () => void (folderChosen = true);
  folderInput.addEventListener("input", chosen);
  folderInput.addEventListener("change", chosen); // Picked from the suggestions.
  const followTemplate = () => {
    if (!folderChosen) folderInput.value = templateFolder(texts[templateSelect.value] ?? "", new Date()) ?? hereFolder;
  };
  templateSelect.addEventListener("change", followTemplate);

  // The folders and templates arrive while the name is typed; without them, the dialog still works.
  // Offline: those last listed on this device.
  suggestFolders(
    folderInput,
    api<{ notes: NoteEntry[]; folders?: string[] }>("GET", "/api/notes").then(
      ({ notes, folders }) => folderOptions(notes.map((n) => n.path), folders),
      () => keptIndex().then((index) => folderOptions(index.notes)),
    ),
  );
  void api<TemplatesAnswer>("GET", "/api/templates?content=1")
    .then(
      (answer) => {
        const kept = keptFrom(answer);
        void keepTemplates(kept);
        return kept;
      },
      () => keptTemplates().then((kept) => kept ?? Promise.reject()),
    )
    .then(
    ({ names: templates, templates: contents }) => {
      const names = [...templates.filter((t) => t === DEFAULT_TEMPLATE), ...templates.filter((t) => t !== DEFAULT_TEMPLATE)];
      const options = names.map((t) => h("option", { value: t }, t));
      // A separator line where the browser draws one (Chrome, Safari); ignored elsewhere.
      templateSelect.replaceChildren(...options, ...(options.length ? [h("hr")] : []), blankOption);
      templateSelect.value = templates.includes(DEFAULT_TEMPLATE) ? DEFAULT_TEMPLATE : "";
      texts = contents;
      followTemplate();
    },
    () => {},
  );

  async function create(): Promise<void> {
    const name = nameInput.value.trim();
    const folder = folderInput.value.trim().replace(/^\/+|\/+$/g, "");
    if (!name) return void (error.textContent = t("rename.emptyName"));
    if (name.includes("/")) return void (error.textContent = t("drop.slashInName"));
    if (name.startsWith(".") || folder.split("/").some((s) => s.startsWith("."))) {
      return void (error.textContent = t("rename.dotName"));
    }
    if (!noteNameAllowed(name)) return void (error.textContent = t("rename.nameCharacters", { characters: NAME_CHARACTERS }));
    const path = folder ? `${folder}/${name}` : name;
    const template = templateSelect.value;
    submit.disabled = true;
    error.textContent = "";
    try {
      const query = `title=${encodeURIComponent(name)}${template ? `&name=${encodeURIComponent(template)}` : "&blank=1"}`;
      const { content, cursor } = await api<FilledTemplate>("GET", `/api/template?${query}`);
      // No base: the server refuses if a note is already there.
      // Saved where the server says: in a folder already there in another case (`Shared` for `shared`).
      const saved = await api<{ path: string }>("PUT", `/api/note?path=${encodeURIComponent(path)}`, { content, base: null });
      dialog.close();
      editWhenOpened(saved.path, { cursor: cursor ?? undefined });
      ctx.navigate(noteUrl(saved.path));
    } catch (err) {
      submit.disabled = false;
      // Offline: created on this device, then on the server once it is back (Requirements: 34).
      if (err instanceof NetworkError) {
        const index = await keptIndex();
        if (!foldersAllowed(path, [...index.notes, ...index.files])) return void (error.textContent = t("rename.folderCharacters", { characters: NAME_CHARACTERS }));
        const taken = await createOffline(path, name, template);
        if (taken) return void (error.textContent = takenMessage(taken));
        dialog.close();
        ctx.navigate(noteUrl(path));
        return;
      }
      const code = err instanceof ApiError ? err.code : null;
      error.textContent =
        code === "conflict"
          ? takenMessage(err instanceof ApiError && typeof err.data.path === "string" ? err.data.path : path)
          : code === "not_found"
            ? t("newNote.templateGone", { name: template })
            : code === "invalid_path"
              ? t("rename.invalidName")
              : errorMessage(err);
    }
  }

  document.body.append(dialog);
  dialog.showModal();
  // The suggested name is selected, so typing replaces it; Create keeps it.
  nameInput.focus();
  nameInput.select();
}

/** What `GET /api/templates?content=1` answers. */
interface TemplatesAnswer {
  templates: string[];
  contents: { templates: Record<string, string>; default: string; journal: string; blank: string };
}

function keptFrom(answer: TemplatesAnswer): KeptTemplates {
  return { names: answer.templates, ...answer.contents, kept: Date.now() };
}

/** The built-in blank template, when the device has kept none (templates.ts on the server). */
const BLANK = "## {{title}}\n\n";

/** When the templates were last asked for (keepTemplatesOffline), in ms; 0 when that failed. */
let templatesAsked = 0;
/** How often starts ask for them again: every navigation is a start. */
const TEMPLATES_EVERY_MS = 5 * 60_000;

/**
 * Keeps the templates' text on this device, to create notes offline, so a template changed
 * elsewhere (another device, the Templates page, the file) is the one used offline: at an online
 * start at most every TEMPLATES_EVERY_MS, always with `fresh` (back online after being offline,
 * main.ts), and whenever the New note dialog lists them online.
 */
export function keepTemplatesOffline(fresh = false): void {
  if (!fresh && Date.now() - templatesAsked < TEMPLATES_EVERY_MS) return;
  templatesAsked = Date.now();
  api<TemplatesAnswer>("GET", "/api/templates?content=1").then(
    (answer) => keepTemplates(keptFrom(answer)),
    () => (templatesAsked = 0),
  );
}

/**
 * The text a note created offline starts as: template `template` (Blank for ""), or, with
 * `template` null, the default one (a journal entry's for `journalDay`), filled here, and where
 * its cursor goes.
 */
export async function offlineNoteText(title: string, template: string | null, journalDay?: string | null): Promise<FilledTemplate> {
  const kept = await keptTemplates();
  const text = template === null ? (journalDay ? kept?.journal : kept?.default) : template ? kept?.templates[template] : kept?.blank;
  return fillTemplateAt(text ?? BLANK, { title, now: new Date(), day: journalDay ?? undefined });
}

/**
 * Creates a note on this device, offline: its text from the template, kept as a draft of a note
 * not created yet, which the editor opens (the cursor where the template says) and which is created once the server is back. Answers
 * the note there already with that name (as far as this device knows: the notes last listed, and
 * notes created offline), or null.
 */
async function createOffline(path: string, title: string, template: string): Promise<string | null> {
  const lower = path.toLowerCase();
  const index = await keptIndex();
  const taken = [...index.notes, ...drafts.paths()].find((p) => p.toLowerCase() === lower);
  if (taken) return taken;
  const { content, cursor } = await offlineNoteText(title, template);
  drafts.set(path, { content, base: null, updated: Date.now() });
  editWhenOpened(path, { cursor: cursor ?? undefined });
  return null;
}

/** The name suggested for a new note: the local date and time, as "2026-11-30 14.05" (shared/values.ts). */
export { defaultNoteName };

/**
 * Why a name is taken, naming the note there as it is spelt: it may differ from the name typed
 * only in case (`Plan` for `plan`), which Helium Notes counts as the same name.
 */
export function takenMessage(existing: string): string {
  const slash = existing.lastIndexOf("/");
  const name = existing.slice(slash + 1);
  return slash < 0 ? t("newNote.takenTop", { name }) : t("newNote.takenIn", { name, folder: existing.slice(0, slash) });
}

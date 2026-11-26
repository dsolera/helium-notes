import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { drafts, type Draft } from "./drafts";
import type { Editor } from "./editor";
import { DONE_ICON, EDIT_ICON, icon } from "./header";
import { noteFolder, noteName } from "./links";
import { createRenderer } from "./markdown";
import { ConflictError, NoteSaver, RefusedError, type Conflict, type SaveFn, type SaveState } from "./saver";
import { setTask } from "./tasks";
import { formattingToolbar, type Toolbar } from "./toolbar";
import type { NoteEntry, View, ViewContext } from "./views";

let render: ReturnType<typeof createRenderer> | null = null;

interface Note {
  content: string;
  version: string;
}

const STATUS: Record<SaveState, string> = {
  saved: "Saved",
  pending: "Saving…",
  saving: "Saving…",
  offline: "Offline. Your changes are kept on this device and saved once the server is back.",
  error: "Could not save. Your changes are kept on this device.",
  conflict: "Not saved: this note was changed somewhere else.",
};

/**
 * A note: view mode (rendered Markdown, tasks can be checked) and edit mode (CodeMirror, saved
 * automatically). Opening a note that does not exist yet starts editing it; the file is created
 * by the first save, so nothing is created when nothing is typed (Requirements: 13).
 */
export function noteView(path: string, _ctx: ViewContext): View {
  const enc = encodeURIComponent(path);
  const folder = noteFolder(path);
  const name = noteName(path);

  const banner = h("div", { class: "banners" });
  const status = h("p", { class: "save-status", role: "status" });
  const body = h("div", { class: "note-body" }, h("p", { class: "muted" }, "Loading…"));
  const content = h("div", { class: "note" }, folder && h("p", { class: "note-folder" }, folder + "/"), banner, body);

  const action = h("button", { type: "button", class: "icon-button", hidden: true });

  let note: Note | null = null;
  let notes: string[] = [];
  let editor: Editor | null = null;
  let saver: NoteSaver | null = null;
  let toolbar: Toolbar | null = null;
  let closed = false;

  function setAction(kind: "edit" | "done"): void {
    action.hidden = false;
    action.replaceChildren(icon(kind === "edit" ? EDIT_ICON : DONE_ICON));
    action.setAttribute("aria-label", kind === "edit" ? "Edit" : "Done");
    action.title = kind === "edit" ? "Edit" : "Done";
    const blank = `# ${name}\n\n`;
    action.onclick =
      kind === "edit" ? () => void edit(note?.content ?? blank, note?.version ?? null, note?.content ?? blank) : () => void done();
  }

  function message(text: string, buttons: [string, () => void][] = [], kind = "notice"): void {
    banner.replaceChildren(
      h(
        "div",
        { class: `banner ${kind}`, role: kind === "error" ? "alert" : "status" },
        h("p", {}, text),
        buttons.length > 0 &&
          h(
            "div",
            { class: "banner-actions" },
            ...buttons.map(([label, onclick]) => h("button", { type: "button", onclick }, label)),
          ),
      ),
    );
  }

  async function load(): Promise<void> {
    try {
      const [loaded, list] = await Promise.all([
        api<Note>("GET", `/api/note?path=${enc}`).catch((err) => {
          if (err instanceof ApiError && err.status === 404) return null;
          throw err;
        }),
        api<{ notes: NoteEntry[] }>("GET", "/api/notes"),
      ]);
      if (closed) return;
      note = loaded;
      notes = list.notes.map((n) => n.path);
    } catch (err) {
      body.replaceChildren(h("p", { class: "error" }, errorMessage(err)));
      return;
    }

    const draft = drafts.get(path);
    if (draft && note && draft.content === note.content) drafts.remove(path);
    else if (draft) offerDraft(draft);

    if (note) {
      showView();
      return;
    }
    setAction("edit");
    if (draft) body.replaceChildren(h("p", { class: "muted" }, "This note does not exist yet."));
    else void edit(`# ${name}\n\n`, null, `# ${name}\n\n`);
  }

  /** Unsaved edits from an earlier visit (the app was closed before they were saved). */
  function offerDraft(draft: Draft): void {
    const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(draft.updated);
    message(`This device has changes to this note from ${when} that were not saved.`, [
      [
        "Restore them",
        () => {
          banner.replaceChildren();
          // Same version as on the server: saving them is safe. Otherwise the save reports a conflict.
          const sameBase = draft.base === (note?.version ?? null);
          void edit(draft.content, draft.base, sameBase ? (note?.content ?? null) : null);
        },
      ],
      [
        "Discard",
        () => {
          drafts.remove(path);
          banner.replaceChildren();
          if (!note) void edit(`# ${name}\n\n`, null, `# ${name}\n\n`);
        },
      ],
    ]);
  }

  function showView(): void {
    setAction("edit");
    render ??= createRenderer();
    const article = h("article", { class: "markdown" });
    // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
    article.innerHTML = render(note!.content, { path, notes });
    article.addEventListener("change", (event) => {
      const box = event.target;
      if (box instanceof HTMLInputElement && box.classList.contains("task-checkbox")) void toggleTask(article, box);
    });
    body.replaceChildren(article);
    if (article.querySelector("pre > code[class*='language-']")) {
      import("./code-highlight").then(
        (m) => m.highlightCodeBlocks(article),
        () => {}, // Offline: code stays plain.
      );
    }
  }

  /** Checks or unchecks a task in view mode and saves the note (Requirements: 11). */
  async function toggleTask(article: HTMLElement, box: HTMLInputElement): Promise<void> {
    const next = note && setTask(note.content, Number(box.dataset.line), box.checked);
    if (!note || next === null) {
      box.checked = !box.checked;
      return;
    }
    const boxes = [...article.querySelectorAll<HTMLInputElement>(".task-checkbox")];
    boxes.forEach((b) => (b.disabled = true));
    try {
      const { version } = await api<{ version: string }>("PUT", `/api/note?path=${enc}`, { content: next, base: note.version });
      note = { content: next, version };
      boxes.forEach((b) => (b.disabled = false));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        message("This note was changed somewhere else. Here is the latest version; check the task again if needed.");
        await load();
      } else {
        box.checked = !box.checked;
        boxes.forEach((b) => (b.disabled = false));
        message(errorMessage(err), [], "error");
      }
    }
  }

  const save: SaveFn = async (text, base, keepalive) => {
    try {
      return await api<{ version: string }>("PUT", `/api/note?path=${enc}`, { content: text, base }, { keepalive });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const data = err.data as { version?: string | null; content?: string | null };
        throw new ConflictError({ version: data.version ?? null, content: data.content ?? null });
      }
      if (err instanceof ApiError && err.status < 500) throw new RefusedError(err.message);
      throw err;
    }
  };

  const onOnline = () => void saver?.flush();

  async function edit(text: string, base: string | null, saved: string | null): Promise<void> {
    if (editor) return;
    body.replaceChildren(h("p", { class: "muted" }, "Loading the editor…"));
    let createEditor: typeof import("./editor").createEditor;
    try {
      ({ createEditor } = await import("./editor"));
    } catch (err) {
      body.replaceChildren(h("p", { class: "error" }, errorMessage(err)));
      return;
    }
    if (closed) return;
    setAction("done");
    status.textContent = "";
    const host = h("div", { class: "note-editor" });
    body.replaceChildren(status, host);
    saver = new NoteSaver({
      path,
      base,
      saved,
      save,
      drafts,
      onState: (state) => (status.textContent = STATUS[state]),
      onConflict: showConflict,
    });
    editor = createEditor(host, text, (changed) => saver!.change(changed));
    toolbar = formattingToolbar(content.closest(".shell") ?? document.body, (action) => editor?.run(action));
    window.addEventListener("online", onOnline);
    // A restored draft, or edits whose base is unknown: save them now (or find the conflict).
    if (saved !== text) saver.change(text);
    editor.focus();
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
      message("This note was deleted somewhere else while you were editing it.", [
        keepMine,
        [
          "Discard mine",
          () => {
            drafts.remove(path);
            history.back();
          },
        ],
      ]);
      return;
    }
    message("This note was changed somewhere else while you were editing it. Your version is kept on this device.", [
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

  /** Leaves edit mode once everything is saved. */
  async function done(): Promise<void> {
    if (!editor || !saver) return;
    action.disabled = true;
    await saver.flush();
    action.disabled = false;
    if (!saver.isSaved) return; // The status line says why; the edits stay on screen and on the device.
    const version = saver.version;
    const text = editor.content();
    closeEditor();
    if (version === null) {
      // A new note left without typing anything: it was never created.
      setAction("edit");
      body.replaceChildren(h("p", { class: "muted" }, "This note does not exist yet."));
      return;
    }
    note = { content: text, version };
    if (!notes.includes(path)) notes = [...notes, path];
    showView();
    window.scrollTo(0, 0);
  }

  function closeEditor(): void {
    window.removeEventListener("online", onOnline);
    saver?.dispose();
    editor?.destroy();
    toolbar?.destroy();
    editor = null;
    saver = null;
    toolbar = null;
  }

  void load();

  return {
    title: name,
    content,
    actions: [action],
    onHide: () => void saver?.flush(true),
    dispose() {
      closed = true;
      if (saver) {
        const s = saver;
        void s.flush(true).finally(() => s.dispose());
      }
      window.removeEventListener("online", onOnline);
      editor?.destroy();
      toolbar?.destroy();
    },
  };
}

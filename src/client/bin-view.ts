/**
 * The bin (Requirements: 47), at `/settings/bin`: the notes and files deleted, newest first, with
 * who deleted them and the days left before they are emptied, and the notes removed outside
 * Markling (their history kept). Filter by name; `?show=all`, `?show=notes` or `?show=files`
 * shows one kind, kept in the address. A row opens a dialog: Restore (a note with the files
 * deleted with it, ticked), Open (a note's history, read-only) and Delete forever. A note removed
 * outside Markling opens its history page, which restores it.
 */
import { dialogHead } from "./dialog-head";
import { api, errorMessage } from "./api";
import { restoreError, restoreFromBin, restoredText } from "./bin-restore";
import { h } from "./dom";
import { BIN_ICON, icon } from "./header";
import { formatNumber, formatSize } from "../shared/format";
import { dayLabel, historyUrl, sourceText } from "./history-view";
import { showToast } from "./toast";
import { isImageName, noteFolder, noteName, noteUrl } from "../shared/links";
import type { View } from "./views";

export const BIN_PAGE = "/settings/bin";

interface Entry {
  id: string;
  time: number;
  source: string;
  notes: { path: string; modified: number; versions: number }[];
  files: { path: string; size: number }[];
}

interface Orphan {
  path: string;
  modified: number;
  versions: number;
}

type Mode = "all" | "notes" | "files";

const DAY = 86_400_000;
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** A file in the bin, as an image's source or a link. */
function binFileUrl(id: string, path: string): string {
  return `/api/bin/file?id=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`;
}

/** "Today", "Yesterday" or the day, with "deleted" in front: "Deleted today". */
function deletedText(ms: number): string {
  const day = dayLabel(ms);
  return `Deleted ${day === "Today" || day === "Yesterday" ? day.toLowerCase() : day}`;
}

/** "27 days left", "Emptied today". */
function daysLeft(time: number, keepMs: number, now = Date.now()): string {
  const left = Math.ceil((time + keepMs - now) / DAY);
  return left <= 0 ? "Emptied soon" : left === 1 ? "1 day left" : `${left} days left`;
}

/** A square for a row: the image itself, the extension of another file, or `MD` for a note. */
function tile(id: string | null, path: string, note: boolean): HTMLElement {
  if (!note && id && isImageName(path)) return h("img", { class: "attachment-tile", src: binFileUrl(id, path), alt: "", loading: "lazy", decoding: "async" });
  const dot = path.lastIndexOf(".");
  const ext = note ? "MD" : dot > path.lastIndexOf("/") + 1 ? path.slice(dot + 1, dot + 5).toUpperCase() : "FILE";
  return h("span", { class: "attachment-tile attachment-ext", "aria-hidden": "true" }, ext);
}

export function binView(): View {
  let entries: Entry[] = [];
  let orphans: Orphan[] = [];
  let keepMs = 30 * DAY;
  let mode: Mode = "all";

  const banner = h("div", { class: "banners" });
  const filter = h("input", {
    type: "search",
    class: "search-input",
    placeholder: "Filter by name or folder",
    "aria-label": "Filter by name or folder",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const allButton = h("button", { type: "button", "aria-pressed": "true" }, "All");
  const notesButton = h("button", { type: "button", "aria-pressed": "false" }, "Notes");
  const filesButton = h("button", { type: "button", "aria-pressed": "false" }, "Files");
  const summary = h("p", { class: "search-status muted", role: "status" }, "Loading…");
  const list = h("ul", { class: "item-list attachment-list", "aria-label": "Bin" });

  function markMode(value: Mode): void {
    mode = value;
    allButton.setAttribute("aria-pressed", String(value === "all"));
    notesButton.setAttribute("aria-pressed", String(value === "notes"));
    filesButton.setAttribute("aria-pressed", String(value === "files"));
  }
  function setMode(value: Mode): void {
    markMode(value);
    const url = new URL(location.href);
    url.searchParams.set("show", value);
    history.replaceState(history.state, "", url.pathname + url.search);
    show();
  }
  const initial = new URLSearchParams(location.search).get("show");
  if (initial === "all" || initial === "notes" || initial === "files") markMode(initial);
  allButton.addEventListener("click", () => setMode("all"));
  notesButton.addEventListener("click", () => setMode("notes"));
  filesButton.addEventListener("click", () => setMode("files"));
  filter.addEventListener("input", () => show());

  function error(text: string): void {
    banner.replaceChildren(h("div", { class: "banner error", role: "alert" }, h("p", {}, text)));
  }

  async function load(): Promise<void> {
    try {
      ({ entries, orphans, keepMs } = await api<{ entries: Entry[]; orphans: Orphan[]; keepMs: number }>("GET", "/api/bin"));
    } catch (err) {
      summary.textContent = "";
      error(errorMessage(err));
      return;
    }
    show();
  }

  function show(): void {
    const words = filter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (paths: string[]) => words.every((w) => paths.some((p) => p.toLowerCase().includes(w)));
    const noteEntries = entries.filter((e) => e.notes.length);
    const fileEntries = entries.filter((e) => !e.notes.length);
    allButton.textContent = `All (${entries.length + orphans.length})`;
    notesButton.textContent = `Notes (${noteEntries.length + orphans.length})`;
    filesButton.textContent = `Files (${fileEntries.length})`;
    const days = Math.round(keepMs / DAY);
    summary.textContent =
      entries.length + orphans.length
        ? `Deleted notes and files stay here ${days} ${days === 1 ? "day" : "days"}, then are deleted for good.`
        : "The bin is empty. Deleted notes, with their history, and deleted files stay here for a while.";

    // Newest first, deletes and notes removed outside Markling together.
    type Item = { time: number; row: HTMLElement };
    const items: Item[] = [];
    for (const e of mode === "files" ? fileEntries : mode === "notes" ? noteEntries : entries) {
      if (!matches([...e.notes.map((n) => n.path), ...e.files.map((f) => f.path)])) continue;
      items.push({ time: e.time, row: entryRow(e) });
    }
    if (mode !== "files") for (const o of orphans) if (matches([o.path])) items.push({ time: o.modified, row: orphanRow(o) });
    items.sort((a, b) => b.time - a.time);
    list.replaceChildren(...items.map((i) => h("li", {}, i.row)));
    if (entries.length + orphans.length && !items.length) list.append(h("li", { class: "muted attachment-none" }, "Nothing matches."));
  }

  function entryRow(e: Entry): HTMLElement {
    const note = e.notes[0];
    const first = note?.path ?? e.files[0]!.path;
    const name = note ? noteName(note.path) : baseName(first);
    const folder = note ? noteFolder(note.path) : folderOf(first);
    const extra = note ? e.files.length : e.files.length - 1;
    const details = [deletedText(e.time), `by ${sourceText(e.source)}`, extra > 0 && `+${extra} ${extra === 1 ? "file" : "files"}`, daysLeft(e.time, keepMs)].filter(Boolean).join(" · ");
    return h(
      "a",
      {
        href: note ? historyUrl(note.path, e.id) : binFileUrl(e.id, first),
        class: "attachment-row",
        onclick: (ev: MouseEvent) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
          ev.preventDefault();
          showEntry(e);
        },
      },
      tile(e.id, first, Boolean(note)),
      h(
        "span",
        { class: "attachment-info" },
        h("span", { class: "item-head" }, h("span", { class: "item-name" }, name), folder && h("span", { class: "item-folder" }, folder)),
        h("span", { class: "item-text" }, details),
      ),
    );
  }

  function orphanRow(o: Orphan): HTMLElement {
    return h(
      "a",
      { href: historyUrl(o.path), "data-nav": true, class: "attachment-row" },
      tile(null, o.path, true),
      h(
        "span",
        { class: "attachment-info" },
        h("span", { class: "item-head" }, h("span", { class: "item-name" }, noteName(o.path)), noteFolder(o.path) && h("span", { class: "item-folder" }, noteFolder(o.path))),
        h("span", { class: "item-text" }, `Removed outside Markling · last version ${dayLabel(o.modified).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}`),
      ),
    );
  }

  /** One delete: what it holds, Restore (a note's files ticked, to leave some), Open, Delete forever. */
  function showEntry(e: Entry): void {
    const note = e.notes[0];
    const problem = h("p", { class: "error", role: "alert" });
    const boxes = new Map<string, HTMLInputElement>();
    const fileList =
      e.files.length > (note ? 0 : 1)
        ? h(
            "fieldset",
            { class: "bin-files" },
            h("legend", {}, note ? `Deleted with it (${e.files.length})` : `Files (${e.files.length})`),
            ...e.files.map((f) => {
              const box = h("input", { type: "checkbox", checked: true });
              boxes.set(f.path, box);
              return h("label", { class: "dialog-check" }, box, h("span", {}, baseName(f.path), h("span", { class: "muted" }, ` ${folderOf(f.path)} · ${formatSize(f.size)}`)));
            }),
          )
        : null;
    const single = !note && e.files.length === 1 ? e.files[0]! : null;
    const restore = h("button", { type: "submit", class: "primary" }, "Restore");
    const dialog = h(
      "dialog",
      { class: "dialog bin-dialog", "aria-labelledby": "bin-title" },
      h(
        "form",
        { class: "form", onsubmit: (ev: Event) => (ev.preventDefault(), void doRestore()) },
        dialogHead("bin-title", note ? noteName(note.path) : single ? baseName(single.path) : `${e.files.length} files`, () => dialog.close()),
        single && isImageName(single.path) && h("img", { class: "attachment-preview", src: binFileUrl(e.id, single.path), alt: baseName(single.path) }),
        h(
          "p",
          { class: "muted" },
          `${note ? noteFolder(note.path) || "Top of the notes folder" : folderOf(e.files[0]!.path) || "Top of the notes folder"}. ${deletedText(e.time)} by ${sourceText(e.source)}; ${daysLeft(e.time, keepMs).toLowerCase()}.`,
          single ? ` ${formatSize(single.size)}. ` : " ",
          single && h("a", { href: binFileUrl(e.id, single.path), target: "_blank", rel: "noopener" }, "Open"),
          note && h("a", { href: historyUrl(note.path, e.id), "data-nav": true, onclick: () => dialog.close() }, `Open (${note.versions} ${note.versions === 1 ? "version" : "versions"})`),
        ),
        fileList,
        problem,
        h(
          "div",
          { class: "dialog-actions" },
          // The bin's icon, as Delete elsewhere: a label this long leaves Cancel and Restore no room on a phone.
          h(
            "button",
            {
              type: "button",
              class: "danger icon-only dialog-aside",
              "aria-label": "Delete forever…",
              title: "Delete forever…",
              onclick: () => (dialog.close(), confirmForever(e)),
            },
            icon(BIN_ICON),
          ),
          h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"),
          restore,
        ),
      ),
    );
    dialog.addEventListener("close", () => dialog.remove());

    async function doRestore(): Promise<void> {
      const unticked = [...boxes].filter(([, b]) => !b.checked).map(([p]) => p);
      const only = unticked.length ? [...e.notes.map((n) => n.path), ...e.files.map((f) => f.path).filter((p) => !unticked.includes(p))] : undefined;
      if (only && !only.length) return void (problem.textContent = "Tick at least one file to restore.");
      restore.disabled = true;
      problem.textContent = "";
      try {
        const result = await restoreFromBin(e.id, only);
        restore.disabled = false;
        if (!result) return;
        dialog.close();
        const restored = result.notes[0];
        showToast(restoredText(result), restored ? { action: { label: "Open", href: noteUrl(restored.to) } } : {});
        await load();
      } catch (err) {
        restore.disabled = false;
        problem.textContent = restoreError(err);
      }
    }

    content.append(dialog);
    dialog.showModal();
  }

  function confirmForever(e: Entry): void {
    const note = e.notes[0];
    // "Delete", as the title asks "Delete forever?": the longer label breaks beside Cancel on a phone.
    const remove = h("button", { type: "button", class: "danger" }, "Delete");
    const problem = h("p", { class: "error", role: "alert" });
    const what = note
      ? `"${noteName(note.path)}", all its versions${e.files.length ? ` and the ${e.files.length} ${e.files.length === 1 ? "file" : "files"} deleted with it` : ""}`
      : e.files.length === 1
        ? `"${baseName(e.files[0]!.path)}"`
        : `these ${e.files.length} files`;
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "forever-title" },
      h("h2", { id: "forever-title" }, "Delete forever?"),
      h("p", {}, `${what[0]!.toUpperCase()}${what.slice(1)} will be deleted. This cannot be undone.`),
      problem,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("DELETE", `/api/bin?id=${encodeURIComponent(e.id)}`);
        dialog.close();
        showToast("Deleted forever.");
        await load();
      } catch (err) {
        remove.disabled = false;
        problem.textContent = errorMessage(err);
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  const content = h(
    "section",
    { class: "attachments bin" },
    banner,
    h("div", { class: "search-form" }, filter),
    h("div", { class: "attachment-controls" }, h("div", { class: "segmented", role: "group", "aria-label": "Show" }, allButton, notesButton, filesButton)),
    summary,
    list,
  );

  void load();
  return { title: "Bin", content };
}

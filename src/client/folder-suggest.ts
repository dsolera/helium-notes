/**
 * Folder suggestions under a Folder field (the New note and Rename dialogs), drawn like the
 * editor's tag and link suggestions (editor.ts): the app's font and colours, rows tall enough to
 * tap, the typed part in bold, a detail (such as its number of notes) at the right. A native `<datalist>`
 * cannot be styled, and looks different in every browser.
 */
import { t } from "../shared/i18n";
import { h } from "./dom";
import { noteFolder } from "../shared/links";

/** A folder to suggest, with what to show at its right ("3 notes"), if anything. */
export interface FolderOption {
  folder: string;
  detail?: string;
}

/** "1 note", "3 files", in the interface's language. */
export const countNotes = (n: number) => t("count.notes", { count: n });
export const countFiles = (n: number) => t("count.files", { count: n });

/**
 * Every folder of these notes, and every folder above one, with its number of notes (those under
 * it too), by name; and `folders`, which may hold no notes (an empty shared folder, Requirements:
 * 55), with those above them.
 */
export function folderOptions(paths: readonly string[], folders: readonly string[] = []): FolderOption[] {
  const counts = new Map<string, number>();
  const add = (folder: string, n: number) => {
    const parts = folder.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join("/");
      counts.set(name, (counts.get(name) ?? 0) + n);
    }
  };
  for (const path of paths) add(noteFolder(path), 1);
  for (const folder of folders) add(folder, 0);
  return [...counts].map(([folder, n]) => ({ folder, detail: countNotes(n) })).sort((a, b) => a.folder.localeCompare(b.folder));
}

/** A suggestion, with where the typed text is in it (to show in bold). */
export interface FolderMatch extends FolderOption {
  from: number;
  to: number;
}

/**
 * The folders containing `typed`, ignoring case: those starting with it first, then those with a
 * level starting with it (`cli` finds `Work/Clients`), then the others, each by name. Empty:
 * every folder.
 */
export function matchFolders(options: readonly FolderOption[], typed: string): FolderMatch[] {
  const t = typed.trim().replace(/^\/+/, "").toLowerCase();
  if (!t) return options.map((o) => ({ ...o, from: 0, to: 0 }));
  const ranked: { match: FolderMatch; rank: number }[] = [];
  for (const o of options) {
    const lower = o.folder.toLowerCase();
    const at = lower.startsWith(t) ? 0 : lower.indexOf("/" + t) >= 0 ? lower.indexOf("/" + t) + 1 : lower.indexOf(t);
    if (at < 0) continue;
    ranked.push({ match: { ...o, from: at, to: at + t.length }, rank: at === 0 ? 0 : lower[at - 1] === "/" ? 1 : 2 });
  }
  return ranked.sort((a, b) => a.rank - b.rank || a.match.folder.localeCompare(b.match.folder)).map((r) => r.match);
}

let lists = 0;

/**
 * Suggests folders under `input` while it has the focus: all of them at first, then those
 * matching what is typed. Arrow keys move through them, Enter or a tap takes one, Escape closes
 * the list (and only the list, not the dialog). `options` may arrive later (a fetch).
 * `openOnFocus: false`, for a field a dialog opens with: the list would cover the rest of it, so
 * it waits for a tap on the field, typing or an arrow key.
 */
export function suggestFolders(input: HTMLInputElement, options: FolderOption[] | Promise<FolderOption[]>, { openOnFocus = true } = {}): void {
  let all: FolderOption[] = Array.isArray(options) ? options : [];
  if (!Array.isArray(options)) options.then((o) => ((all = o), wanted && input === document.activeElement && refresh()), () => {});
  const id = `folder-suggestions-${++lists}`;
  const list = h("ul", { id, class: "suggest-list", role: "listbox", "aria-label": t("suggest.folders"), hidden: true });
  // After the field's label, not inside it, so the suggestions are not part of its name. Placed
  // when the list first opens: a field may be given its suggestions before it is in the page (a
  // dialog building its form), where there is nothing yet to place it after.
  const attach = () => {
    if (!list.isConnected) (input.closest("label") ?? input).after(list);
  };
  attach();
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", id);
  input.setAttribute("aria-expanded", "false");
  input.autocomplete = "off";

  let matches: FolderMatch[] = [];
  let active = -1;
  /** Whether something was typed since the field got the focus: until then, every folder. */
  let typed = false;
  /** Whether the list was asked for since the field got the focus: options arriving later open it. */
  let wanted = false;
  /** Escape closed the list: the dialog stays open. */
  let escaped = false;

  const isOpen = () => !list.hidden;

  function refresh(): void {
    matches = matchFolders(all, typed ? input.value : "");
    if (!matches.length || (matches.length === 1 && matches[0]!.folder === input.value.trim())) return close();
    active = typed ? 0 : -1;
    list.replaceChildren(
      ...matches.map((m, i) =>
        h(
          "li",
          { id: `${id}-${i}`, role: "option", "aria-selected": "false", onpointerdown: (e: Event) => e.preventDefault(), onclick: () => pick(i) },
          h("span", { class: "suggest-label" }, m.folder.slice(0, m.from), h("b", {}, m.folder.slice(m.from, m.to)), m.folder.slice(m.to)),
          ...(m.detail ? [h("span", { class: "suggest-detail" }, m.detail)] : []),
        ),
      ),
    );
    attach();
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    place();
    highlight();
  }

  function close(): void {
    list.hidden = true;
    active = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function highlight(): void {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    if (active < 0) return void input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-activedescendant", `${id}-${active}`);
    list.children[active]?.scrollIntoView({ block: "nearest" });
  }

  function pick(i: number): void {
    const m = matches[i];
    if (!m) return;
    input.value = m.folder;
    typed = true;
    close();
    // Not `input`, which would open the list again: what follows the field's value hears `change`.
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /**
   * Under the field, as wide as it, fixed to the screen (so the dialog does not clip it); above
   * it when there is more room there, as with a phone's keyboard open.
   */
  function place(): void {
    const r = input.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    const below = height - r.bottom - 8;
    const above = r.top - 8;
    list.style.left = `${r.left}px`;
    list.style.width = `${r.width}px`;
    const up = below < 180 && above > below;
    list.style.maxHeight = `${Math.min(240, Math.max(up ? above : below, 88))}px`;
    list.style.top = up ? "" : `${r.bottom + 4}px`;
    list.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : "";
  }

  input.addEventListener("focus", () => {
    typed = false;
    wanted = openOnFocus;
    if (wanted) refresh();
  });
  // A tap on the field, which may have the focus already.
  if (!openOnFocus) input.addEventListener("click", () => ((wanted = true), isOpen() || refresh()));
  input.addEventListener("blur", close);
  input.addEventListener("input", () => ((typed = wanted = true), refresh()));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      wanted = true;
      if (!isOpen()) return refresh();
      const step = e.key === "ArrowDown" ? 1 : -1;
      active = active < 0 ? (step > 0 ? 0 : matches.length - 1) : (active + step + matches.length) % matches.length;
      highlight();
    } else if (e.key === "Enter" && isOpen() && active >= 0) {
      // Taking what is already typed: Enter goes on to submit the form.
      if (matches[active]!.folder === input.value.trim()) return close();
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape" && isOpen()) {
      e.preventDefault();
      escaped = true;
      setTimeout(() => (escaped = false));
      close();
    } else if (e.key === "Tab") close();
  });
  // Escape on an open list closes only the list (some browsers cancel the dialog anyway).
  input.closest("dialog")?.addEventListener("cancel", (e) => {
    if (escaped) e.preventDefault();
  });
  const reposition = () => isOpen() && place();
  window.visualViewport?.addEventListener("resize", reposition);
  window.addEventListener("resize", reposition);
  input.closest("dialog")?.addEventListener("close", () => {
    window.visualViewport?.removeEventListener("resize", reposition);
    window.removeEventListener("resize", reposition);
  });
}

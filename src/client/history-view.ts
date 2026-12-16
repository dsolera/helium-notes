/**
 * A note's history (Requirements: 47), at `/settings/history?path=…`: its earlier versions, newest
 * first, grouped by day, each with its time, who made it and how many lines it changed. A version
 * opens rendered, or as the changes from the note as it is now; Restore saves it as a new version
 * (so it can be undone too), and Delete this version takes it out of the history for good.
 *
 * A note in the bin (`&bin=<entry>`) or removed outside Markling (no note at its path) shows its
 * history read-only, with Restore and Delete forever for the whole note.
 */
import { api, ApiError, errorMessage } from "./api";
import { restoreError, restoreFromBin, restoredText, restoreOrphan } from "./bin-restore";
import { h } from "./dom";
import { createRenderer } from "./markdown";
import { drawIcons } from "./icon-draw";
import { showToast } from "./toast";
import { diffLines } from "../shared/line-diff";
import { noteFolder, noteName, noteUrl } from "../shared/links";
import type { NoteEntry, View, ViewContext } from "./views";

export const HISTORY_PAGE = "/settings/history";

/** One version, as the server lists it. */
interface Version {
  id: string;
  time: number;
  source: string;
  size: number;
  added: number;
  removed: number;
}

/** The address of a note's history; `bin`: the bin entry holding it. */
export function historyUrl(path: string, bin?: string): string {
  return `${HISTORY_PAGE}?path=${encodeURIComponent(path)}${bin ? `&bin=${encodeURIComponent(bin)}` : ""}`;
}

const two = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** A day's heading: Today, Yesterday, or the weekday and date. */
export function dayLabel(ms: number, now = new Date()): string {
  const day = new Date(ms);
  const today = isoDay(now);
  const yesterday = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (isoDay(day) === today) return "Today";
  if (isoDay(day) === yesterday) return "Yesterday";
  return `${new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(day)} ${isoDay(day)}`;
}

/** 14:05, in the device's time. */
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** Who made a version, in words: "outside" is a change made outside Markling, "existing" the note before it had a history. */
export function sourceText(source: string): string {
  if (source === "outside") return "Changed outside Markling";
  if (source === "existing") return "Already there";
  if (source === "import") return "Imported";
  return source;
}

/** +3 −1, or "no change in lines". */
function changeText(v: Version): string {
  if (!v.added && !v.removed) return "no lines changed";
  return [v.added && `+${v.added}`, v.removed && `−${v.removed}`].filter(Boolean).join(" ");
}

export function historyView(ctx: ViewContext): View {
  const params = new URLSearchParams(location.search);
  const path = params.get("path") ?? "";
  const bin = params.get("bin");
  const name = noteName(path);
  const folder = noteFolder(path);
  const enc = encodeURIComponent(path);

  let versions: Version[] = [];
  /** The note as it is now (null: in the bin, or removed outside Markling). */
  let current: { content: string; version: string } | null = null;
  let notes: string[] = [];
  let files: string[] = [];
  const render = createRenderer();

  const banner = h("div", { class: "banners" });
  const body = h("div", { class: "history-body" });
  const heading = h(
    "p",
    { class: "history-note" },
    bin ? h("span", { class: "item-name" }, name) : h("a", { href: noteUrl(path), "data-nav": true, class: "item-name" }, name),
    folder && h("span", { class: "item-folder" }, ` ${folder}`),
  );
  const content = h("section", { class: "history" }, heading, banner, body);

  const versionUrl = (id: string) =>
    bin
      ? `/api/bin/version?id=${encodeURIComponent(bin)}&path=${enc}&version=${encodeURIComponent(id)}`
      : `/api/history/version?path=${enc}&id=${encodeURIComponent(id)}`;

  function error(text: string): void {
    banner.replaceChildren(h("div", { class: "banner error", role: "alert" }, h("p", {}, text)));
  }

  /** In the bin or removed outside Markling: the whole note restored, or deleted for good. */
  function binBanner(orphan: boolean): void {
    const restore = h("button", { type: "button", class: "primary" }, "Restore");
    const forever = h("button", { type: "button", class: "danger" }, "Delete forever");
    restore.addEventListener("click", async () => {
      restore.disabled = true;
      try {
        if (orphan) {
          const restored = await restoreOrphan(path);
          showToast(`Restored "${noteName(restored)}".`);
          ctx.navigate(noteUrl(restored));
          return;
        }
        const result = await restoreFromBin(bin!);
        restore.disabled = false;
        if (!result) return;
        showToast(restoredText(result));
        const note = result.notes[0];
        ctx.navigate(note ? noteUrl(note.to) : "/settings/bin");
      } catch (err) {
        restore.disabled = false;
        error(orphan && err instanceof ApiError && err.code === "exists" ? "A note has this name again: open it instead." : restoreError(err));
      }
    });
    forever.addEventListener("click", () => confirmForever(orphan));
    const when = versions[0] ? `${dayLabel(versions[0].time)}, ${clock(versions[0].time)}` : "";
    banner.replaceChildren(
      h(
        "div",
        { class: "banner" },
        h("p", {}, orphan ? `This note was removed outside Markling; its history is kept${when ? ` (last version ${when})` : ""}.` : "This note is in the bin."),
        h("div", { class: "banner-actions" }, forever, restore),
      ),
    );
  }

  function confirmForever(orphan: boolean): void {
    // "Delete", as the title asks "Delete forever?": the longer label breaks beside Cancel on a phone.
    const remove = h("button", { type: "button", class: "danger" }, "Delete");
    const problem = h("p", { class: "error", role: "alert" });
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "forever-title" },
      h("h2", { id: "forever-title" }, "Delete forever?"),
      h("p", {}, `"${name}" and all its versions will be deleted. This cannot be undone.`),
      problem,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("DELETE", orphan ? `/api/bin/orphan?path=${enc}` : `/api/bin?id=${encodeURIComponent(bin!)}`);
        dialog.close();
        showToast(`Deleted "${name}" forever.`);
        ctx.navigate("/settings/bin");
      } catch (err) {
        remove.disabled = false;
        problem.textContent = errorMessage(err);
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  async function load(): Promise<void> {
    try {
      const [listed, note, list] = await Promise.all([
        api<{ versions: Version[] }>("GET", bin ? `/api/bin/versions?id=${encodeURIComponent(bin)}&path=${enc}` : `/api/history?path=${enc}`),
        bin
          ? Promise.resolve(null)
          : api<{ content: string; version: string }>("GET", `/api/note?path=${enc}`).catch((err) => {
              if (err instanceof ApiError && err.status === 404) return null;
              throw err;
            }),
        api<{ notes: NoteEntry[]; files: string[] }>("GET", "/api/notes").catch(() => ({ notes: [] as NoteEntry[], files: [] as string[] })),
      ]);
      versions = listed.versions;
      current = note;
      notes = list.notes.map((n) => n.path);
      files = list.files ?? [];
    } catch (err) {
      error(errorMessage(err));
      return;
    }
    if (bin) binBanner(false);
    else if (!current && versions.length) binBanner(true);
    showList();
  }

  /** The versions, newest first, under a heading for each day. */
  function showList(): void {
    window.scrollTo(0, 0);
    if (!versions.length) {
      body.replaceChildren(
        h("p", { class: "muted" }, bin ? "This note is no longer in the bin." : "No earlier versions yet: they are kept from the first change made in Markling."),
      );
      return;
    }
    const days = new Map<string, Version[]>();
    for (const v of versions) {
      const label = dayLabel(v.time);
      days.set(label, [...(days.get(label) ?? []), v]);
    }
    body.replaceChildren(
      h("p", { class: "search-status muted" }, `${versions.length} ${versions.length === 1 ? "version" : "versions"}. Older ones are thinned out as they age.`),
      ...[...days].map(([label, list]) =>
        h(
          "section",
          { class: "history-day" },
          h("h2", { class: "history-day-title" }, label),
          h(
            "ul",
            { class: "item-list" },
            ...list.map((v) =>
              h(
                "li",
                {},
                h(
                  "a",
                  {
                    href: "#",
                    class: "history-row",
                    onclick: (e: MouseEvent) => {
                      e.preventDefault();
                      void showVersion(v);
                    },
                  },
                  h("span", { class: "history-time" }, clock(v.time)),
                  h(
                    "span",
                    { class: "history-info" },
                    h("span", { class: "item-name" }, sourceText(v.source), v === versions[0] && !bin && current && h("span", { class: "history-latest" }, "Latest")),
                    h("span", { class: "item-text" }, changeText(v)),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /** One version: rendered, or the changes from the note as it is now (the latest version in the bin). */
  async function showVersion(v: Version): Promise<void> {
    let text: string;
    try {
      ({ content: text } = await api<{ content: string }>("GET", versionUrl(v.id)));
    } catch (err) {
      error(errorMessage(err));
      return;
    }
    banner.replaceChildren();
    const isCurrent = current !== null && text === current.content;
    // What the changes are counted from: the note now, or in the bin its latest version.
    const latest = current?.content ?? (v === versions[0] ? null : await api<{ content: string }>("GET", versionUrl(versions[0]!.id)).then((r) => r.content, () => null));
    const viewButton = h("button", { type: "button", "aria-pressed": "true" }, "Version");
    // Short labels: two longer ones are wider than a phone (the key under them says what is compared).
    const changesButton = h("button", { type: "button", "aria-pressed": "false" }, "Changes");
    const shown = h("div", { class: "history-shown" });

    function showRendered(): void {
      viewButton.setAttribute("aria-pressed", "true");
      changesButton.setAttribute("aria-pressed", "false");
      const article = h("article", { class: "markdown" });
      // Safe: the renderer escapes all text and drops raw HTML (markdown.ts). Fenced blocks are
      // shown as written: a widget would list today's notes, not the version's, and diagrams,
      // formulas and coloured code are not drawn here. Icons are, as part of the text.
      article.innerHTML = render(text, { path, notes, files, fencesAsWritten: true });
      article.querySelectorAll<HTMLInputElement>(".task-checkbox").forEach((b) => (b.disabled = true));
      shown.replaceChildren(article);
      drawIcons(article);
    }

    function showChanges(): void {
      viewButton.setAttribute("aria-pressed", "false");
      changesButton.setAttribute("aria-pressed", "true");
      if (latest === null || latest === text) {
        shown.replaceChildren(h("p", { class: "muted" }, current ? "The note is the same as this version now." : "This is the latest version."));
        return;
      }
      // From this version to the note now: what restoring it would take away (−) and bring back (+) reversed.
      const lines = diffLines(latest, text);
      shown.replaceChildren(
        h(
          "p",
          { class: "muted history-diff-key" },
          current
            ? "This version compared with the note as it is now. + marks lines only in this version: restoring it brings them back. − marks lines only in the note now: restoring this version removes them."
            : "This version compared with the latest one. + marks lines only in this version; − marks lines only in the latest version.",
        ),
        h(
          "pre",
          { class: "history-diff" },
          ...lines.map((l) => h("span", { class: `diff-${l.kind}` }, `${l.kind === "added" ? "+ " : l.kind === "removed" ? "− " : "  "}${l.text}\n`)),
        ),
      );
    }
    viewButton.addEventListener("click", showRendered);
    changesButton.addEventListener("click", showChanges);

    const actions: HTMLElement[] = [];
    if (current && !isCurrent) {
      const restore = h("button", { type: "button", class: "primary" }, "Restore this version");
      restore.addEventListener("click", async () => {
        restore.disabled = true;
        try {
          // A save like any other, from where the note is now: a new version, which can be undone too.
          await api("PUT", `/api/note?path=${enc}`, { content: text, base: current!.version, edit: `restore-${Date.now()}` });
          showToast(`Restored the version of ${dayLabel(v.time).replace(/^[A-Z]/, (c) => c.toLowerCase())} at ${clock(v.time)}.`);
          ctx.navigate(noteUrl(path));
        } catch (err) {
          restore.disabled = false;
          error(err instanceof ApiError && err.code === "conflict" ? "The note was changed meanwhile: open this page again to see it." : errorMessage(err));
        }
      });
      actions.push(restore);
    }
    const copy = h("button", { type: "button" }, "Copy text");
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(text).then(
        () => showToast("Copied this version's text."),
        () => error("The text could not be copied here."),
      );
    });
    actions.push(copy);
    if (!bin && !(versions.length === 1 && !current)) {
      const remove = h("button", { type: "button", class: "danger" }, "Delete this version…");
      remove.addEventListener("click", () => confirmDelete(v));
      actions.unshift(remove);
    }

    const back = h("button", { type: "button", class: "history-back" }, "‹ All versions");
    back.addEventListener("click", () => {
      if (bin) binBanner(false);
      else if (!current) binBanner(true);
      showList();
    });
    body.replaceChildren(
      back,
      h("h2", { class: "history-version-title" }, `${dayLabel(v.time)}, ${clock(v.time)}`),
      h("p", { class: "muted" }, `${sourceText(v.source)} · ${changeText(v)}${isCurrent ? " · the note now" : ""}`),
      h("div", { class: "segmented", role: "group", "aria-label": "Show" }, viewButton, changesButton),
      shown,
      h("div", { class: "history-actions" }, ...actions),
    );
    showRendered();
    window.scrollTo(0, 0);
  }

  function confirmDelete(v: Version): void {
    const remove = h("button", { type: "button", class: "danger" }, "Delete");
    const problem = h("p", { class: "error", role: "alert" });
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "version-delete-title" },
      h("h2", { id: "version-delete-title" }, "Delete this version?"),
      h("p", {}, `The version of ${dayLabel(v.time).replace(/^[A-Z]/, (c) => c.toLowerCase())} at ${clock(v.time)} will be deleted for good: use it to take something out of the history. The note itself is not changed.`),
      problem,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, "Cancel"), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("DELETE", `/api/history/version?path=${enc}&id=${encodeURIComponent(v.id)}`);
        dialog.close();
        showToast("Deleted that version.");
        versions = versions.filter((x) => x.id !== v.id);
        showList();
      } catch (err) {
        remove.disabled = false;
        problem.textContent = errorMessage(err);
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    content.append(dialog);
    dialog.showModal();
  }

  void load();
  return { title: "History", content };
}

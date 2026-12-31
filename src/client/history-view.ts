/**
 * A note's history (Requirements: 47), at `/settings/history?path=…`: its earlier versions, newest
 * first, grouped by day, each with its time, who made it and how many lines it changed. A version
 * opens rendered, or as the changes since it, up to the note as it is now (or, switched, what
 * restoring it would change); Older and Newer (← →) step through the versions. Restore saves it as
 * a new version (so it can be undone too), and Delete this version takes it out of the history for
 * good. The latest version, when it is the note as it is now, opens the note itself.
 *
 * A note in the bin (`&bin=<entry>`) or removed outside Helium Notes (no note at its path) shows its
 * history read-only, with Restore and Delete forever for the whole note.
 */
import { t } from "../shared/i18n";
import { formatDate, formatTime, isoDate } from "../shared/format";
import { api, ApiError, errorMessage } from "./api";
import { restoreError, restoreFromBin, restoredText, restoreOrphan } from "./bin-restore";
import { messageBanner } from "./banner";
import { h } from "./dom";
import { externalImages } from "./external-images";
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


/** A day's heading: Today, Yesterday, or the weekday and date. */
export function dayLabel(ms: number, now = new Date()): string {
  const day = isoDate(ms);
  if (day === isoDate(now)) return t("history.today");
  if (day === isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t("history.yesterday");
  return formatDate(ms, { weekday: true });
}

/** A version's time inside a sentence: "today at 14:05", "yesterday at 09:30", "Wed 2026-12-09 at 18:00". */
export function versionWhen(ms: number, now = new Date()): string {
  const day = isoDate(ms);
  const time = clock(ms);
  if (day === isoDate(now)) return t("history.todayAt", { time });
  if (day === isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t("history.yesterdayAt", { time });
  return t("history.dateAt", { date: formatDate(ms, { weekday: true }), time });
}

/** 14:05, in the device's time (shared/format.ts). */
const clock = (ms: number) => formatTime(ms);

/** Who made a version, in words: "outside" is a change made outside Helium Notes, "existing" the note before it had a history. */
export function sourceText(source: string): string {
  if (source === "outside") return t("history.outside");
  if (source === "existing") return t("history.existing");
  if (source === "import") return t("history.imported");
  return source;
}

/** +3 −1, or "no change in lines". */
function changeText(v: Version): string {
  if (!v.added && !v.removed) return t("history.noLines");
  return [v.added && `+${v.added}`, v.removed && `−${v.removed}`].filter(Boolean).join(" ");
}

/** How a version is shown, kept while stepping through versions and across visits. */
let shownAs: "version" | "changes" = "version";
/** Changes since the version (forward), or what restoring it would change (back). */
let changesBack = false;

export function historyView(ctx: ViewContext): View {
  const params = new URLSearchParams(location.search);
  const path = params.get("path") ?? "";
  const bin = params.get("bin");
  const name = noteName(path);
  const folder = noteFolder(path);
  const enc = encodeURIComponent(path);

  let versions: Version[] = [];
  /** How long versions are kept (`history.max-age`); null in the bin, whose histories are not thinned. */
  let maxAgeMs: number | null = null;
  /** The note as it is now (null: in the bin, or removed outside Helium Notes). */
  let current: { content: string; version: string } | null = null;
  let notes: string[] = [];
  let files: string[] = [];
  /** Whether the latest version is the note as it is now: its row then opens the note. */
  let latestIsNote = false;
  /** The version shown, for ← and →; null on the list. */
  let open: Version | null = null;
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
    banner.replaceChildren(messageBanner("error", text));
  }

  /** In the bin or removed outside Helium Notes: the whole note restored, or deleted for good. */
  function binBanner(orphan: boolean): void {
    const restore = h("button", { type: "button", class: "primary" }, t("bin.restore"));
    const forever = h("button", { type: "button", class: "danger" }, t("bin.deleteForever"));
    restore.addEventListener("click", async () => {
      restore.disabled = true;
      try {
        if (orphan) {
          const restored = await restoreOrphan(path);
          showToast(t("bin.restoredNote", { name: noteName(restored) }));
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
        error(orphan && err instanceof ApiError && err.code === "exists" ? t("history.nameTaken") : restoreError(err));
      }
    });
    forever.addEventListener("click", () => confirmForever(orphan));
    const when = versions[0] ? `${dayLabel(versions[0].time)}, ${clock(versions[0].time)}` : "";
    banner.replaceChildren(
      messageBanner("notice", orphan ? (when ? t("history.removedOutsideLast", { when }) : t("history.removedOutside")) : t("history.inBin"), {
        actions: [forever, restore],
      }),
    );
  }

  function confirmForever(orphan: boolean): void {
    // "Delete", as the title asks "Delete forever?": the longer label breaks beside Cancel on a phone.
    const remove = h("button", { type: "button", class: "danger" }, t("delete.delete"));
    const problem = h("p", { class: "error", role: "alert" });
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "forever-title" },
      h("h2", { id: "forever-title" }, t("bin.deleteForeverTitle")),
      h("p", {}, t("history.foreverText", { name })),
      problem,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("common.cancel")), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("DELETE", orphan ? `/api/bin/orphan?path=${enc}` : `/api/bin?id=${encodeURIComponent(bin!)}`);
        dialog.close();
        showToast(t("history.deletedForever", { name }));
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
        api<{ versions: Version[]; maxAgeMs?: number }>("GET", bin ? `/api/bin/versions?id=${encodeURIComponent(bin)}&path=${enc}` : `/api/history?path=${enc}`),
        bin
          ? Promise.resolve(null)
          : api<{ content: string; version: string }>("GET", `/api/note?path=${enc}`).catch((err) => {
              if (err instanceof ApiError && err.status === 404) return null;
              throw err;
            }),
        api<{ notes: NoteEntry[]; files: string[] }>("GET", "/api/notes").catch(() => ({ notes: [] as NoteEntry[], files: [] as string[] })),
      ]);
      versions = listed.versions;
      maxAgeMs = listed.maxAgeMs ?? null;
      current = note;
      notes = list.notes.map((n) => n.path);
      files = list.files ?? [];
    } catch (err) {
      error(errorMessage(err));
      return;
    }
    if (current && versions[0]) {
      latestIsNote = await api<{ content: string }>("GET", versionUrl(versions[0].id)).then(
        (r) => r.content === current!.content,
        () => false,
      );
    }
    if (bin) binBanner(false);
    else if (!current && versions.length) binBanner(true);
    showList();
  }

  /** The versions before and after `v` (older and newer), or null at either end. */
  const neighbours = (v: Version) => {
    const i = versions.indexOf(v);
    return { older: versions[i + 1] ?? null, newer: i > 0 ? versions[i - 1]! : null };
  };

  /** The versions, newest first, under a heading for each day. */
  function showList(): void {
    open = null;
    window.scrollTo(0, 0);
    if (!versions.length) {
      body.replaceChildren(
        h("p", { class: "muted" }, bin ? t("history.notInBin") : t("history.none")),
      );
      return;
    }
    const days = new Map<string, Version[]>();
    for (const v of versions) {
      const label = dayLabel(v.time);
      days.set(label, [...(days.get(label) ?? []), v]);
    }
    const summary = [t("history.count", { count: versions.length })];
    if (maxAgeMs !== null) summary.push(t("history.kept", { count: Math.round(maxAgeMs / 86_400_000) }));
    body.replaceChildren(
      h("p", { class: "search-status muted" }, summary.join(" ")),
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
                  // The latest version, when it is the note now, opens the note itself.
                  v === versions[0] && latestIsNote
                    ? { href: noteUrl(path), "data-nav": true, class: "history-row", title: t("history.openNote") }
                    : {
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
                    h("span", { class: "item-name" }, sourceText(v.source), v === versions[0] && !bin && current && h("span", { class: "history-latest" }, t("history.latest"))),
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
    open = v;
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
    if (open !== v) return;
    const viewButton = h("button", { type: "button", "aria-pressed": "true" }, t("history.version"));
    // Short labels: two longer ones are wider than a phone (the key under them says what is compared).
    const changesButton = h("button", { type: "button", "aria-pressed": "false" }, t("history.changes"));
    const shown = h("div", { class: "history-shown" });

    function showRendered(): void {
      shownAs = "version";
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
      externalImages(article, false);
    }

    function showChanges(): void {
      shownAs = "changes";
      viewButton.setAttribute("aria-pressed", "false");
      changesButton.setAttribute("aria-pressed", "true");
      if (latest === null || latest === text) {
        shown.replaceChildren(h("p", { class: "muted" }, current ? t("history.sameNow") : t("history.isLatest")));
        return;
      }
      // Forward: from this version to the note now (or the latest version), what was added (+) and
      // removed (−) since. Back: from the note now to this version, what restoring it would do.
      const lines = changesBack ? diffLines(latest, text) : diffLines(text, latest);
      const flip = h(
        "button",
        {
          type: "button",
          class: "link-button history-flip",
          onclick: () => {
            changesBack = !changesBack;
            showChanges();
          },
        },
        // One short word both ways: the key before it says which way the changes are shown.
        t("history.reverse"),
      );
      const key = changesBack ? (current ? t("history.keyNow") : t("history.keyLatest")) : current ? t("history.keySinceNow") : t("history.keySinceLatest");
      shown.replaceChildren(
        h("p", { class: "muted history-diff-key" }, key, " ", flip),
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
      const restore = h("button", { type: "button", class: "primary" }, t("history.restoreVersion"));
      restore.addEventListener("click", async () => {
        restore.disabled = true;
        try {
          // A save like any other, from where the note is now: a new version, which can be undone too.
          await api("PUT", `/api/note?path=${enc}`, { content: text, base: current!.version, edit: `restore-${Date.now()}` });
          showToast(t("history.restored", { when: versionWhen(v.time) }));
          ctx.navigate(noteUrl(path));
        } catch (err) {
          restore.disabled = false;
          error(err instanceof ApiError && err.code === "conflict" ? t("history.changedMeanwhile") : errorMessage(err));
        }
      });
      actions.push(restore);
    }
    const copy = h("button", { type: "button" }, t("history.copy"));
    copy.addEventListener("click", () => {
      void navigator.clipboard?.writeText(text).then(
        () => showToast(t("history.copied")),
        () => error(t("history.copyFailed")),
      );
    });
    actions.push(copy);
    if (!bin && !(versions.length === 1 && !current)) {
      const remove = h("button", { type: "button", class: "danger" }, t("history.deleteVersion"));
      remove.addEventListener("click", () => confirmDelete(v));
      actions.unshift(remove);
    }

    // Older and Newer: the next newer, when it is the note now, opens the note.
    const { older, newer } = neighbours(v);
    const step = (label: string, to: Version | null, cls: string) => {
      if (to && to === versions[0] && latestIsNote) return h("a", { href: noteUrl(path), "data-nav": true, class: `button-link ${cls}` }, t("history.noteNow"));
      const b = h("button", { type: "button", class: cls, disabled: !to }, label);
      if (to) b.addEventListener("click", () => void showVersion(to));
      return b;
    };
    const steps = h("div", { class: "history-steps" }, step(t("history.older"), older, "history-older"), step(t("history.newer"), newer, "history-newer"));

    const back = h("button", { type: "button", class: "history-back" }, t("history.all"));
    back.addEventListener("click", () => {
      if (bin) binBanner(false);
      else if (!current) binBanner(true);
      showList();
    });
    body.replaceChildren(
      h("div", { class: "history-nav" }, back, steps),
      h("h2", { class: "history-version-title" }, `${dayLabel(v.time)}, ${clock(v.time)}`),
      h("p", { class: "muted" }, [sourceText(v.source), changeText(v), ...(isCurrent ? [t("history.theNoteNow")] : [])].join(" · ")),
      h("div", { class: "segmented", role: "group", "aria-label": t("widget.show") }, viewButton, changesButton),
      shown,
      h("div", { class: "history-actions" }, ...actions),
    );
    if (shownAs === "changes") showChanges();
    else showRendered();
    window.scrollTo(0, 0);
  }

  /** ← and → step to the older and newer version while one is shown. */
  function onKey(e: KeyboardEvent): void {
    if (!open || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const button = body.querySelector<HTMLElement>(e.key === "ArrowLeft" ? ".history-older" : ".history-newer");
    if (!button || (button instanceof HTMLButtonElement && button.disabled)) return;
    e.preventDefault();
    button.click();
  }
  document.addEventListener("keydown", onKey);

  function confirmDelete(v: Version): void {
    const remove = h("button", { type: "button", class: "danger" }, t("delete.delete"));
    const problem = h("p", { class: "error", role: "alert" });
    const dialog = h(
      "dialog",
      { class: "dialog confirm-dialog", "aria-labelledby": "version-delete-title" },
      h("h2", { id: "version-delete-title" }, t("history.deleteVersionTitle")),
      h("p", {}, t("history.deleteVersionText", { when: versionWhen(v.time) })),
      problem,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", autofocus: true, onclick: () => dialog.close() }, t("common.cancel")), remove),
    );
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("DELETE", `/api/history/version?path=${enc}&id=${encodeURIComponent(v.id)}`);
        dialog.close();
        showToast(t("history.versionDeleted"));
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
  return { title: t("note.history"), content, dispose: () => document.removeEventListener("keydown", onKey) };
}

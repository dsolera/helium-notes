/**
 * Restoring from the bin (Requirements: 47), shared by the Bin page, a note's history, the Undo
 * of a delete and the page of a deleted note's link. When a path is taken by something else, a
 * dialog asks, for each, Keep both (the restored one numbered) or Replace (the one there goes to
 * the bin), neither chosen beforehand: nothing is lost either way.
 */
import { t } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { noteFolder, noteName } from "../shared/links";

export interface Clash {
  path: string;
  kind: "note" | "file";
  links: number;
}

export interface Restored {
  notes: { from: string; to: string }[];
  files: { from: string; to: string }[];
  warnings: { path: string; notes: number }[];
}

/** The last segment of a path. */
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "Garden plan" in Projects, "photo.jpg" in Projects/Attachments. */
function described(clash: Clash): string {
  const name = clash.kind === "note" ? noteName(clash.path) : baseName(clash.path);
  const folder = clash.kind === "note" ? noteFolder(clash.path) : clash.path.slice(0, Math.max(0, clash.path.lastIndexOf("/")));
  return folder ? t("delete.nameInFolder", { name, folder }) : t("delete.name", { name });
}

/**
 * Asks what to do with each clash. Answers the choices, or null when cancelled. Restore stays
 * dimmed until every one has an answer.
 */
function askChoices(clashes: Clash[]): Promise<Record<string, "keep" | "replace"> | null> {
  return new Promise((resolve) => {
    const choices: Record<string, "keep" | "replace"> = {};
    const submit = h("button", { type: "submit", class: "primary", disabled: true }, t("bin.restore"));
    const update = () => (submit.disabled = clashes.some((c) => !choices[c.path]));
    let n = 0;
    const items = clashes.map((clash) => {
      const group = `clash-${++n}`;
      const note = clash.kind === "note";
      const radio = (value: "keep" | "replace", label: string, detail: string) =>
        h(
          "label",
          { class: "dialog-check clash-choice" },
          h("input", {
            type: "radio",
            name: group,
            value,
            onchange: () => {
              choices[clash.path] = value;
              update();
            },
          }),
          h("span", {}, h("strong", {}, label), h("span", { class: "muted" }, ` ${detail}`)),
        );
      return h(
        "fieldset",
        { class: "clash" },
        h("legend", {}, described(clash)),
        h(
          "p",
          { class: "muted" },
          clash.links
            ? note
              ? t("restore.noteTakenLinked", { count: clash.links })
              : t("restore.fileTakenLinked", { count: clash.links })
            : note
              ? t("restore.noteTaken")
              : t("restore.fileTaken"),
        ),
        radio("keep", t("restore.keepBoth"), note ? t("restore.keepBothNote") : t("restore.keepBothFile")),
        radio(
          "replace",
          t("restore.replace"),
          note ? (clash.links ? t("restore.replaceNoteLinked") : t("restore.replaceNote")) : clash.links ? t("restore.replaceFileLinked") : t("restore.replaceFile"),
        ),
      );
    });
    const dialog = h(
      "dialog",
      { class: "dialog clash-dialog", "aria-labelledby": "clash-title" },
      h(
        "form",
        {
          class: "form",
          onsubmit: (e: Event) => {
            e.preventDefault();
            done = true;
            dialog.close();
            resolve(choices);
          },
        },
        dialogHead("clash-title", clashes.length === 1 ? t("restore.nameTaken") : t("restore.namesTaken"), () => dialog.close()),
        ...items,
        h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
      ),
    );
    let done = false;
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (!done) resolve(null);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Restores a bin entry (`only`: some of its paths), asking about taken paths. Answers what was
 * restored, or null when cancelled; throws other errors (the entry gone: `not_found`).
 */
export async function restoreFromBin(id: string, only?: string[]): Promise<Restored | null> {
  try {
    return await api<Restored>("POST", "/api/bin/restore", { id, ...(only ? { only } : {}) });
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "clash") throw err;
    const choices = await askChoices((err.data as { clashes: Clash[] }).clashes);
    if (!choices) return null;
    return api<Restored>("POST", "/api/bin/restore", { id, choices, ...(only ? { only } : {}) });
  }
}

/** What a restore did, in a sentence: the warnings about links by name included. */
export function restoredText(result: Restored): string {
  const note = result.notes[0];
  const files = result.files.length;
  const restored = (from: string, to: string) => (to !== from ? t("restore.nameAs", { name: noteName(from), as: noteName(to) }) : t("delete.name", { name: noteName(from) }));
  const what = note
    ? files
      ? t("restore.restoredWith", { note: restored(note.from, note.to), count: files })
      : t("restore.restored", { note: restored(note.from, note.to) })
    : files === 1
      ? result.files[0]!.to !== result.files[0]!.from
        ? t("restore.fileNumbered", { name: baseName(result.files[0]!.to) })
        : t("restore.restored", { note: t("delete.name", { name: baseName(result.files[0]!.to) }) })
      : t("restore.files", { count: files });
  const warned = result.warnings.map((w) => t("restore.linksByName", { count: w.notes, name: baseName(w.path) }));
  return [what, ...warned].join(" ");
}

/** A message for a restore that failed. */
export function restoreError(err: unknown): string {
  return err instanceof ApiError && err.code === "not_found" ? t("restore.gone") : errorMessage(err);
}

/** Writes back a note removed outside Helium Notes, from its history. Answers its path. */
export async function restoreOrphan(path: string): Promise<string> {
  const { path: restored } = await api<{ path: string }>("POST", "/api/bin/orphan/restore", { path });
  return restored;
}

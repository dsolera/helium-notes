/**
 * The Widget dialog (Requirements: 27): a widget's kind, search (or tags) and settings as a form,
 * with a live preview, so none of them has to be remembered. Opened by Configure… on a widget's
 * opening line (widget-completion.ts), it starts from the block as written; Insert or Update
 * hands back the kind, settings and body, which the editor writes as one change.
 *
 * - Each setting's control comes from its description (shared/widgets.ts): buttons for a choice
 *   (with All or Default when leaving it out means something else), a number, a text field.
 * - A new (empty) query widget offers ready-made starts: Todo, This week, Pinned, Recently changed.
 * - The preview is the widget itself, drawn by widget-view.ts a moment after each change, read
 *   only: tasks are not ticked, links do not open, nothing is kept on the device. Its title has
 *   the level it will have in the note (`above`, the heading over the block).
 * - What the opening line had that is not a setting, or not a valid value, is named, as it will
 *   be dropped.
 */
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { suggestQuery } from "./query-suggest";
import { fillWidgets } from "./widget-view";
import { widgetBlock, WIDGET_SETTINGS, writeInfo, keptSettings, type SettingSpec } from "../shared/widgets";

/** The widgets the dialog builds: a list block's body is its items, written in the note. */
export const DIALOG_KINDS = ["query", "tags"] as const;
export type DialogKind = (typeof DIALOG_KINDS)[number];

/** A widget as the dialog reads and writes it. */
export interface WidgetDraft {
  kind: DialogKind;
  settings: Record<string, string>;
  /** The block's lines inside: the search, or the tags. */
  body: string;
}

export interface WidgetDialogOptions {
  /** The note being edited: its query widgets leave it out, as they will in the note. */
  path: string;
  /** The level of the heading over the block (1 for none, the note's title level). */
  above: number;
  /** Words on the opening line that are not settings, dropped on Update. */
  dropped: string[];
  /** The fence the block uses (```` ``` ````, `~~~`), for the text shown. */
  fence: string;
  onSet: (draft: WidgetDraft) => void;
  onClose?: () => void;
}

/** Ready-made starts for a new query widget. */
const PRESETS: { label: string; body: string; settings: Record<string, string> }[] = [
  { label: "Todo", body: "is:open", settings: { title: "Todo", show: "tasks" } },
  { label: "This week", body: "is:open due<=today+7", settings: { title: "This week", show: "tasks" } },
  { label: "Pinned", body: "#pinned", settings: { title: "Pinned", show: "notes", sort: "name" } },
  { label: "Recently changed", body: "is:note", settings: { title: "Recently changed", show: "notes", sort: "modified" } },
];

const KIND_LABELS: Record<DialogKind, string> = { query: "Query", tags: "Tags" };

/** How long the form rests before the preview is drawn again. */
const PREVIEW_DELAY_MS = 300;

/** A Tags widget's body as two fields: the tags to show, and those left out (without `-`). */
export function splitTags(body: string): { include: string; exclude: string } {
  const words = body.split(/[\s,]+/).filter(Boolean);
  return {
    include: words.filter((w) => !w.startsWith("-")).join(" "),
    exclude: words.filter((w) => w.startsWith("-")).map((w) => w.slice(1)).join(" "),
  };
}

/** The two fields back as a body: `#garden #work -#garden/archive`. */
export function joinTags(include: string, exclude: string): string {
  const tag = (w: string) => "#" + w.replace(/^-?#?/, "");
  const words = (text: string) => text.split(/[\s,]+/).filter((w) => w.replace(/^-?#?/, ""));
  return [...words(include).map(tag), ...words(exclude).map((w) => "-" + tag(w))].join(" ");
}

export function showWidgetDialog(initial: WidgetDraft, options: WidgetDialogOptions): void {
  if (document.querySelector(".widget-dialog")) return;
  const isNew = !initial.body.trim() && Object.keys(initial.settings).length === 0;
  let kind = initial.kind;
  let settings: Record<string, string> = { ...initial.settings };
  const tags = splitTags(initial.kind === "tags" ? initial.body : "");

  const kindButtons = DIALOG_KINDS.map((k) => h("button", { type: "button", onclick: () => setKind(k) }, KIND_LABELS[k]));
  const search = h("textarea", {
    name: "search",
    rows: 2,
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    placeholder: "#garden is:open",
  });
  search.value = initial.kind === "query" ? initial.body : "";
  suggestQuery(search, { widget: true });
  const include = h("input", { type: "text", name: "include", autocapitalize: "off", autocomplete: "off", placeholder: "#garden #work", value: tags.include });
  const exclude = h("input", { type: "text", name: "exclude", autocapitalize: "off", autocomplete: "off", placeholder: "#garden/archive", value: tags.exclude });
  const presets = h(
    "div",
    { class: "widget-presets" },
    h("span", { class: "muted" }, "Start from"),
    ...PRESETS.map((p) => h("button", { type: "button", onclick: () => preset(p) }, p.label)),
  );
  const queryFields = h("label", { class: "field" }, h("span", {}, "Search"), search);
  const tagsFields = h(
    "div",
    { class: "widget-tag-fields" },
    h("label", { class: "field" }, h("span", {}, "Only these tags, with those under them"), include, h("small", { class: "muted" }, "Empty: every tag.")),
    h("label", { class: "field" }, h("span", {}, "Leave out"), exclude),
  );
  const settingsBox = h("div", { class: "widget-settings" });
  const dropped = h("p", { class: "muted widget-dropped" });
  const previewWidget = h("div", { class: "widget", "data-above": String(options.above) });
  const previewRoot = h("div", { class: "markdown widget-preview" }, previewWidget);
  const previewNote = h("p", { class: "muted widget-status" });
  const code = h("code", {});
  const submit = h("button", { type: "submit", class: "primary" }, isNew ? "Insert" : "Update");
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone widget-dialog", "aria-labelledby": "widget-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), done()) },
      dialogHead("widget-title", "Widget", () => dialog.close()),
      h(
        "div",
        { class: "widget-dialog-body" },
        h(
          "div",
          { class: "widget-dialog-form" },
          h("div", { class: "segmented widget-kind", role: "group", "aria-label": "Kind" }, ...kindButtons),
          presets,
          queryFields,
          tagsFields,
          settingsBox,
          dropped,
        ),
        h(
          "section",
          { class: "widget-dialog-preview", "aria-label": "Preview" },
          h("p", { class: "widget-dialog-label muted" }, "Preview"),
          previewNote,
          previewRoot,
          h("details", { class: "widget-text" }, h("summary", { class: "fold-row" }, h("span", {}, "Text"), foldChevron()), h("pre", {}, code)),
        ),
      ),
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit),
    ),
  );

  // The preview's links and buttons stay in the dialog: following one would leave the editor.
  previewRoot.addEventListener(
    "click",
    (e) => {
      const target = e.target as Element;
      if (target.closest("a")) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  for (const field of [search, include, exclude]) field.addEventListener("input", update);
  let timer: ReturnType<typeof setTimeout> | undefined;
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    dialog.remove();
    options.onClose?.();
  });

  function draft(): WidgetDraft {
    return { kind, settings, body: kind === "query" ? search.value : joinTags(include.value, exclude.value) };
  }

  function setKind(next: DialogKind): void {
    if (next === kind) return;
    // Settings the other kind has too stay (a title, a number of rows); the rest go.
    settings = keptSettings(next, writeInfo(kind, settings)).settings;
    kind = next;
    drawSettings();
    update();
  }

  function preset(p: (typeof PRESETS)[number]): void {
    settings = { ...p.settings };
    search.value = p.body;
    drawSettings();
    update();
  }

  /** A setting as chosen; empty leaves it out. */
  function put(name: string, value: string): void {
    if (value) settings[name] = value;
    else delete settings[name];
  }

  /** One control per setting of the kind, from its description. */
  function drawSettings(): void {
    settingsBox.replaceChildren(...WIDGET_SETTINGS[kind].map(control));
  }

  function control(spec: SettingSpec): HTMLElement {
    const hint = h("small", { class: "muted" }, spec.help);
    if (spec.type === "choice") {
      const choices: [string, string][] = [...(spec.default === undefined ? [["", spec.unset ?? "Default"] as [string, string]] : []), ...(spec.values ?? []).map((v) => [v.value, v.label] as [string, string])];
      const current = settings[spec.name] ?? spec.default ?? "";
      const buttons = choices.map(([value, label]) =>
        h(
          "button",
          {
            type: "button",
            "aria-pressed": String(value === current),
            onclick: () => {
              put(spec.name, value === spec.default ? "" : value);
              buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(choices[i]![0] === value)));
              update();
            },
          },
          label,
        ),
      );
      const id = `widget-${spec.name}`;
      return h("div", { class: "field" }, h("span", { id }, spec.label), h("div", { class: "widget-choices", role: "group", "aria-labelledby": id }, ...buttons), hint);
    }
    const input =
      spec.type === "int"
        ? h("input", { type: "number", name: spec.name, min: String(spec.min ?? 1), max: String(spec.max ?? ""), inputmode: "numeric", placeholder: spec.default ?? "", value: settings[spec.name] ?? "" })
        : h("input", { type: "text", name: spec.name, autocomplete: "off", placeholder: spec.example ?? "", value: settings[spec.name] ?? "" });
    input.addEventListener("input", () => {
      const value = input.value.trim();
      // A number out of range is left out until it is one; the field says so.
      const valid = spec.type !== "int" || (/^\d+$/.test(value) && Number(value) >= (spec.min ?? 1)) || value === "";
      input.setCustomValidity(valid ? "" : `A whole number from ${spec.min ?? 1}${spec.max ? ` to ${spec.max}` : ""}`);
      put(spec.name, valid ? (spec.type === "int" && value ? String(Math.min(Number(value), spec.max ?? Infinity)) : value) : "");
      update();
    });
    return h("label", { class: "field" }, h("span", {}, spec.label), input, hint);
  }

  function update(): void {
    kindButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(DIALOG_KINDS[i] === kind)));
    presets.hidden = !isNew || kind !== "query";
    queryFields.hidden = kind !== "query";
    tagsFields.hidden = kind !== "tags";
    dropped.textContent = options.dropped.length ? `Not understood, so dropped: ${options.dropped.join(" ")}` : "";
    dropped.hidden = !options.dropped.length;
    const d = draft();
    code.textContent = widgetBlock(d.kind, d.settings, d.body, options.fence).join("\n");
    clearTimeout(timer);
    timer = setTimeout(preview, PREVIEW_DELAY_MS);
  }

  function preview(): void {
    const d = draft();
    const note = d.kind === "query" && !d.body.trim() ? "Write a search to see what it finds." : !navigator.onLine ? "The preview needs the server." : "";
    previewNote.textContent = note;
    previewNote.hidden = !note;
    previewRoot.hidden = Boolean(note);
    if (note) return;
    previewWidget.dataset.kind = d.kind;
    previewWidget.dataset.info = writeInfo(d.kind, d.settings);
    previewWidget.dataset.query = d.body;
    fillWidgets(previewRoot, { path: options.path, onNoteChanged: () => {}, preview: true });
  }

  /** Insert or Update (or Enter in a field). */
  function done(): void {
    dialog.close();
    options.onSet(draft());
  }

  drawSettings();
  update();
  document.body.append(dialog);
  dialog.showModal();
  (kind === "query" ? search : include).focus();
}

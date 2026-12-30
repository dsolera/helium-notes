/**
 * The Widget dialog (Requirements: 27): a widget's kind, search (or tags) and settings as a form,
 * with a live preview, so none of them has to be remembered. Opened by Configure… on a widget's
 * opening line (widget-completion.ts) or the toolbar's Widget button, it starts from the block as
 * written; Insert or Update hands back the kind, settings and body, which the editor writes as
 * one change.
 *
 * - In view: the kind, the search (or the tags) and the title. The rest is under More options, one
 *   setting a row, its label and its control: open from the start when the widget has one of them,
 *   opened by a preset that sets one. A query offers only the settings that do something for what
 *   it will show (usefulSettings): a task search (`is:open`) has no Show, Sort or Changed; notes
 *   have Changed and Opens at; files neither. The others are kept while the dialog is open, in
 *   case the search changes back, but not written, and one written on the block that does nothing
 *   is named as dropped, as words that are not settings are.
 * - A map takes a search too, or none for every place, and has its height, number of places and the columns
 *   of the list under it, which the preview shows once they are chosen.
 * - A new query widget, or map, offers ready-made starts under the empty search: Try Todo, This week,
 *   Pinned, Recently changed; for a map, this note's places or those near here.
 * - The preview is the widget itself, drawn by widget-view.ts a moment after each change, read
 *   only: tasks are not ticked, links do not open, nothing is kept on the device. Its title has
 *   the level it will have in the note (`above`, the heading over the block).
 * - The title row and Cancel and Insert stay in place; between them the form and the preview
 *   scroll, side by side on a wide screen. On a phone (full screen), Settings and Preview are two
 *   panes, with the preview's number of rows on its switch.
 */
import { t } from "../shared/i18n";
import { formatNumber } from "../shared/format";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { suggestQuery } from "./query-suggest";
import { fillWidgets } from "./widget-view";
import { searchesTasks } from "../shared/query";
import { MAX_COLUMNS, WIDGET_SETTINGS, writeInfo, type SettingSpec } from "../shared/widgets";

/** The widgets the dialog builds. */
export const DIALOG_KINDS = ["query", "tags", "map"] as const;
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
  /** Whether the widget is a new one: Insert rather than Update, even when it comes with a search. */
  isNew?: boolean;
  onSet: (draft: WidgetDraft) => void;
  onClose?: () => void;
}

/**
 * Ready-made starts for a new query widget: the search (syntax, never translated) and settings,
 * the title written in the language of the interface, as the user would write it.
 */
const PRESETS: { label: () => string; body: string; settings: Record<string, string> }[] = [
  { label: () => t("widgetDialog.presetTodo"), body: "is:open", settings: {} },
  { label: () => t("widgetDialog.presetWeek"), body: "is:open due<=today+7", settings: {} },
  { label: () => t("widgetDialog.presetPinned"), body: "#pinned", settings: { show: "notes", sort: "name" } },
  { label: () => t("widgetDialog.presetRecent"), body: "is:note", settings: { show: "notes", sort: "modified" } },
];

/** The same for a new map. */
const MAP_PRESETS: typeof PRESETS = [
  { label: () => t("widgetDialog.presetThisNote"), body: "in:this", settings: {} },
  { label: () => t("widgetDialog.presetNear"), body: "near:here,10km", settings: {} },
];

const KIND_LABELS: Record<DialogKind, () => string> = { query: () => t("widgetDialog.kindQuery"), tags: () => t("widgetDialog.kindTags"), map: () => t("widgetDialog.kindMap") };

/** How long the form rests before the preview is drawn again. */
const PREVIEW_DELAY_MS = 300;

/**
 * The settings of `kind` that do something for this widget. A query that searches tasks shows
 * tasks only: rows, where a row opens, grouping. Otherwise notes and files (`show` narrows them;
 * `show=tasks` finds nothing there, so it is not one): their sort, and for notes whether they say
 * when they changed and where a row opens.
 */
export function usefulSettings(kind: DialogKind, settings: Readonly<Record<string, string>>, body: string): Set<string> {
  if (kind === "tags") return new Set(["title", "limit", "sort", "columns"]);
  if (kind === "map") return new Set(["title", "limit", "height", "open", "columns"]);
  if (searchesTasks(body)) return new Set(["title", "limit", "open", "group", "columns"]);
  const out = new Set(["title", "limit", "sort", "columns"]);
  const show = settings.show;
  if (show === "notes" || show === "files") out.add("show");
  if (show !== "files") out.add("changed").add("open");
  return out;
}

/** The settings written: only those that do something (usefulSettings). */
export function writtenSettings(kind: DialogKind, settings: Readonly<Record<string, string>>, body: string): Record<string, string> {
  const useful = usefulSettings(kind, settings, body);
  return Object.fromEntries(Object.entries(settings).filter(([name, value]) => value && useful.has(name)));
}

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

/** A setting of a kind; undefined for one it does not have (Show for Tags). */
const spec = (kind: DialogKind, name: string): SettingSpec | undefined => WIDGET_SETTINGS[kind].find((s) => s.name === name);

export function showWidgetDialog(initial: WidgetDraft, options: WidgetDialogOptions): void {
  if (document.querySelector(".widget-dialog")) return;
  const isNew = options.isNew || (!initial.body.trim() && Object.keys(initial.settings).length === 0);
  let kind = initial.kind;
  let settings: Record<string, string> = { ...initial.settings };
  const tags = splitTags(initial.kind === "tags" ? initial.body : "");

  /** A setting as chosen; empty leaves it out (or its default). */
  const put = (name: string, value: string) => {
    if (value && value !== spec(kind, name)?.default) settings[name] = value;
    else delete settings[name];
  };

  /** A choice for a setting, one row: `choices` as [value, label], "" for leaving it out. `refresh` shows the current one. */
  const choice = (name: string, label: string, choices: [string, string][], hint?: string) => {
    const select = h("select", { name }, ...choices.map(([value, text]) => h("option", { value }, text)));
    select.addEventListener("change", () => (put(name, select.value), update()));
    const refresh = () => {
      const current = settings[name] ?? spec(kind, name)?.default ?? "";
      // A value not offered here (`show=tasks`) does nothing: the first choice is what the widget does.
      select.selectedIndex = Math.max(0, choices.findIndex(([value]) => value === current));
    };
    const el = h("label", { class: "option-row" }, h("span", {}, label, hint ? h("small", { class: "muted" }, hint) : null), select);
    return { el, refresh };
  };

  /** A switch for a setting whose value follows `checked`, left out when it is what the widget does without it. */
  const toggle = (label: string, isChecked: () => boolean, set: (on: boolean) => void) => {
    const box = h("input", { type: "checkbox", role: "switch", class: "switch" });
    box.addEventListener("change", () => (set(box.checked), update()));
    const el = h("label", { class: "option-row" }, h("span", {}, label), box);
    return { el, refresh: () => (box.checked = isChecked()) };
  };

  // What
  const kindButtons = DIALOG_KINDS.map((k) => h("button", { type: "button", onclick: () => setKind(k) }, KIND_LABELS[k]()));
  const search = h("textarea", { name: "search", rows: 2, spellcheck: "false", autocapitalize: "off", autocomplete: "off", placeholder: "#garden is:open" });
  search.value = initial.kind === "tags" ? "" : initial.body;
  suggestQuery(search, { widget: true });
  const tryLineOf = (presets: typeof PRESETS) =>
    h("p", { class: "widget-try muted" }, t("widgetDialog.try"), ...presets.map((p) => h("button", { type: "button", class: "link-button", onclick: () => preset(p) }, p.label())));
  const tryLine = tryLineOf(PRESETS);
  const tryMapLine = tryLineOf(MAP_PRESETS);
  const everyPlace = h("small", { class: "muted" }, t("widgetDialog.mapEmpty"));
  const queryFields = h("div", { class: "widget-fields" }, h("label", { class: "field" }, h("span", {}, t("nav.search")), search, everyPlace), tryLine, tryMapLine);
  const show = choice("show", t("widget.show"), [
    ["", t("widget.showAll")],
    ["notes", t("widget.showNotes")],
    ["files", t("widget.showFiles")],
  ]);
  const include = h("input", { type: "text", name: "include", autocapitalize: "off", autocomplete: "off", placeholder: "#garden #work", value: tags.include });
  const exclude = h("input", { type: "text", name: "exclude", autocapitalize: "off", autocomplete: "off", placeholder: "#garden/archive", value: tags.exclude });
  const tagsFields = h(
    "div",
    { class: "widget-fields" },
    h("label", { class: "field" }, h("span", {}, t("widgetDialog.include")), include, h("small", { class: "muted" }, t("widgetDialog.includeEmpty"))),
    h("label", { class: "field" }, h("span", {}, t("widgetDialog.exclude")), exclude),
  );

  // How it looks: the title, and More options
  const title = h("input", { type: "text", name: "title", autocomplete: "off" });
  title.addEventListener("input", () => (put("title", title.value.trim()), update()));
  const sortQuery = choice(
    "sort",
    t("widget.sort"),
    [
      ["relevance", t("widget.sortRelevance")],
      ["name", t("widget.sortName")],
      ["modified", t("widget.sortModified")],
    ],
  );
  const sortTags = choice("sort", t("widget.sort"), [
    ["count", t("widget.sortCount")],
    ["name", t("widget.sortName")],
  ]);
  // Without the setting, a note says when it changed only when sorted by it (widgets.ts).
  const changedByDefault = () => settings.sort === "modified";
  const changed = toggle(
    t("widgetDialog.changed"),
    () => (settings.changed ? settings.changed === "yes" : changedByDefault()),
    (on) => put("changed", on === changedByDefault() ? "" : on ? "yes" : "no"),
  );
  const group = toggle(
    t("widgetDialog.group"),
    () => settings.group === "note",
    (on) => put("group", on ? "note" : ""),
  );
  const open = choice(
    "open",
    t("widget.open"),
    [
      ["top", t("widget.openTop")],
      ["line", t("widget.openLine")],
    ],
  );
  const openMap = choice("open", t("widget.open"), [
    ["line", t("widget.openPlace")],
    ["top", t("widget.openTop")],
  ]);
  const height = choice("height", t("widget.height"), [
    ["small", t("widget.heightSmall")],
    ["medium", t("widget.heightMedium")],
    ["large", t("widget.heightLarge")],
  ]);
  // Columns: 1 to 6 (a query widget's default is 2; tags fit as many as they can without it).
  const columnChoices = (unset: [string, string][]) => [...unset, ...Array.from({ length: MAX_COLUMNS }, (_, i): [string, string] => [String(i + 1), formatNumber(i + 1)])];
  const columnsQuery = choice("columns", t("widget.columns"), columnChoices([]), t("widgetDialog.columnsHint"));
  const columnsTags = choice("columns", t("widget.columns"), columnChoices([["", t("widget.columnsFit")]]), t("widgetDialog.columnsHint"));
  const columnsMap = choice("columns", t("widget.listColumns"), columnChoices([]), t("widgetDialog.columnsHint"));
  const rows = h("input", { type: "number", name: "limit", min: "1", inputmode: "numeric" });
  const rowsUnit = h("span", { class: "muted" });
  // Out of range when Insert is pressed: brought in view, or the browser could not say what is wrong.
  rows.addEventListener("invalid", () => {
    more.open = true;
    setPane("settings");
  });
  rows.addEventListener("input", () => {
    const s = spec(kind, "limit")!;
    const value = rows.value.trim();
    // A number out of range is left out until it is one; the field says so.
    const valid = (/^\d+$/.test(value) && Number(value) >= (s.min ?? 1)) || value === "";
    rows.setCustomValidity(valid ? "" : s.max ? t("widgetDialog.rowsRange", { min: s.min ?? 1, max: s.max }) : t("widgetDialog.rowsFrom", { min: s.min ?? 1 }));
    put("limit", valid && value ? String(Math.min(Number(value), s.max ?? Infinity)) : "");
    update();
  });
  const rowsField = h("label", { class: "option-row" }, h("span", {}, t("widgetDialog.showAtMost")), h("span", { class: "widget-rows" }, rows, rowsUnit));
  const titleField = h("label", { class: "field" }, h("span", {}, t("widget.title")), title);

  const dropped = h("p", { class: "muted widget-dropped" });
  const more = h(
    "details",
    { class: "widget-more" },
    h("summary", { class: "fold-row" }, h("span", {}, t("widgetDialog.more")), foldChevron()),
    h("div", { class: "option-rows" }, show.el, sortQuery.el, sortTags.el, height.el, open.el, openMap.el, rowsField, columnsQuery.el, columnsTags.el, columnsMap.el, changed.el, group.el),
  );
  const form = h(
    "div",
    { class: "widget-dialog-form" },
    h("div", { class: "segmented widget-kind", role: "group", "aria-label": t("widgetDialog.kind") }, ...kindButtons),
    queryFields,
    tagsFields,
    titleField,
    more,
    dropped,
  );

  // The preview
  const previewWidget = h("div", { class: "widget", "data-above": String(options.above) });
  const previewRoot = h("div", { class: "markdown widget-preview" }, previewWidget);
  const previewNote = h("p", { class: "muted widget-status" });
  const previewCount = h("span", { class: "widget-preview-count" });
  const preview = h(
    "section",
    { class: "widget-dialog-preview", "aria-labelledby": "widget-preview-title" },
    h("h3", { id: "widget-preview-title", class: "widget-preview-title" }, t("widgetDialog.preview"), " ", previewCount),
    previewNote,
    previewRoot,
  );

  // On a phone, two panes: the switch, with the preview's count.
  const paneCount = h("span", { class: "widget-preview-count" });
  const paneButtons = (["settings", "preview"] as const).map((pane) =>
    h("button", { type: "button", "aria-pressed": String(pane === "settings"), onclick: () => setPane(pane) }, pane === "settings" ? t("menu.settings") : t("widgetDialog.preview"), pane === "preview" ? paneCount : null),
  );
  const panes = h("div", { class: "widget-panes", role: "group", "aria-label": t("widget.show") }, ...paneButtons);

  const submit = h("button", { type: "submit", class: "primary" }, isNew ? t("widgetDialog.insert") : t("widgetDialog.update"));
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone insert-dialog widget-dialog", "aria-labelledby": "widget-title", "data-pane": "settings" },
    h(
      "form",
      { class: "form widget-dialog-frame", onsubmit: (e: Event) => (e.preventDefault(), done()) },
      dialogHead("widget-title", t("widgetDialog.title"), () => dialog.close()),
      panes,
      h("div", { class: "widget-dialog-body" }, form, preview),
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
    ),
  );

  function setPane(pane: "settings" | "preview"): void {
    dialog.dataset.pane = pane;
    paneButtons.forEach((b, i) => b.setAttribute("aria-pressed", String((i === 0) === (pane === "settings"))));
  }

  // The preview's links and buttons stay in the dialog: following one would leave the editor.
  previewRoot.addEventListener(
    "click",
    (e) => {
      const link = (e.target as Element).closest("a");
      // The map's own + and − are links.
      if (link && !link.closest(".leaflet-control-zoom")) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  // Its rows counted as it is drawn, for the panes' switch and its heading.
  const counted = new MutationObserver(() => {
    // A map's places are counted, not their rows: a note with several has one.
    const places = previewWidget.querySelector<HTMLElement>("[data-count]")?.dataset.count;
    const n = previewRoot.hidden ? 0 : places !== undefined ? Number(places) : previewWidget.querySelectorAll("li").length;
    const text = n ? `· ${formatNumber(n)}` : "";
    previewCount.textContent = text;
    paneCount.textContent = text ? ` ${text}` : "";
  });
  counted.observe(previewRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  for (const field of [search, include, exclude]) field.addEventListener("input", update);
  let timer: ReturnType<typeof setTimeout> | undefined;
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    counted.disconnect();
    dialog.remove();
    options.onClose?.();
  });

  function body(): string {
    return kind !== "tags" ? search.value : joinTags(include.value, exclude.value);
  }

  function draft(): WidgetDraft {
    return { kind, settings: writtenSettings(kind, settings, body()), body: body() };
  }

  function setKind(next: DialogKind): void {
    if (next === kind) return;
    // A fresh start: the two kinds' settings mean different things (a title over tasks is not one over tags).
    settings = {};
    kind = next;
    fill();
    update();
  }

  function preset(p: (typeof PRESETS)[number]): void {
    settings = { ...p.settings, title: p.label() };
    search.value = p.body;
    fill();
    update();
    openIfUsed();
  }

  /** More options opened when one of them is set; never folded again by itself. */
  function openIfUsed(): void {
    if (Object.keys(writtenSettings(kind, settings, body())).some((name) => name !== "title")) more.open = true;
  }

  /** The text fields from the settings (after a change of kind or a preset). */
  function fill(): void {
    title.value = settings.title ?? "";
    title.placeholder = kind === "tags" ? t("widget.tagsTitleExample") : kind === "map" ? t("widget.mapTitleExample") : t("widgetDialog.titlePlaceholder");
    rows.value = settings.limit ?? "";
    rows.placeholder = spec(kind, "limit")?.default ?? "";
    rows.max = String(spec(kind, "limit")?.max ?? "");
    rowsUnit.textContent = kind === "tags" ? t("widgetDialog.unitTags") : kind === "map" ? t("widgetDialog.unitPlaces") : t("widgetDialog.unitRows");
  }

  function update(): void {
    const useful = usefulSettings(kind, settings, body());
    kindButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(DIALOG_KINDS[i] === kind)));
    queryFields.hidden = kind === "tags";
    everyPlace.hidden = kind !== "map";
    tryMapLine.hidden = !isNew || kind !== "map" || Boolean(search.value.trim());
    tryLine.hidden = !isNew || kind !== "query" || Boolean(search.value.trim());
    tagsFields.hidden = kind !== "tags";
    // Show: for a query that is not a task search (the setting is useful only once chosen).
    show.el.hidden = kind !== "query" || searchesTasks(body());
    sortQuery.el.hidden = kind !== "query" || !useful.has("sort");
    sortTags.el.hidden = kind !== "tags";
    changed.el.hidden = !useful.has("changed");
    group.el.hidden = !useful.has("group");
    open.el.hidden = kind === "map" || !useful.has("open");
    openMap.el.hidden = height.el.hidden = kind !== "map";
    columnsQuery.el.hidden = kind !== "query";
    columnsTags.el.hidden = kind !== "tags";
    columnsMap.el.hidden = kind !== "map";
    for (const c of [show, sortQuery, sortTags, open, openMap, height, changed, group, columnsQuery, columnsTags, columnsMap]) c.refresh();
    // What the block had that is not a setting, or does nothing for this widget, goes on Update.
    const unused = Object.entries(initial.settings)
      .filter(([name]) => initial.kind === kind && !useful.has(name))
      .map(([name, value]) => `${name}=${value}`);
    const gone = [...options.dropped, ...unused];
    dropped.textContent = gone.length ? t("widgetDialog.dropped", { settings: gone.join(" ") }) : "";
    dropped.hidden = !gone.length;
    clearTimeout(timer);
    timer = setTimeout(drawPreview, PREVIEW_DELAY_MS);
  }

  function drawPreview(): void {
    const d = draft();
    const note = d.kind === "query" && !d.body.trim() ? t("widgetDialog.writeSearch") : !navigator.onLine ? t("widgetDialog.needsServer") : "";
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

  fill();
  update();
  openIfUsed();
  document.body.append(dialog);
  dialog.showModal();
  (kind === "tags" ? include : search).focus();
}

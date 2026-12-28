/**
 * The Link dialog (Requirements: 64), opened by the toolbar's note link button: finds a note, a file or
 * a search, and writes a link to it, or shows it in place (`![[…]]`). On a link already in the
 * note, it starts from that one and changes it. Typing `[[` stays the quick way, with its own
 * suggestions (link-completion.ts).
 *
 * - A field, All, Notes, Files or Search, and the rows found (link-insert.ts). With something
 *   typed, the best match is chosen, so Enter writes it; with nothing typed, or only the last rows
 *   (a search, a note not there yet) left, none is, so Enter does not write what was not meant.
 *   A click or a tap chooses a row; Insert, Enter or a double click writes it.
 * - For the row chosen: link or in place, where both make sense, the section of a note, the text
 *   shown, and the Markdown that will be written.
 * - A search only gets a link. Its results in the note are a widget: "List the results in the note, as a widget…"
 *   hands the search over to the Widget dialog (widget-dialog.ts), the only one with its settings.
 * - On a phone the options are hidden while the keyboard is up for the field, the rows while it is
 *   up for the text (styles.css): there is no room for both.
 */
import type { EditorView } from "@codemirror/view";
import { t } from "../shared/i18n";
import { headingSlug, noteFolder, noteName, searchLinkQuery } from "../shared/links";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import type { OutlineHeading } from "./editor-outline";
import { headingOptions, type LinkTargets } from "./link-completion";
import { aloneOnLine, canSearch, embeddable, foundRows, linkChange, linkedRow, linkPlace, otherRows, rowTarget, writeLink, type LinkAs, type LinkDraft, type LinkPlace, type LinkRow, type LinkShow } from "./link-insert";
import { suggestQuery } from "./query-suggest";
import { insertWidget } from "./widget-completion";

/** The most rows drawn: more are reached by typing. */
const MAX_ROWS = 100;

export interface LinkSources {
  /** The note being edited (its path, without `.md`). */
  path: string;
  load: () => Promise<LinkTargets>;
  /** A note's headings: this one's as it is now, another's as last read. */
  headings: (path: string) => Promise<readonly OutlineHeading[]>;
}

/** The toolbar's note link button: the dialog, its link written at the cursor or in place of the one there. */
export function insertNoteLink(view: EditorView, sources: LinkSources): void {
  const place = linkPlace(view.state);
  const doc = view.state.doc;
  // The note may have changed under the dialog (a save merged, a reload): what is there now.
  const now = () => (view.state.doc.eq(doc) ? place : linkPlace(view.state));
  let widget: { query: string; title: string } | null = null;
  showLinkDialog(place, aloneOnLine(view.state, place), sources, {
    onSet: (draft, block) => {
      const at = now();
      view.dispatch(linkChange(view.state, at, writeLink(draft, at.table), block));
    },
    onWidget: (query, title) => (widget = { query, title }),
    onClose: () => {
      if (widget) insertWidget(view, sources.path, { ...widget, from: now().from, to: now().to });
      else view.focus();
    },
  });
}

interface LinkDialogEvents {
  /** The link chosen; `block` when it goes on a line of its own. */
  onSet: (draft: LinkDraft, block: boolean) => void;
  /** List the results in the note, as a widget…: closes the dialog too. */
  onWidget: (query: string, title: string) => void;
  onClose: () => void;
}

const sameRow = (a: LinkRow | null, b: LinkRow | null) => a?.kind === b?.kind && a?.path === b?.path;

function showLinkDialog(place: LinkPlace, alone: boolean, sources: LinkSources, events: LinkDialogEvents): void {
  if (document.querySelector(".link-dialog")) return;
  const { link } = place;
  const touch = matchMedia("(pointer: coarse)").matches;
  const linkQuery = link ? searchLinkQuery(link.target) : null;

  let targets: LinkTargets | null = null;
  let show: LinkShow | "search" = linkQuery === null ? "all" : "search";
  let rows: LinkRow[] = [];
  let chosen: LinkRow | null = null;
  /** Link or in place, as last chosen for a note and for an image, which is shown unless told otherwise. */
  const as: Record<"note" | "image", LinkAs> = { note: "link", image: "embed" };
  if (link) as.note = as.image = link.as;
  /** The section to choose once the headings of the link's note are there. */
  let wanted = link?.section ?? "";

  // Finding
  const find = h("input", {
    type: "search",
    class: "link-dialog-find",
    placeholder: t("linkDialog.find"),
    "aria-label": t("linkDialog.find"),
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": "true",
    "aria-controls": "link-dialog-rows",
    autocapitalize: "off",
    autocomplete: "off",
    spellcheck: "false",
    enterkeyhint: "done",
  });
  const query = h("input", {
    type: "text",
    class: "link-dialog-query",
    placeholder: "#garden is:open",
    "aria-label": t("nav.search"),
    autocapitalize: "off",
    autocomplete: "off",
    spellcheck: "false",
    enterkeyhint: "done",
  });
  query.value = linkQuery ?? "";
  suggestQuery(query);
  const showButtons = (
    [
      ["all", t("widget.showAll")],
      ["notes", t("widget.showNotes")],
      ["files", t("widget.showFiles")],
      ["search", t("nav.search")],
    ] as const
  ).map(([value, label]) => h("button", { type: "button", "data-show": value, onclick: () => setShow(value) }, label));
  const list = h("ul", { id: "link-dialog-rows", class: "link-dialog-rows", role: "listbox", "aria-label": t("linkDialog.found") });
  const status = h("p", { class: "muted link-dialog-status", role: "status" }, t("common.loading"));
  const results = h("div", { class: "link-dialog-results" }, list, status);

  // What is written
  const asButtons = (["link", "embed"] as const).map((value) => h("button", { type: "button", onclick: () => setAs(value) }));
  const asHint = h("small", { class: "muted" });
  const asField = h(
    "div",
    { class: "field" },
    h("span", { id: "link-dialog-as" }, t("linkDialog.insertAs")),
    h("div", { class: "segmented", role: "group", "aria-labelledby": "link-dialog-as" }, ...asButtons),
    asHint,
  );
  const section = h("select", {}, h("option", { value: "" }, t("linkDialog.wholeNote")));
  const sectionField = h("label", { class: "field" }, h("span", {}, t("linkDialog.section")), section);
  const text = h("input", { type: "text", autocomplete: "off", enterkeyhint: "done", value: link?.text ?? place.selected });
  const textLabel = h("span", {});
  const textField = h("label", { class: "field" }, textLabel, text);
  const toWidget = h("button", { type: "button", class: "link-button", onclick: () => handOver() }, t("linkDialog.showResults"));
  const code = h("code", {});
  const written = h("div", { class: "field link-dialog-written" }, h("span", {}, t("linkDialog.written")), h("pre", {}, code));
  const options = h("div", { class: "link-dialog-options" }, asField, h("div", { class: "link-dialog-fields" }, sectionField, textField), toWidget, written);

  const submit = h("button", { type: "submit", class: "primary" }, link ? t("widgetDialog.update") : t("widgetDialog.insert"));
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone link-dialog", "aria-labelledby": "link-dialog-title" },
    h(
      "form",
      { class: "form link-dialog-frame", onsubmit: (e: Event) => (e.preventDefault(), done()) },
      dialogHead("link-dialog-title", t("linkDialog.title"), () => dialog.close()),
      find,
      query,
      h("div", { class: "segmented link-dialog-show", role: "group", "aria-label": t("widget.show") }, ...showButtons),
      results,
      options,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    events.onClose();
  });

  /** What the row chosen can be shown as in place here, or null: a link only. */
  function inPlace(): "image" | "note" | null {
    const what = chosen && embeddable(chosen, sources.path);
    return what === "image" && !place.images ? null : what;
  }

  function chosenAs(): LinkAs {
    const what = inPlace();
    if (!what || (what === "note" && !place.blocks)) return "link";
    return as[what];
  }

  function draft(): LinkDraft | null {
    if (!chosen || !targets || (chosen.kind === "search" && !canSearch(chosen.path))) return null;
    const at = chosen.kind === "note" ? section.value : "";
    return { as: chosenAs(), target: rowTarget(chosen, chosenAs(), targets, sources.path, at), section: at, text: text.value };
  }

  /** The rows for what is typed, and the one chosen: `keep`, or the best match. */
  function refresh(keep: LinkRow | null = null): void {
    if (!targets) return;
    let left = 0;
    if (show === "search") {
      rows = [];
      choose({ kind: "search", path: query.value.trim() });
    } else {
      const found = foundRows(targets, sources.path, find.value, show);
      left = Math.max(0, found.length - MAX_ROWS);
      const shown = found.slice(0, MAX_ROWS);
      const others = otherRows(targets, sources.path, find.value, show);
      rows = [...shown, ...others];
      if (keep && !rows.some((r) => sameRow(r, keep))) rows.unshift(keep);
      choose(keep ?? (find.value.trim() ? (shown[0] ?? null) : null));
    }
    list.replaceChildren(...rows.map(rowItem));
    list.hidden = !rows.length;
    status.textContent = show === "search" ? t("linkDialog.searchHint") : left ? t("linkDialog.more", { count: left }) : rows.length ? "" : t("linkDialog.none");
    status.hidden = !status.textContent;
    results.scrollTop = 0;
    mark();
  }

  function rowItem(row: LinkRow, i: number): HTMLElement {
    const folder = noteFolder(row.path);
    const [label, detail] =
      row.kind === "search"
        ? [t("linkDialog.searchFor", { query: row.path }), ""]
        : row.kind === "missing"
          ? [t("linkDialog.newNote", { name: row.path }), ""]
          : [noteName(row.path), row.kind === "note" && row.path === sources.path ? t("linkDialog.thisNote") : folder];
    return h(
      "li",
      {
        id: `link-dialog-row-${i}`,
        role: "option",
        // With a mouse the field keeps the focus, for the arrows; a tap closes the keyboard instead.
        onmousedown: (e: Event) => (touch ? find.blur() : e.preventDefault()),
        onclick: () => (choose(row), mark()),
        ondblclick: () => done(),
      },
      h("span", { class: "link-dialog-name" }, label),
      detail ? h("span", { class: "link-dialog-folder" }, detail) : null,
    );
  }

  /** The chosen row marked, and in view. */
  function mark(): void {
    const at = rows.findIndex((r) => sameRow(r, chosen));
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === at)));
    if (at < 0) return void find.removeAttribute("aria-activedescendant");
    find.setAttribute("aria-activedescendant", `link-dialog-row-${at}`);
    list.children[at]!.scrollIntoView({ block: "nearest" });
  }

  function choose(row: LinkRow | null): void {
    const same = sameRow(row, chosen);
    chosen = row;
    if (!same && row?.kind === "note") void fillSections(row);
    update();
  }

  /** The note's sections, once read; the link's own one stays even when the note no longer has it. */
  async function fillSections(row: LinkRow): Promise<void> {
    const whole = section.options[0]!;
    section.replaceChildren(whole);
    if (wanted) section.append(h("option", { value: wanted }, wanted));
    section.value = wanted;
    const headings = headingOptions(await sources.headings(row.path).catch(() => [])).filter((o) => !/[[\]]/.test(o.label));
    if (!sameRow(row, chosen)) return;
    const now = section.value;
    const there = now ? headings.find((o) => headingSlug(o.label) === headingSlug(now)) : undefined;
    section.replaceChildren(whole, ...(now && !there ? [h("option", { value: now }, now)] : []), ...headings.map((o) => h("option", { value: o.label }, "  ".repeat(Math.max(0, (o.detail?.length ?? 1) - 2)) + o.label)));
    section.value = there?.label ?? now;
    update();
  }

  function setShow(next: LinkShow | "search"): void {
    if (next === show) return;
    // What is typed goes along, to the search and back.
    if (next === "search" && !query.value.trim()) query.value = find.value.trim();
    show = next;
    refresh();
    if (!touch) (show === "search" ? query : find).focus();
  }

  function setAs(value: LinkAs): void {
    const what = inPlace();
    if (what) as[what] = value;
    update();
  }

  /** The form for the row chosen, and the text it writes. */
  function update(): void {
    showButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.show === show)));
    find.hidden = show === "search";
    query.hidden = show !== "search";
    const what = inPlace();
    const now = chosenAs();
    options.hidden = !chosen;
    asField.hidden = !what;
    asButtons[0]!.textContent = t("linkDialog.asLink");
    asButtons[1]!.textContent = what === "image" ? t("linkDialog.asImage") : t("linkDialog.asEmbed");
    asButtons.forEach((b, i) => b.setAttribute("aria-pressed", String((i === 1) === (now === "embed"))));
    asButtons[1]!.disabled = what === "note" && !place.blocks;
    asHint.textContent = what !== "note" ? "" : !place.blocks ? t("linkDialog.notHere") : now === "embed" && !alone ? t("linkDialog.ownLine") : "";
    asHint.hidden = !asHint.textContent;
    sectionField.hidden = chosen?.kind !== "note";
    textLabel.textContent = now === "link" ? t("linkDialog.text") : what === "image" ? t("linkDialog.imageText") : t("widget.title");
    const d = draft();
    text.placeholder = now === "embed" && what === "image" ? "300" : d ? (searchLinkQuery(d.target) ?? [d.target, d.section].filter(Boolean).join(now === "embed" ? " › " : "#")) : "";
    toWidget.hidden = chosen?.kind !== "search" || !place.blocks || !d;
    code.textContent = d ? writeLink(d, place.table) : "";
    written.hidden = !d;
    submit.disabled = !d;
  }

  function done(): void {
    const d = draft();
    if (!d) return;
    const block = d.as === "embed" && inPlace() === "note";
    events.onSet(d, block);
    dialog.close();
  }

  function handOver(): void {
    if (chosen?.kind !== "search") return;
    events.onWidget(chosen.path, text.value.trim());
    dialog.close();
  }

  find.addEventListener("input", () => {
    wanted = "";
    refresh();
  });
  query.addEventListener("input", () => refresh());
  text.addEventListener("input", update);
  section.addEventListener("change", update);
  find.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      // The browser would only empty the field, which may start with words nobody typed.
      e.preventDefault();
      return dialog.close();
    }
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !rows.length) return;
    e.preventDefault();
    const at = rows.findIndex((r) => sameRow(r, chosen));
    const step = e.key === "ArrowDown" ? 1 : -1;
    wanted = "";
    choose(rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length]!);
    mark();
  });

  update();
  document.body.append(dialog);
  dialog.showModal();
  // On a phone the keyboard would cover the notes changed last: the field is a tap away.
  if (!touch) (show === "search" ? query : find).focus();

  sources.load().then(
    (loaded) => {
      targets = loaded;
      if (link && linkQuery === null) {
        const row = linkedRow(link, loaded, sources.path);
        find.value = noteName(row.path);
        refresh(row);
        if (!touch) find.select();
      } else {
        // The words selected are what to look for, unless more was typed meanwhile.
        if (!find.value && place.selected.length <= 80) find.value = place.selected;
        refresh();
      }
    },
    () => (status.textContent = t("linkDialog.failed")),
  );
}

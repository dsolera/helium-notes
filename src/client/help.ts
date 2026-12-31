import { CHECKLIST_MARKER, CHECKLIST_OPTIONS } from "../shared/checklist";
import { t, tNodes, type PlainKey } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { icon, SEARCH_ICON } from "./header";
import { matchesWords } from "./match-words";
import { settingLink } from "./setting-link";
import { settingExample, WIDGET_SETTINGS, type WidgetKind } from "../shared/widgets";

/**
 * The code as written (syntax, never translated), then the catalog keys of what it does and of
 * other words it is found by, never shown (`help.words.*`).
 */
type Row = [code: string, meaning: PlainKey, words?: PlainKey] | LinkedRow;

/** A row whose text links to the setting it depends on (settings-index.ts). */
type LinkedRow = [code: string, meaning: "help.writing12" | "help.writing18" | "help.writing19", words: PlainKey, setting: string];
const isLinked = (row: Row): row is LinkedRow => row.length === 4;

/** A row's texts, in the interface's language. */
type TextRow = [code: string, meaning: string, words?: string];

/** The dialog's sections, in order: the one to open is chosen by the caller (Writing by default). */
export type HelpSection = "writing" | "search" | "widgets" | "lists" | "templates" | "keyboard";

/** A list of syntax examples: the code, then what it does. */
function rows(items: Row[]): HTMLUListElement {
  const list = textRows(items.map(rowTexts));
  items.forEach((row, i) => {
    if (isLinked(row)) list.children[i]!.lastElementChild!.replaceChildren(...tNodes(row[1], { settings: settingLink(row[3]) }));
  });
  return list;
}

function rowTexts(row: Row): TextRow {
  if (isLinked(row)) return [row[0], t(row[1], { settings: t("menu.settings") }), t(row[2])];
  const [code, meaning, words] = row;
  return [code, t(meaning), words && t(words)];
}

/** Rows whose both columns are text already. */
function textRows(items: TextRow[]): HTMLUListElement {
  return h("ul", { class: "help-rows" }, ...items.map((row) => h("li", { "data-find": findText(row) }, h("code", {}, row[0]), h("span", {}, row[1]))));
}

/** What a row is found by. */
const findText = (row: TextRow) => row.filter(Boolean).join(" ");

const SECTION_NAME = "help-section";

/**
 * A section that opens on tap, so the dialog fits a phone screen with all of them closed. They
 * share a name, so opening one closes the one open (the browser does it; where it cannot, several
 * stay open, which still works). `words`: others the whole section is found by.
 */
function section(title: string, words: PlainKey, open: boolean, ...children: Node[]): HTMLDetailsElement {
  return h("details", { class: "help-section", name: SECTION_NAME, open, "data-find": `${title} ${t(words)}` }, h("summary", { class: "fold-row" }, h("span", {}, title), foldChevron()), ...children);
}

function note(...children: (Node | string)[]): HTMLParagraphElement {
  return h("p", { class: "help-note" }, ...children);
}

/** A note the rows after it need to be understood: shown with them when they are found. */
function lead(...children: (Node | string)[]): HTMLParagraphElement {
  const el = note(...children);
  el.dataset.lead = "";
  return el;
}

/** The full reference, on GitHub: a page per topic, in English whatever the interface's language. */
const MANUAL_URL = "https://github.com/dsolera/helium-notes/blob/main/docs/manual/README.md";

const code = (text: string) => h("code", {}, text);

const WRITING: Row[] = [
  ["[[Note]]", "help.writing1", "help.words.link"],
  ["[[Note#Heading]]", "help.writing2", "help.words.link"],
  ["[[?is:open #garden]]", "help.writing26", "help.words.link"],
  ["![[photo.jpg]]", "help.writing3", "help.words.image"],
  ["![[Note]]", "help.writing25", "help.words.embed"],
  ["![Title](https://youtu.be/…)", "help.writing27", "help.words.video"],
  ["[[report.pdf]]", "help.writing4", "help.words.file"],
  ["#tag", "help.writing5", "help.words.tag"],
  ["[status: active]", "help.writing6", "help.words.attribute"],
  ["[due: 2026-12-15]", "help.writing7", "help.words.due"],
  ["* [ ] task", "help.writing8", "help.words.task"],
  ["* [/] task", "help.writing9", "help.words.doing"],
  ["* [-] task", "help.writing10", "help.words.cancelled"],
  ["[list: checklist]", "help.writing11", "help.words.checklist"],
  ["[location: 45.46421, 9.19003]", "help.writing12", "help.words.location", "maps"],
  ["[repeat: monthly]", "help.writing13", "help.words.repeat"],
  ["---", "help.writing14", "help.words.attribute"],
  ["==text==", "help.writing15", "help.words.highlight"],
  ["icon:car", "help.writing16", "help.words.icon"],
  ["```ts", "help.writing17", "help.words.code"],
  ["```mermaid", "help.writing18", "help.words.diagram", "mermaid.enabled"],
  ["$x^2$", "help.writing19", "help.words.math", "math.enabled"],
  ["$$ … $$", "help.writing20", "help.words.math"],
  ["```calc", "help.writing21", "help.words.calc"],
  ["`=total`", "help.writing22", "help.words.calc"],
  ["```qr", "help.writing24", "help.words.qr"],
  ["Attachments", "help.writing23", "help.words.file"],
];

/** The HTML tags notes may use (shared/html-tags.ts). */
const HTML: Row[] = [
  ["<kbd>Ctrl</kbd>", "help.html1", "help.words.keys"],
  ["H<sub>2</sub>O, m<sup>2</sup>", "help.html2", "help.words.subscript"],
  ["<u>text</u>", "help.html3", "help.words.underline"],
  ['<abbr title="HyperText Markup Language">HTML</abbr>', "help.html4", "help.words.abbreviation"],
  ["one<br>two", "help.html5", "help.words.lineBreak"],
  ["<details>", "help.html6", "help.words.fold"],
  ["<!-- text -->", "help.html7", "help.words.comment"],
];

const SEARCH: Row[] = [
  ["garden", "help.search1"],
  ['"raised beds"', "help.search2", "help.words.phrase"],
  ["#garden", "help.search3", "help.words.tag"],
  ["#garden,work", "help.search4", "help.words.any"],
  ["status:active", "help.search5", "help.words.attribute"],
  ['with:"Anna B"', "help.search6", "help.words.attribute"],
  ["due<=today+7", "help.search7", "help.words.compare"],
  ["changed>today-7", "help.search8", "help.words.changed"],
  ["has:due", "help.search9", "help.words.attribute"],
  ["near:here,2km", "help.search10", "help.words.location"],
  ["is:task", "help.search11", "help.words.task"],
  ["is:doing", "help.search12", "help.words.doing"],
  ["is:note", "help.search13"],
  ["is:broken", "help.search14", "help.words.broken"],
  ["is:unresolved", "help.search15", "help.words.broken"],
  ["is:tagged", "help.search16", "help.words.tag"],
  ['links-to:"Garden plan"', "help.search17", "help.words.backlinks"],
  ['linked-from:"Garden plan"', "help.search18", "help.words.backlinks"],
  ["folder:Projects", "help.search19", "help.words.folder"],
  ['in:"Garden plan"', "help.search23"],
  ["-compost", "help.search20", "help.words.exclude"],
  ["#garden OR #work", "help.search21", "help.words.any"],
  ["(#garden is:open) OR #work", "help.search22", "help.words.brackets"],
];

/** A widget's settings, as the parser reads them (shared/widgets.ts). */
function settingRows(kind: WidgetKind): TextRow[] {
  return WIDGET_SETTINGS[kind].map((spec) => [settingExample(spec), spec.help, `${spec.label} ${spec.name === "sort" ? t("help.words.order") : ""}`]);
}

/** Using a checklist in view mode (list-view.ts): what to do (words, translated), then what it does. */
const LISTS: [PlainKey, PlainKey, PlainKey][] = [
  ["help.lists1Action", "help.lists1", "help.words.task"],
  ["help.lists2Action", "help.lists2", "help.words.edit"],
  ["help.lists3Action", "help.lists3", "help.words.move"],
  ["help.lists4Action", "help.lists4", "help.words.move"],
  ["help.lists5Action", "help.lists5", "help.words.remove"],
  ["help.lists6Action", "help.lists6", "help.words.create"],
  ["help.lists7Action", "help.lists7", "help.words.remove"],
  ["help.lists8Action", "help.lists8", "help.words.reset"],
];

const PLACEHOLDERS: Row[] = [
  ["{{title}}", "help.placeholders1"],
  ["{{date}}", "help.placeholders2"],
  ["{{weekday}}", "help.placeholders3"],
  ["{{time}}", "help.placeholders4"],
  ["{{folder: Log/{{date}}}}", "help.placeholders5"],
  ["{{|}}", "help.placeholders6"],
];

/** Shortcuts away from the editor (shortcuts.ts): not while typing in a field. */
const KEYS: Row[] = [
  ["/", "help.keys1", "help.words.find"],
  ["?", "help.keys2"],
  ["n", "help.keys3", "help.words.create"],
  ["e", "help.keys4", "help.words.edit"],
  ["t", "help.keys5", "help.words.journal"],
  ["g h", "help.keys6", "help.words.home"],
  ["g j", "help.keys7", "help.words.journal"],
  ["g s", "help.keys8", "help.words.find"],
  ["Ctrl+F", "help.keys9", "help.words.find"],
];

/** While editing (editor.ts). */
const EDITOR_KEYS: Row[] = [
  ["Ctrl+Enter, Esc", "help.editorKeys1", "help.words.done"],
  ["Ctrl+S", "help.editorKeys2", "help.words.save"],
  ["Ctrl+B", "help.editorKeys3", "help.words.bold"],
  ["Ctrl+I", "help.editorKeys4", "help.words.italic"],
  ["Ctrl+E", "help.editorKeys5", "help.words.code"],
  ["Ctrl+Shift+X", "help.editorKeys6", "help.words.strikethrough"],
  ["Ctrl+K", "help.editorKeys7", "help.words.link"],
  ["Ctrl+click", "help.editorKeys17", "help.words.link"],
  ["Ctrl+Z, Ctrl+Shift+Z", "help.editorKeys8", "help.words.undo"],
  ["Ctrl+F", "help.editorKeys9", "help.words.find"],
  ["Enter, Shift+Enter", "help.editorKeys10", "help.words.find"],
  ["Ctrl+Alt+Enter", "help.editorKeys11", "help.words.find"],
  ["Alt+drag", "help.editorKeys12", "help.words.cursors"],
  ["Ctrl+Alt+↑, ↓", "help.editorKeys13", "help.words.cursors"],
  ["Tab, Shift+Tab", "help.editorKeys14", "help.words.table"],
  ["Enter", "help.editorKeys15", "help.words.table"],
  ["Alt+↑, ↓", "help.editorKeys16", "help.words.move"],
];

/** A fenced block, shown as it is written in a note. */
function example(text: string): HTMLPreElement {
  return h("pre", { class: "help-example" }, h("code", {}, text));
}

/**
 * The Help dialog, from the menu, the `?` key or a page's own help link (the search page opens
 * it at Search). It opens over the page, which stays as it was, with one section open. The field
 * at the top leaves only the rows and notes found, in every section.
 */
export function showHelpDialog(open: HelpSection = "writing"): void {
  if (document.querySelector(".help-dialog")) return;
  const touch = matchMedia("(pointer: coarse)").matches;
  const input = h("input", {
    type: "search",
    class: "settings-find-input",
    "aria-label": t("help.find"),
    placeholder: t("help.find"),
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    enterkeyhint: "search",
    oninput: () => filter(),
  });
  const none = h("p", { class: "muted help-find-none", role: "status" });
  const manual = note(
    ...tNodes("help.manual", {
      manual: h("a", { href: MANUAL_URL, target: "_blank", rel: "noopener noreferrer" }, t("help.manualLink")),
    }),
  );
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone help-dialog", "aria-labelledby": "help-title" },
    dialogHead("help-title", t("menu.help"), () => dialog.close()),
    h(
      "form",
      {
        class: "settings-find help-find",
        role: "search",
        onsubmit: (e: Event) => {
          e.preventDefault();
          // The matches are shown already: Enter puts a phone's keyboard away.
          if (touch) input.blur();
        },
      },
      icon(SEARCH_ICON),
      input,
    ),
    none,
    manual,
    section(
      t("help.writing"),
      "help.words.markdown",
      open === "writing",
      rows(WRITING),
      note(t("help.htmlNote")),
      rows(HTML),
    ),
    section(
      t("nav.search"),
      "help.words.find",
      open === "search",
      note(t("help.searchNote")),
      rows(SEARCH),
      lead(t("help.combine")),
      rows([
        ["is:open #garden due<today", "help.combine1"],
        ["is:open #garden OR #work due<today", "help.combine2"],
      ]),
    ),
    section(
      t("help.widgets"),
      "help.words.widgets",
      open === "widgets",
      note(t("help.widgetsNote")),
      example(`\`\`\`query title="${t("widget.titleExample")}" show=tasks limit=5\nis:open due<=today+7\n\`\`\``),
      lead(...tNodes("help.queryNote", { query: code("query") })),
      textRows(settingRows("query")),
      example("```tags sort=name\n#garden #work -#garden/archive\n```"),
      lead(...tNodes("help.tagsNote", { tags: code("tags") })),
      textRows(settingRows("tags")),
      example(`\`\`\`map title="${t("widget.mapTitleExample")}"\n#garden\n\`\`\``),
      lead(...tNodes("help.mapNote", { map: code("map"), settings: settingLink("map-widget.enabled") })),
      textRows(settingRows("map")),
      note(t("help.widgetsEditing")),
    ),
    section(
      t("help.lists"),
      "help.words.checklist",
      open === "lists",
      note(t("help.listsNote")),
      example(`## ${t("help.listsHeading")} ${CHECKLIST_MARKER}\n\n* [ ] ${t("help.listsExample1")}\n* [x] ${t("help.listsExample2")}`),
      note(t("help.listsItems")),
      textRows(LISTS.map(([action, meaning, words]) => [t(action), t(meaning), t(words)])),
      note(t("help.listsSaving")),
      textRows(CHECKLIST_OPTIONS.map((o) => [o.value, o.help()])),
    ),
    section(
      t("settings.templates"),
      "help.words.templates",
      open === "templates",
      lead(...tNodes("help.templatesNote", { braces: "{{", settings: settingLink("templates") })),
      rows(PLACEHOLDERS),
    ),
    section(
      t("help.keyboard"),
      "help.words.keys",
      open === "keyboard",
      note(t("help.keyboardNote")),
      rows(KEYS),
      note(t("help.zoomKeys")),
      lead(t("help.whileEditing")),
      rows(EDITOR_KEYS),
      note(t("help.sequence")),
    ),
  );
  const sections = [...dialog.querySelectorAll<HTMLDetailsElement>(".help-section")];
  /** The section open before the search, open again after it; undefined while not searching. */
  let before: HTMLDetailsElement | null | undefined;

  /** Leaves only what matches, its sections open; all as it was once the field is empty. */
  function filter(): void {
    const query = input.value.trim();
    if (query && before === undefined) {
      before = sections.find((s) => s.open) ?? null;
      // Without their shared name, several can be open.
      for (const s of sections) s.removeAttribute("name");
    }
    let found = 0;
    for (const s of sections) if (filterSection(s, query)) found++;
    if (query) for (const s of sections) s.open = !s.classList.contains("not-found");
    else if (before !== undefined) {
      for (const s of sections) s.open = s === before;
      for (const s of sections) s.setAttribute("name", SECTION_NAME);
      before = undefined;
    }
    // The manual may have what is not here.
    manual.classList.toggle("not-found", !!query && found > 0);
    none.textContent = query && !found ? t("help.findNone", { query }) : "";
    dialog.scrollTop = 0;
  }

  dialog.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && e.target === input && input.value) {
      // Empties the field first; pressed again, it closes the dialog.
      e.preventDefault();
      input.value = "";
      filter();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f" && document.activeElement !== input) {
      // As in the editor and on the Settings page; pressed again in the field, the browser's own find.
      e.preventDefault();
      input.focus();
      input.select();
    }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  // On a phone the keyboard would cover the sections: the field is a tap away (showModal focuses ×).
  if (!touch) input.focus({ preventScroll: true });
}

/**
 * Hides what does not match in a section, and the section when nothing does: its rows by their
 * text and other words, its notes by their text, each with the section's own, so that its title
 * finds all of it. A note that leads its rows stays with them; an example only with everything.
 */
function filterSection(section: HTMLElement, query: string): boolean {
  const title = section.dataset.find!;
  const whole = matchesWords(title, query);
  const show = (el: Element, shown: boolean) => {
    el.classList.toggle("not-found", !shown);
    return shown;
  };
  const matches = (text: string) => whole || matchesWords(`${title} ${text}`, query);
  let any = whole;
  // From the end: a note that leads rows is shown when they are.
  let rowsAfter = false;
  for (const el of [...section.children].reverse()) {
    if (el.matches("summary")) continue;
    if (el.matches(".help-rows")) {
      rowsAfter = false;
      for (const row of el.querySelectorAll("li")) if (show(row, matches(row.dataset.find!))) rowsAfter = true;
      if (rowsAfter) any = true;
      continue;
    }
    const shown = el.matches("pre") ? whole : matches(el.textContent) || ((el as HTMLElement).dataset.lead !== undefined && rowsAfter);
    if (show(el, shown)) any = true;
    rowsAfter = false;
  }
  return show(section, any);
}

/** The syntax and shortcuts found by `query` by their own words, as the tests check. */
export function findRows(query: string): string[] {
  return [WRITING, HTML, SEARCH, PLACEHOLDERS, KEYS, EDITOR_KEYS].flat().filter((row) => matchesWords(findText(rowTexts(row)), query)).map(([code]) => code);
}

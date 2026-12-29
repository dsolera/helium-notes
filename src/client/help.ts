import { CHECKLIST_MARKER, CHECKLIST_OPTIONS } from "../shared/checklist";
import { t, tNodes, type PlainKey } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { settingExample, WIDGET_SETTINGS, type WidgetKind } from "../shared/widgets";

/** The code as written (syntax, never translated), then the catalog key of what it does. */
type Row = [code: string, meaning: PlainKey];

/** The dialog's sections, in order: the one to open is chosen by the caller (Writing by default). */
export type HelpSection = "writing" | "search" | "widgets" | "lists" | "templates" | "keyboard";

/** A list of syntax examples: the code, then what it does. */
function rows(items: Row[]): HTMLUListElement {
  return textRows(items.map(([code, meaning]) => [code, t(meaning)]));
}

/** Rows whose both columns are text already. */
function textRows(items: [string, string][]): HTMLUListElement {
  return h("ul", { class: "help-rows" }, ...items.map(([code, meaning]) => h("li", {}, h("code", {}, code), h("span", {}, meaning))));
}

/**
 * A section that opens on tap, so the dialog fits a phone screen with all of them closed. They
 * share a name, so opening one closes the one open (the browser does it; where it cannot, several
 * stay open, which still works).
 */
function section(title: string, open: boolean, ...children: Node[]): HTMLDetailsElement {
  return h("details", { class: "help-section", name: "help-section", open }, h("summary", { class: "fold-row" }, h("span", {}, title), foldChevron()), ...children);
}

function note(...children: (Node | string)[]): HTMLParagraphElement {
  return h("p", { class: "help-note" }, ...children);
}

/** The full reference, on GitHub: a page per topic, in English whatever the interface's language. */
const MANUAL_URL = "https://github.com/dsolera/helium-notes/tree/main/docs/manual";

const code = (text: string) => h("code", {}, text);

const WRITING: Row[] = [
  ["[[Note]]", "help.writing1"],
  ["[[Note#Heading]]", "help.writing2"],
  ["[[?is:open #garden]]", "help.writing26"],
  ["![[photo.jpg]]", "help.writing3"],
  ["![[Note]]", "help.writing25"],
  ["[[report.pdf]]", "help.writing4"],
  ["#tag", "help.writing5"],
  ["[status: active]", "help.writing6"],
  ["[due: 2026-12-15]", "help.writing7"],
  ["* [ ] task", "help.writing8"],
  ["* [/] task", "help.writing9"],
  ["* [-] task", "help.writing10"],
  ["[list: checklist]", "help.writing11"],
  ["[location: 45.46421, 9.19003]", "help.writing12"],
  ["[repeat: monthly]", "help.writing13"],
  ["---", "help.writing14"],
  ["==text==", "help.writing15"],
  ["icon:car", "help.writing16"],
  ["```ts", "help.writing17"],
  ["```mermaid", "help.writing18"],
  ["$x^2$", "help.writing19"],
  ["$$ … $$", "help.writing20"],
  ["```calc", "help.writing21"],
  ["`=total`", "help.writing22"],
  ["```qr", "help.writing24"],
  ["Attachments", "help.writing23"],
];

/** The HTML tags notes may use (shared/html-tags.ts). */
const HTML: Row[] = [
  ["<kbd>Ctrl</kbd>", "help.html1"],
  ["H<sub>2</sub>O, m<sup>2</sup>", "help.html2"],
  ["<u>text</u>", "help.html3"],
  ['<abbr title="HyperText Markup Language">HTML</abbr>', "help.html4"],
  ["one<br>two", "help.html5"],
  ["<details>", "help.html6"],
  ["<!-- text -->", "help.html7"],
];

const SEARCH: Row[] = [
  ["garden", "help.search1"],
  ['"raised beds"', "help.search2"],
  ["#garden", "help.search3"],
  ["#garden,work", "help.search4"],
  ["status:active", "help.search5"],
  ['with:"Anna B"', "help.search6"],
  ["due<=today+7", "help.search7"],
  ["changed>today-7", "help.search8"],
  ["has:due", "help.search9"],
  ["near:here,2km", "help.search10"],
  ["is:task", "help.search11"],
  ["is:doing", "help.search12"],
  ["is:note", "help.search13"],
  ["is:broken", "help.search14"],
  ["is:unresolved", "help.search15"],
  ["is:tagged", "help.search16"],
  ['links-to:"Garden plan"', "help.search17"],
  ['linked-from:"Garden plan"', "help.search18"],
  ["folder:Projects", "help.search19"],
  ["-compost", "help.search20"],
  ["#garden OR #work", "help.search21"],
  ["(#garden is:open) OR #work", "help.search22"],
];

/** A widget's settings, as the parser reads them (shared/widgets.ts). */
function settingRows(kind: WidgetKind): [string, string][] {
  return WIDGET_SETTINGS[kind].map((spec) => [settingExample(spec), spec.help]);
}

/** Using a checklist in view mode (list-view.ts): what to do (words, translated), then what it does. */
const LISTS: [PlainKey, PlainKey][] = [
  ["help.lists1Action", "help.lists1"],
  ["help.lists2Action", "help.lists2"],
  ["help.lists3Action", "help.lists3"],
  ["help.lists4Action", "help.lists4"],
  ["help.lists5Action", "help.lists5"],
  ["help.lists6Action", "help.lists6"],
  ["help.lists7Action", "help.lists7"],
  ["help.lists8Action", "help.lists8"],
];

const PLACEHOLDERS: Row[] = [
  ["{{title}}", "help.placeholders1"],
  ["{{date}}", "help.placeholders2"],
  ["{{weekday}}", "help.placeholders3"],
  ["{{time}}", "help.placeholders4"],
  ["{{folder: Log/{{date}}}}", "help.placeholders5"],
];

/** Shortcuts away from the editor (shortcuts.ts): not while typing in a field. */
const KEYS: Row[] = [
  ["/", "help.keys1"],
  ["?", "help.keys2"],
  ["n", "help.keys3"],
  ["e", "help.keys4"],
  ["t", "help.keys5"],
  ["g h", "help.keys6"],
  ["g j", "help.keys7"],
  ["g s", "help.keys8"],
  ["Ctrl+F", "help.keys9"],
];

/** While editing (editor.ts). */
const EDITOR_KEYS: Row[] = [
  ["Ctrl+Enter, Esc", "help.editorKeys1"],
  ["Ctrl+S", "help.editorKeys2"],
  ["Ctrl+B", "help.editorKeys3"],
  ["Ctrl+I", "help.editorKeys4"],
  ["Ctrl+E", "help.editorKeys5"],
  ["Ctrl+Shift+X", "help.editorKeys6"],
  ["Ctrl+K", "help.editorKeys7"],
  ["Ctrl+Z, Ctrl+Shift+Z", "help.editorKeys8"],
  ["Ctrl+F", "help.editorKeys9"],
  ["Enter, Shift+Enter", "help.editorKeys10"],
  ["Ctrl+Alt+Enter", "help.editorKeys11"],
  ["Alt+drag", "help.editorKeys12"],
  ["Ctrl+Alt+↑, ↓", "help.editorKeys13"],
  ["Tab, Shift+Tab", "help.editorKeys14"],
  ["Enter", "help.editorKeys15"],
  ["Alt+↑, ↓", "help.editorKeys16"],
];

/** A fenced block, shown as it is written in a note. */
function example(text: string): HTMLPreElement {
  return h("pre", { class: "help-example" }, h("code", {}, text));
}

/**
 * The Help dialog, from the menu, the `?` key or a page's own help link (the search page opens
 * it at Search). It opens over the page, which stays as it was, with one section open.
 */
export function showHelpDialog(open: HelpSection = "writing"): void {
  if (document.querySelector(".help-dialog")) return;
  const dialog = h(
    "dialog",
    { class: "dialog full-on-phone help-dialog", "aria-labelledby": "help-title" },
    dialogHead("help-title", t("menu.help"), () => dialog.close()),
    note(
      ...tNodes("help.manual", {
        manual: h("a", { href: MANUAL_URL, target: "_blank", rel: "noopener noreferrer" }, t("help.manualLink")),
      }),
    ),
    section(
      t("help.writing"),
      open === "writing",
      rows(WRITING),
      note(t("help.htmlNote")),
      rows(HTML),
    ),
    section(
      t("nav.search"),
      open === "search",
      note(t("help.searchNote")),
      rows(SEARCH),
      note(t("help.combine")),
      rows([
        ["is:open #garden due<today", "help.combine1"],
        ["is:open #garden OR #work due<today", "help.combine2"],
      ]),
    ),
    section(
      t("help.widgets"),
      open === "widgets",
      note(t("help.widgetsNote")),
      example(`\`\`\`query title="${t("widget.titleExample")}" show=tasks limit=5\nis:open due<=today+7\n\`\`\``),
      note(...tNodes("help.queryNote", { query: code("query") })),
      textRows(settingRows("query")),
      example("```tags sort=name\n#garden #work -#garden/archive\n```"),
      note(...tNodes("help.tagsNote", { tags: code("tags") })),
      textRows(settingRows("tags")),
      note(t("help.widgetsEditing")),
    ),
    section(
      t("help.lists"),
      open === "lists",
      note(t("help.listsNote")),
      example(`## ${t("help.listsHeading")} ${CHECKLIST_MARKER}\n\n* [ ] ${t("help.listsExample1")}\n* [x] ${t("help.listsExample2")}`),
      note(t("help.listsItems")),
      textRows(LISTS.map(([action, meaning]) => [t(action), t(meaning)])),
      note(t("help.listsSaving")),
      textRows(CHECKLIST_OPTIONS.map((o) => [o.value, o.help()])),
    ),
    section(
      t("settings.templates"),
      open === "templates",
      note(t("help.templatesNote", { braces: "{{" })),
      rows(PLACEHOLDERS),
    ),
    section(
      t("help.keyboard"),
      open === "keyboard",
      note(t("help.keyboardNote")),
      rows(KEYS),
      note(t("help.zoomKeys")),
      note(t("help.whileEditing")),
      rows(EDITOR_KEYS),
      note(t("help.sequence")),
    ),
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

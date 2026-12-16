import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { settingExample, WIDGET_SETTINGS, type WidgetKind } from "../shared/widgets";

type Row = [code: string, meaning: string];

/** The dialog's sections, in order: the one to open is chosen by the caller (Writing by default). */
export type HelpSection = "writing" | "search" | "widgets" | "lists" | "templates" | "keyboard";

/** A list of syntax examples: the code, then what it does. */
function rows(items: Row[]): HTMLUListElement {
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

const code = (text: string) => h("code", {}, text);

const WRITING: Row[] = [
  ["[[Note]]", "a link to a note; [[Note|text]] shows the text"],
  ["[[Note#Heading]]", "a link to a section of a note; [[#Heading]] in the same note"],
  ["![[photo.jpg]]", "a file by name: an image is shown, another file linked. Add |alt text for an image's text"],
  ["[[report.pdf]]", "a link to a file by name, never shown in place"],
  ["#tag", "a tag; #garden/veg is under #garden"],
  ["[status: active]", "an attribute: of the note, or of the list item it is in"],
  ["[due: 2026-12-15]", "a due date, for a note or a task (2026/12/15 works too). While editing, [due: offers dates (today, tomorrow, in a week…) and Pick a date…; tap a due date to change it. Open tasks overdue or due today put a dot on the menu"],
  ["- [ ] task", "a task, ticked in view mode; ticking one with a due date adds [done: today's date]. Typing [ after a list marker offers the four boxes"],
  ["- [/] task", "in progress (partly done): still open, in the Todo widget and the menu's dot. Ticking it makes it done"],
  ["- [-] task", "cancelled: closed but not done, grey and struck through. Unticking it opens it again"],
  ["```list", "a list to use in view mode, as a shopping list: tick, add, move and remove items without the editor (see Lists)"],
  ["[location: 45.46421, 9.19003]", "a place, latitude then longitude: the pin in the phone toolbar writes where you are (over HTTPS only). It opens the map chosen in Settings"],
  ["[repeat: monthly]", "with a due date: ticking the task adds the next one under it. Also daily, weekly, yearly, every 3 days, weekdays, or days of the week (monday, thursday). While editing, [repeat: offers them, and Custom… builds any other"],
  ["---", "at the very top, between two --- lines: YAML frontmatter, as other apps write it. Its simple keys show as the note's attributes and tags: as its tags, all in one block at the top; the rest is hidden but found by a search. Data only: nothing in it changes how Markling works"],
  ["==text==", "highlighted"],
  ["icon:car", "an icon from Font Awesome Free, by its name on fontawesome.com (icon:github for a brand); icon:bell/outline is its outline style. Typing icon: offers the icons, found by name or by words such as money; the toolbar's star opens them all, by category. An unknown name stays as written, underlined"],
  ["```ts", "a code block in a language, coloured. While editing, a letter after ``` offers the language names that work (```jav: java, javascript) and closes the block"],
  ["```mermaid", "a Mermaid diagram (flowchart, sequenceDiagram, mindmap, gantt, pie…), drawn when reading the note once Diagrams is on in Settings; otherwise, or with a mistake in it, shown as code. Icons as in the text: icon:car in a label, or a node A@{ icon: \"icon:car\" }"],
  ["$x^2$", "a LaTeX formula in the line, typeset when reading the note once Math is on in Settings. No space just inside the dollars ($5 and $10 stay text); \\$ is a dollar sign"],
  ["$$ … $$", "a formula on lines of its own, centred: $$ on the first and last line (or ```math)"],
  ["```calc", "a calculation, worked out once Math is on: one per line (price = 12.50, total = price * 3 * (1 + 22%), 42 km / 3.5 h to km/h), each shown with its result; # starts a comment. ```calc precision=2 rounds to 2 decimals. A note's numeric attributes ([servings: 4]) can be used by name"],
  ["`=total`", "inline code starting with =: the value of the expression, with the note's variables (round(total, 2))"],
  ["Attachments", "while editing, paste, drop or pick files: they go to the Attachments folder next to the note"],
];

/** The HTML tags notes may use (shared/html-tags.ts). */
const HTML: Row[] = [
  ["<kbd>Ctrl</kbd>", "a key, drawn as a key cap"],
  ["H<sub>2</sub>O, m<sup>2</sup>", "lowered and raised text"],
  ["<u>text</u>", "underlined (<ins> too); <s> and <del> strike through, <small> is smaller"],
  ['<abbr title="HyperText Markup Language">HTML</abbr>', "an abbreviation, with its meaning on hover"],
  ["one<br>two", "a line break, in a table cell too"],
  ["<details>", "a folded section, tapped to open: <summary>Title</summary> on the same line or the next, the contents after a blank line, then </details> on a line of its own. <details open> starts it open"],
  ["<!-- text -->", "a comment: not shown, still found by search"],
];

const SEARCH: Row[] = [
  ["garden", "notes with a word starting with it, and files by name"],
  ['"raised beds"', "these words in this order"],
  ["#garden", "notes with the tag, or a tag under it"],
  ["#garden,work", "notes with any of these tags"],
  ["status:active", "notes with the attribute [status: active]"],
  ['with:"Anna B"', "an attribute value with spaces"],
  ["due<=today+7", "compare with < <= > >=: dates (today, tomorrow, yesterday, today+7), numbers or text"],
  ["changed>today-7", "notes (and the tasks in them) last changed after a date: changed:today, changed<2026-01-01"],
  ["has:due", "notes with the attribute, whatever its value"],
  ["near:here,2km", "notes and tasks with a [location: …] within 2 km of this device (over HTTPS); 1 km without a distance. near:45.46,9.19,500m around a place"],
  ["is:task", "all tasks; is:open by due date (in progress too), is:done completed"],
  ["is:doing", "tasks in progress; is:cancelled the cancelled ones"],
  ["is:note", "every note; -is:note every file"],
  ["is:broken", "notes with a link or image whose target is gone"],
  ["is:unresolved", "notes with a [[link]] to a note that does not exist yet"],
  ["is:tagged", "notes with at least one tag"],
  ['links-to:"Garden plan"', "notes linking to that note (or file), named as in a [[link]]; in a widget, links-to:this is the note it is in"],
  ['linked-from:"Garden plan"', "the notes and files that note links to; linked-from:this in a widget"],
  ["folder:Projects", "notes, files and tasks in the folder or one under it; folder:/ the top"],
  ["-compost", "without it; works with any term"],
  ["#garden OR #work", "either term; OR (in capitals) joins only the terms beside it"],
  ["(#garden is:open) OR #work", "parentheses: all the terms inside, as one term; -( … ) leaves them out together"],
];

/** A widget's settings, as the parser reads them (shared/widgets.ts). */
function settingRows(kind: WidgetKind): Row[] {
  return WIDGET_SETTINGS[kind].map((spec) => [settingExample(spec), spec.help]);
}

/** Using a list block in view mode (list-view.ts). */
const LISTS: Row[] = [
  ["Tap a box", "tick the item: it moves under the open ones at once. Untick it and it goes back to its place"],
  ["Tap an item's text", "edit it in place: Enter or tapping elsewhere saves, Escape leaves it as it was"],
  ["Drag an item", "move it within its group: on a phone, press and hold it until it lifts, then drag; with a mouse, just drag (a click still edits). The page scrolls near the screen's edges"],
  ["Alt+↑, Alt+↓", "on an item's checkbox: move it up or down"],
  ["×", "remove the item; Undo in the message puts it back"],
  ["Add an item", "the field under the open items: Enter or + adds at the end, and the field stays ready for the next. An item already there is unticked instead"],
  ["Remove ticked", "at the end of the ticked items (inside the fold when folded): remove them all, with Undo"],
  ["Untick all", "start again with the same list"],
];

const PLACEHOLDERS: Row[] = [
  ["{{title}}", "the new note's name"],
  ["{{date}}", "today (a journal entry's day); {{date+7}}, {{date-1}}"],
  ["{{weekday}}", "that day's name"],
  ["{{time}}", "the time now"],
];

/** Shortcuts away from the editor (shortcuts.ts): not while typing in a field. */
const KEYS: Row[] = [
  ["/", "search; Ctrl+K (⌘K) also from a text field"],
  ["?", "this help"],
  ["n", "new note"],
  ["e", "edit the open note"],
  ["t", "today's journal entry (with the journal on)"],
  ["g h", "go to Home"],
  ["g j", "go to the journal calendar (with the journal on)"],
  ["g s", "go to search"],
];

/** While editing (editor.ts). */
const EDITOR_KEYS: Row[] = [
  ["Ctrl+Enter, Esc", "done (Esc first closes the suggestions, or Find)"],
  ["Ctrl+S", "save now (it saves as you type anyway)"],
  ["Ctrl+B", "bold"],
  ["Ctrl+I", "italic"],
  ["Ctrl+E", "inline code"],
  ["Ctrl+Shift+X", "strikethrough"],
  ["Ctrl+K", "link"],
  ["Ctrl+Z, Ctrl+Shift+Z", "undo, redo"],
  ["Ctrl+F", "find and replace in the note"],
  ["Enter, Shift+Enter", "next, previous match (F3, Ctrl+G too)"],
  ["Ctrl+Alt+Enter", "replace all"],
  ["Alt+drag", "select a column, typing on every line (Esc: one cursor)"],
  ["Ctrl+Alt+↑, ↓", "add a cursor above, below"],
  ["Tab, Shift+Tab", "in a table: next, previous cell (Tab in the last one adds a row)"],
  ["Enter", "in a table: new row (on an empty last row: out of the table)"],
  ["Alt+↑, ↓", "move the list item, with its sub-items, up or down among its own; in a table the row, elsewhere the line"],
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
    dialogHead("help-title", "Help", () => dialog.close()),
    section(
      "Writing",
      open === "writing",
      rows(WRITING),
      note("HTML: only these tags work, without other attributes, and each closed in the same paragraph (a section anywhere in the same list item, quote or note). Any other HTML is shown as text."),
      rows(HTML),
    ),
    section(
      "Search",
      open === "search",
      note("The search box and query widgets share this syntax. Every term must match. While you type, terms are suggested (Ctrl+Space anywhere): tap one, or choose it with the arrows and Enter."),
      rows(SEARCH),
      note("Terms combine, each one narrowing the results:"),
      rows([
        ["is:open #garden due<today", "overdue tasks in notes tagged #garden"],
        ["is:open #garden OR #work due<today", "overdue tasks in notes tagged #garden or #work"],
      ]),
    ),
    section(
      "Widgets",
      open === "widgets",
      note("A widget is a fenced code block in a note, shown in view mode."),
      example('```query title="This week" show=tasks limit=5\nis:open due<=today+7\n```'),
      note("A ", code("query"), " widget shows a search's results. Settings on its first line:"),
      rows(settingRows("query")),
      example("```tags sort=name\n#garden #work -#garden/archive\n```"),
      note(
        "A ",
        code("tags"),
        " widget lists tags with their number of notes. Inside the block: the tags to show, with the tags under them, and with - the tags to leave out; empty, every tag. A title, when set, opens the search for those notes. Settings:",
      ),
      rows(settingRows("tags")),
      note("A ", code("list"), " block is a widget too: see Lists."),
      note("While editing, type ```q, ```t or ```l for a widget; on its first line, a space offers the settings and = their values. For query and tags, Configure…, at the end of that list (Ctrl+Space anywhere on the line), opens a dialog with every setting and a preview."),
    ),
    section(
      "Lists",
      open === "lists",
      note("A list block is a list to use in view mode without opening the editor, such as a shopping list. It is a fenced code block in the list language:"),
      example('```list title="Groceries"\n- [ ] Milk\n- [x] Bread\nApples\n```'),
      note("One item per line: - [ ] text, - [x] text, or the text alone. Items are plain text, not tasks: no links, tags or due dates, and searches find their words but not as tasks."),
      rows(LISTS),
      note("Each change is saved at once, on the note as it is, so the same list used on two phones never conflicts. Offline, and inside a quote or a list item, a list is read only. Settings on its first line:"),
      rows(settingRows("list")),
    ),
    section(
      "Templates",
      open === "templates",
      note("Templates are edited under Settings, Templates. Placeholders in a template, filled when the note is created (type {{ for the list):"),
      rows(PLACEHOLDERS),
    ),
    section(
      "Keyboard",
      open === "keyboard",
      note("With a keyboard. On a Mac, ⌘ instead of Ctrl."),
      rows(KEYS),
      note("In an image or a diagram opened full screen (tap it): + and − zoom, 0 fits it to the screen, 1 shows it at 100%, the arrow keys move it, Escape closes it."),
      note("While editing:"),
      rows(EDITOR_KEYS),
      note("g h: press g, then h."),
    ),
    h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, "Close")),
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

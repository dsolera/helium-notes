import { api } from "./api";
import { h } from "./dom";
import { CHEVRON_ICON, icon } from "./header";
import { journalInfo } from "./journal";
import { knownMapsUrl } from "./maps";
import { localDate } from "../shared/values";

type Row = [code: string, meaning: string];

/** The dialog's sections, in order: the one to open is chosen by the caller (Writing by default). */
export type HelpSection = "writing" | "search" | "widgets" | "templates" | "keyboard" | "settings";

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
  return h("details", { class: "help-section", name: "help-section", open }, h("summary", {}, h("span", {}, title), icon(CHEVRON_ICON)), ...children);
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
  ["[due: 2026-12-15]", "a due date, for a note or a task (2026/12/15 works too). Open tasks overdue or due today put a dot on the menu"],
  ["- [ ] task", "a task, ticked in view mode; ticking one with a due date adds [done: today's date]. Typing [ after a list marker offers the four boxes"],
  ["- [/] task", "in progress (partly done): still open, in the Todo widget and the menu's dot. Ticking it makes it done"],
  ["- [-] task", "cancelled: closed but not done, grey and struck through. Unticking it opens it again"],
  ["[location: 45.46421, 9.19003]", "a place, latitude then longitude: the pin in the phone toolbar writes where you are (over HTTPS only). It opens the map set by maps in config.yaml"],
  ["[repeat: monthly]", "with a due date: ticking the task adds the next one under it. Also daily, weekly, yearly, every 3 days, weekdays, or days of the week (monday, thursday)"],
  ["==text==", "highlighted"],
  ["Attachments", "while editing, paste, drop or pick files: they go to the Attachments folder next to the note"],
];

const SEARCH: Row[] = [
  ["garden", "notes with a word starting with it, and files by name"],
  ['"raised beds"', "these words in this order"],
  ["#garden", "notes with the tag, or a tag under it"],
  ["#garden,work", "notes with any of these tags"],
  ["status:active", "notes with the attribute [status: active]"],
  ['with:"Anna B"', "an attribute value with spaces"],
  ["due<=today+7", "compare with < <= > >=: dates (today, tomorrow, yesterday, today+7), numbers or text"],
  ["has:due", "notes with the attribute, whatever its value"],
  ["near:here,2km", "notes and tasks with a [location: …] within 2 km of this device (over HTTPS); 1 km without a distance. near:45.46,9.19,500m around a place"],
  ["is:task", "all tasks; is:open by due date (in progress too), is:done completed"],
  ["is:doing", "tasks in progress; is:cancelled the cancelled ones"],
  ["is:note", "every note; -is:note every file"],
  ["is:broken", "notes with a link or image whose target is gone"],
  ["is:unresolved", "notes with a [[link]] to a note that does not exist yet"],
  ["is:tagged", "notes with at least one tag"],
  ["folder:Projects", "notes, files and tasks in the folder or one under it; folder:/ the top"],
  ["-compost", "without it; works with any term"],
];

const QUERY_SETTINGS: Row[] = [
  ['title="This week"', "a title: a heading one level below the one above the widget"],
  ["limit=10", "rows shown, 1 to 100"],
  ["show=notes|tasks|files", "one group only"],
  ["sort=relevance|name|modified", "how notes are sorted"],
  ["open=top|line", "a row opens its note at the top, or at the line found"],
];

const TAGS_SETTINGS: Row[] = [
  ['title="Tags"', "a title, as for query"],
  ["limit=20", "tags shown"],
  ["sort=count|name", "most used first, or by name"],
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
  ["Ctrl+Enter, Esc", "done (Esc first closes the suggestions)"],
  ["Ctrl+S", "save now (it saves as you type anyway)"],
  ["Ctrl+B", "bold"],
  ["Ctrl+I", "italic"],
  ["Ctrl+E", "inline code"],
  ["Ctrl+Shift+X", "strikethrough"],
  ["Ctrl+K", "link"],
  ["Ctrl+Z, Ctrl+Shift+Z", "undo, redo"],
];

/** A fenced block, shown as it is written in a note. */
function example(text: string): HTMLPreElement {
  return h("pre", { class: "help-example" }, h("code", {}, text));
}

/**
 * Settings in use: what the server says (the journal folder, its today, the map, the notification
 * time, the templates), with where each is changed. Filled once the answers arrive; offline, what is known.
 */
function settingsSection(open: boolean): HTMLDetailsElement {
  const list = h("ul", { class: "help-rows" }, h("li", {}, h("span", {}, "Loading…")));
  const item = (label: string, value: string, meaning: string) => h("li", {}, h("span", { class: "help-label" }, label), code(value), h("span", {}, meaning));

  void Promise.all([
    journalInfo(),
    api<{ templates: string[] }>("GET", "/api/templates").catch(() => null),
    api<{ time: string | null }>("GET", "/api/push").catch(() => null),
  ]).then(([journal, templates, push]) => {
    const items = [
      journal.folder
        ? item("Journal folder", journal.folder, "set by journal.folder in config.yaml, in the data folder")
        : item("Journal", "off", "name its folder in journal.folder in config.yaml, in the data folder, to turn it on"),
      item(
        "Today",
        journal.today,
        journal.today === localDate(new Date())
          ? "in the server's time zone (TZ): today in searches, templates and the journal. Due colours, the due dot and [done: …] use this device's date"
          : "in the server's time zone (TZ), which is not this device's: set TZ to change it. Due colours, the due dot and [done: …] use this device's date",
      ),
      item("Maps", knownMapsUrl(), "where a [location: …] opens: set by maps in config.yaml, in the data folder; {lat} and {lon} stand for the place"),
    ];
    if (push) {
      items.push(
        item(
          "Notifications",
          push.time ?? "off",
          push.time
            ? "the daily notification of tasks due, in the server's time zone (TZ): set by notifications.time in config.yaml; turned on for each device in Account"
            : "the daily notification of tasks due is off: set notifications.time in config.yaml to a time to send it",
        ),
      );
    }
    if (templates) {
      const names = templates.templates;
      items.push(
        item(
          "Templates",
          names.length ? names.join(", ") : "none",
          "Markdown files in the templates folder of the data folder; Default is chosen at first, Journal starts the journal entries",
        ),
      );
    }
    list.replaceChildren(...items);
  });
  return section("Settings in use", open, list);
}

/**
 * The Help dialog, from the menu, the `?` key or a page's own help link (the search page opens
 * it at Search). It opens over the page, which stays as it was, with one section open.
 */
export function showHelpDialog(open: HelpSection = "writing"): void {
  if (document.querySelector(".help-dialog")) return;
  const dialog = h(
    "dialog",
    { class: "dialog help-dialog", "aria-labelledby": "help-title" },
    h("h2", { id: "help-title" }, "Help"),
    section("Writing", open === "writing", rows(WRITING)),
    section(
      "Search",
      open === "search",
      note("The search box and query widgets share this syntax. Every term must match."),
      rows(SEARCH),
      note("Terms combine, each one narrowing the results:"),
      rows([["is:open #garden due<today", "overdue tasks in notes tagged #garden"]]),
    ),
    section(
      "Widgets",
      open === "widgets",
      note("A widget is a fenced code block in a note, shown in view mode."),
      example('```query title="This week" show=tasks limit=5\nis:open due<=today+7\n```'),
      note("A ", code("query"), " widget shows a search's results. Settings on its first line:"),
      rows(QUERY_SETTINGS),
      example("```tags sort=name\n#garden #work -#garden/archive\n```"),
      note(
        "A ",
        code("tags"),
        " widget lists tags with their number of notes. Inside the block: the tags to show, with the tags under them, and with - the tags to leave out; empty, every tag. A title, when set, opens the search for those notes. Settings:",
      ),
      rows(TAGS_SETTINGS),
    ),
    section("Templates", open === "templates", note("Placeholders in a template, filled when the note is created:"), rows(PLACEHOLDERS)),
    section(
      "Keyboard",
      open === "keyboard",
      note("With a keyboard. On a Mac, ⌘ instead of Ctrl."),
      rows(KEYS),
      note("While editing:"),
      rows(EDITOR_KEYS),
      note("g h: press g, then h."),
    ),
    settingsSection(open === "settings"),
    h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, "Close")),
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

# Home, templates and journal

[Manual](../../README.md) · [Setup and configuration](../../README.md)

## Home page

Home (`/`) shows the note `Home.md` at the top of `/data/notes/`. Edit it like any other note, for example to add query widgets; it cannot be renamed or deleted from Helium Notes. On the first start, Helium Notes creates it with the recently changed notes and the tags, and a short guide below them: a line saying that the widgets fill as you create notes, a few tasks to tick that try the app, and habits that keep Markdown readable in any other app, each shown in use: press Edit to see how it is written. Once read, delete the guide, from **Welcome to Helium Notes** to the end. If Home goes missing, it offers to create it again, with the recently changed notes and the tags only.

## Templates

New notes (the `+` in the top bar) can start from a template: a Markdown file in `/data/templates/`, named as it should appear (`Meeting.md` shows as "Meeting"). Tags written in a template are the new note's tags. **Settings** → **Templates** lists them, creates them (empty, or as a copy of another), and opens each in the note editor, without a view mode, saved as it is typed; tapping its name in the top bar renames or deletes it, as for a note. Default and Journal are always listed, and can be edited but neither renamed nor deleted: their **Reset to built-in…** puts back what Helium Notes started with. The files can still be edited with any editor. Placeholders, filled when the note is created (type `{{` in the editor for the list):

| Placeholder | Becomes |
| --- | --- |
| `{{title}}` | the new note's name |
| `{{date}}`, `{{date+7}}`, `{{date-1}}` | today's date (in `TZ`), or another day: `2026-11-27`; in a journal entry, the entry's day |
| `{{weekday}}` | that day's name: `Friday` |
| `{{time}}` | the time now: `09:30` |
| `{{folder: Work/Meetings}}` | nothing: the folder the notes go in, on a line of its own |
| `{{\|}}` | nothing: where the cursor starts |

A template with a `{{folder: Work/Meetings}}` line fills in the Folder field of New note when it is chosen, instead of the current note's folder. You can still change it, and a folder you typed or picked is not replaced. `{{date}}` (also `{{date+7}}`), `{{weekday}}` and `{{time}}` work in it: `{{folder: Log/{{date}}}}` puts each day's notes in a folder of their own. The time is written `09.30` there, as folder names cannot have a colon on Windows. `{{folder:}}` is the top folder. The line is left out of the note, with the empty lines around it. In `Default.md`, it applies whenever New note opens. Notes created from a link and journal entries keep their own folder.

A new note opens with the cursor at its end, or where its template has `{{|}}`: `* {{|}}` under a heading, for example, to start with the first item of a list. It works in `Journal.md` too, when an entry is created. The first one counts, and none is left in the note.

Anything else between `{{ }}` stays as written. `Default.md` is the default template: chosen at first in the New note dialog, and used for notes created by opening a link to a missing note. Put there what every new note should start with, such as its tags (`# {{title}}`, then `#inbox`). On the first start, Helium Notes creates the templates folder with a `Default.md` that is just `## {{title}}`, ready to change; once the folder exists it is never recreated. Deleting `Default.md` by hand is kept: the default is then the built-in one, just the name as a heading, as "Blank (no template)", which stays available at the bottom of the list. Saving Default on the Templates page writes the file again. [samples/templates/](../../samples/templates) has examples.

## Journal

The journal is off until it is turned on in **Settings**, naming its folder, or its folder is set in `/data/config.yaml` (read again at every use, no restart needed); a nested folder works too. Helium Notes creates `config.yaml` at startup when it is missing, with these lines commented out: remove the `#` from them to turn the journal on.

```yaml
journal:
  folder: Journal
```

Then Today (the calendar page showing today's day of the month, in the top or bottom bar) opens today's journal entry, `/data/notes/Journal/2026-11-27.md`, and Journal in the menu shows a calendar (`/calendar`: one month on a phone, two columns of months on a tablet and three on a desktop, in two rows when the window is tall enough, ending with the current month), the days with an entry highlighted; any day opens its entry. When there is none yet, it starts from the template `Journal.md`: the day as a level-2 heading (`## Friday 2026-11-27`), the `#journal` tag and a Notes section under it (`###`) (the tasks due are under Due in the menu). The entry is saved as soon as it opens, even if you write nothing; Discard (the bin beside Done) deletes it again. Each entry links to the previous and next entries that exist. A missing `Journal.md` means the built-in one, with the same content; Helium Notes writes `Journal.md` on the first start, like `Default.md`.

Entries come after the other notes in search results (sorted by relevance, the default) and in the suggestions after `[[`, so a journal does not crowd out the rest; they are still all found, and a search for an entry's date shows that entry first. Sorting by name or by date changed keeps them in their usual place.

While the journal is off, Today and Journal are hidden, and dated notes are ordinary notes.

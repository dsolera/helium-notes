# Markling

**Markling** is a personal, web-based note-taking app. Notes are plain Markdown files on the filesystem, so they are never locked into a proprietary format and stay usable with any editor, `grep` or `git`. It ships as a single container image.

Markling is built for one person. It should be simple to run, simple to understand and simple to change.

## Principles

1. **Files are the source of truth.** Every note and attachment is an ordinary file. Any index or cache is disposable and is rebuilt from the files.
2. **Mobile first.** Markling must work flawlessly on a phone, on both Android and iOS. Android (Chrome) is the main platform and is tested first; iOS (Safari) must work just as well. Desktop must be comfortable.
3. **Fixed features over extensibility.** No plugin system and no scripting language inside notes. New features are added to the source code.
4. **Small surface.** One container, one data volume, one port.

## Functional requirements

### Storage

1. Notes are stored as plain Markdown files (`.md`) in the `notes` folder of the data volume, organised in subfolders of any depth.
    * A note's name is its file name without `.md`; its path includes the folders. For example `notes/Work/Ideas.md` is the note "Ideas", with path `Work/Ideas`.
    * Markling never makes a folder or a note whose name differs only in case from one already there. A note or file saved or moved into `shared/…` goes into `Shared/` when it exists (the exact name first, else the first in sorted order). A new note, or a note renamed or moved, named as another note there in another case (`plan` beside `Plan`) is refused as taken, the message naming the note there; changing only the case of a note's own name is a rename. A path typed in another case finds the note. Folders or notes already there differing only in case (made by other tools) stay separate: each is found by its exact name, and neither can be renamed to the other's.
    * Files and folders whose names start with a dot (for example `.git`) are ignored.
    * So are those whose names match the `ignore` list in `config.yaml` (names, with `*` and `?` wildcards, at any depth): they are not listed, indexed, opened or created. Without the option, the list is `@eaDir` and `#recycle` (the thumbnail folders a Synology NAS adds to every folder it indexes, and its recycle bin); setting it replaces that list.
2. Attachments (images, documents, any file that is not a note) are stored as-is anywhere inside the `notes` folder, next to the notes. Notes link to them with standard Markdown links and relative paths, so the links also work in other editors, or by name: embedded (`![[photo.jpg]]`) or linked (`[[report.pdf]]`) (requirement 12).
3. Changes made to files outside Markling (for example with another editor) are detected and indexed.

### Viewing and editing

4. Notes open in **view mode**, showing rendered Markdown.
    * **Home** (`/`) is a note too, `Home.md` at the top of the `notes` folder, edited like any other note. It cannot be renamed, moved or deleted from Markling. A new instance starts with one listing the recently changed notes and the tags; when it is missing, Home offers to create it with that content.
    * A **table of contents** of the note's headings, for notes with at least three: a column of short dashes at the right edge, one per heading (shorter for lower levels), the first heading on screen highlighted (with none on screen, the one of the section being read). With a mouse it opens into the list of headings on hover (or a click, or the keyboard); on touch screens the dashes show while the page scrolls, and a tap opens the list in a sheet at the bottom. Choosing a heading scrolls to it. The note's `#` title is left out, and three levels at most are listed. View mode only.
    * Under the note, above its backlinks, **when it last changed**: its file's modification time, as short weekday, date and time with seconds (`Tue 2026-12-01 18:31:50`), so changes made outside Markling count too.
5. Editing is **explicit**: an Edit action switches the note to the editor.
    * The place in the note is kept both ways: the editor opens with the cursor at the line that was at the top of the screen, and Done shows the note from the line that was at the top of the editor (to the block holding it, so roughly).
6. While editing, changes are **saved automatically** after a short pause and when the app is hidden or closed. Saving never silently overwrites a newer version of the file; a conflict is reported instead.
    * A note changed elsewhere (on another device, or by another tool) while it is open is noticed without waiting for a save: when the app returns to the foreground, and from time to time while the note is open.
    * Markling says the note was changed and offers to show the latest version. When nothing here is unsaved, it also shows it **by itself once the page is idle**: untouched (no tap, click, key, wheel or scroll) for 30 seconds, or just back in the foreground, and no dialog open; a toast says so. Reading or editing meanwhile only puts it off, and the reader stays at the same place (in the editor, only the changed part is replaced, so the cursor stays where it was). While editing with unsaved changes, nothing is replaced by itself: the choice is the same as for a conflict (keep mine, or use the other version). A note deleted elsewhere is only reported.
7. Unsaved changes survive the browser or the app being closed or killed, and are offered for recovery on the next open.
    * A **new note** (one made by New note, or a note or journal entry that did not exist when editing began) can be discarded while editing: Discard, beside Done, deletes it and what was written in it, after a confirmation when something was written, and returns to the page before.
8. Markdown support covers CommonMark plus GitHub Flavored Markdown (tables, task lists, strikethrough, autolinks), and:
    * a new line inside a paragraph is shown as a line break, as typed (CommonMark would join the lines); a blank line still starts a new paragraph;
    * `==highlighted text==`, shown as highlighted (marked) text, in view mode and in the editor;
    * syntax colouring inside fenced code blocks that name their language (` ```ts `), in view mode and in the editor, with the same colours in both. While editing, a letter typed after an opening fence offers the language names that work, those whose own name starts so first, each with its other names, and closes a block left open (as for widgets, 27; a bare fence offers nothing);
    * lists separated by a blank line stay separate lists (CommonMark would join them into one, and number the second after the first);
    * a **Copy** button on every code block in view mode, always visible, that copies the block's text as written.
9. The editor is a well-known, actively maintained open-source editor component.
    * **Find and replace** in the note being edited, from the toolbar's Find button or Ctrl+F (⌘F). Its bar sits above the toolbar on a phone (so above the keyboard), and under the toolbar's buttons on a computer: the field with the count of matches (`2 of 7`), previous and next, the options Match case, Whole words, Regular expression and In selection, and a replace row (Replace, then All), hidden at first on a phone. Every match is tinted, the current one outlined, and typing goes to the first match from the cursor. Plain text is searched as typed; in a regular expression, `\n` is a line break and the replacement takes `$1` and `$&`. An invalid pattern finds nothing and says why. Replace all is one change, undone by one Undo, and a toast says how many were replaced. A selection over several lines turns In selection on; text selected on one line fills the field. Escape closes the bar, back in the note at the last match; then Escape is Done again.
    * **Column selection**, on a computer: Alt-drag (Option-drag on a Mac) selects a rectangle of text as it is on screen, one selection per row (the rows of a wrapped line too), the mouse a crosshair while Alt is held; Ctrl+Alt+↑ and ↓ add a cursor above or below. Typing, deleting, copying and pasting work on every line, and a column copied pastes line by line into another of the same height. Escape first goes back to one selection. Not on touch screens, which keep the native selection.
    * Rich text pasted from another app (a web page, Word, Google Docs) becomes Markdown: bold, italics, strikethrough, links, headings, lists, task lists, quotes, code and tables are kept; fonts, colours and sizes are dropped. Inside code, and with Ctrl+Shift+V (paste as plain text), the plain text is pasted.
10. External links with any protocol (`https://`, `mailto:`, etc.) are clickable.
11. Task list items (`- [ ]`, `* [ ]`, `1. [ ]`) can be checked and unchecked in view mode, without entering edit mode.
    * Besides open (`[ ]`) and done (`[x]`), a task can be in progress (`[/]`, partly done) or cancelled (`[-]`), the markers Obsidian uses. In progress counts as open everywhere (searches, the Todo widget, the Due counts, due-date colours); cancelled is closed but not done. Both are drawn differently (a half-filled box; a grey box with a dash, the text struck through) in notes, widgets and search results. They are set in the editor, where typing `[` after a list marker offers the four boxes; ticking one in progress makes it done, unticking a cancelled one opens it. `is:doing` and `is:cancelled` find them.
    * Checking a task with a due date on its line (requirement 21), in a note or a widget, adds `[done: …]` with the device's date at the end of that line, unless it has one already; unchecking a task removes its `[done: …]`. Only the task's own line counts, not the lines or sub-items under it. Typing `[x]` in the editor, or ticking in another app, adds nothing.

### Links

12. Notes link to each other with wikilinks: `[[Note Name]]` or `[[Note Name|Display Text]]`.
    * Notes in different folders may have the same name. `[[Ideas]]` links to the note named "Ideas" when only one exists. When several do, the link includes the folder: `[[Work/Ideas]]`.
    * Any other file is **embedded by name** with `![[seedlings.png]]`, resolved the same way: the only file with that name, or with its folder when several share it (`![[Projects/Attachments/seedlings.png]]`). When several match, the one in the note's folder wins, then the one in its `Attachments` folder, its name in any case (29). An image is shown; any other file becomes a link to it. `![[file|alt text]]` sets the alternative text (or the link's text), `![[image.png|300]]` (or `|300x200`) its size in pixels, as in Obsidian. A missing file is shown as such. Notes themselves cannot be embedded. Embeds count as links to the file everywhere links to files do: the notes using a file (30), `is:broken` (23), the missing files, and updating links when a file or a note is renamed or moved (15).
    * A file is **linked by name**, without being shown, with a wikilink: `[[report.pdf]]`, `[[seedlings.png|the photo]]`, as in Obsidian. A wikilink whose target has an extension reaches the file of that name, resolved as an embed, when one exists; the file wins over a note of the same name, unless the link ends in `.md`. Otherwise it is a link to a note, as above. While it reaches a file it counts as a link to it everywhere embeds do; when the file is gone it is again a wikilink to a note (`is:unresolved`, 23).
    * While editing, typing `[[` or `![[` (or the toolbar's wikilink button) suggests the notes and files, narrowing as more of the name is typed, inside brackets already closed too. Each is written as its shortest link (the folder only when another has the same name); `![[` suggests files only. Choosing one closes the link.
    * A link can point to a section: `[[Note#Heading]]` opens the note at that heading, `[[#Heading]]` scrolls to a heading of the same note. Every heading has an address (`/Note#heading`), its text in lowercase with `-` for spaces, numbered when several headings share it.
13. A link to a note that does not exist yet is shown as such, and opening it creates the note: in the folder given in the link, or at the top of the `notes` folder when the link has none.
    * A **New note** action creates a note with a name (the current date and time, `YYYY-MM-DD HH.MM`, at first, selected so typing replaces it), a folder and a template: blank (the name as its heading), or one of the Markdown files in `/data/templates/`. Their placeholders `{{title}}`, `{{date}}` (also `{{date+7}}`), `{{weekday}}` and `{{time}}` are filled when the note is created. A template named `Default.md`, if present, is the default: chosen at first in the New note dialog, and used for notes created by opening a link. "Blank" (the name as the heading) stays available.
    * Templates are managed in the app: a row of **Settings** opens a Templates page (`/settings/templates`), in the rows of the Settings page: Default and Journal under Built-in, each with what it is for, then the others under Yours, each with its first line ("None yet." when there are none), with a small **+ New template** button on the Yours heading. New template asks for a name and starts it empty or as a copy of another. A template opens in the note editor (`/settings/template?name=…`), with the same toolbar but no attachments or location, and no view mode; it is saved as it is typed, kept on the device until saved, and never saved over a change made elsewhere, as a note is. Typing `{{` offers the placeholders, which are marked in the text. One muted line above the editor says what the template is for and how to add a placeholder, with its actions as small buttons at the end: Rename… and Delete…, or Reset to built-in… for Default and Journal. Its name, tapped in the top bar, also renames or deletes it.
    * Default and Journal are always listed, also when their file is missing (their built-in text is then shown, and saving writes the file). They can be edited but not renamed or deleted, and no other template takes their names in any case; **Reset to built-in** puts back their built-in text (an edit, which Undo takes back). The server enforces this, not only the page. Template files can still be edited on disk.
14. Each note shows its **backlinks** (the notes that link to it, through wikilinks or relative Markdown links), each with the line that holds the link.
15. When a note is renamed or moved to another folder, all wikilinks pointing to it are updated in every other note. Relative links to attachments inside a moved note are updated too (and its `![[…]]` embeds and `[[file]]` links, when the new folder would make them reach another file), and so are links, embeds and `[[file]]` links to an attachment that is renamed or moved.
    * A note is renamed or moved by tapping its name in the top bar, in view mode. Attachments are renamed and moved in the attachment manager (30). When a note's folder changes, the dialog offers, ticked, to move the attachments only that note uses to the `attachments` folder of its new folder; the links to them follow.
    * A note is deleted from the same dialog, after a confirmation that names it and says how many notes link to it. The note's file is deleted, with the folders that leaves empty: links to it then show as missing. Its attachments stay, unless the confirmation's unticked option to delete those only it uses is ticked; a file another note uses is never deleted with it. Moving a note, or deleting an attachment (30), removes the folders it leaves empty too. A note changed elsewhere since it was opened is not deleted.

### Hashtags

16. Notes are tagged with hashtags written anywhere in the body, such as `#project` or `#myTag`. Text inside code blocks and inline code is not treated as tags. In view mode a tag is a link to the notes with that tag. While editing, typing `#` (or the toolbar's tag button) suggests the tags already used, most used first.
17. Each tag links to its search (`/search?q=%23tag`), which lists all notes with that tag, including tags nested under it. There is no separate tag page.
18. **Default tags** are written in the templates: a note gets the tags of the template it is created from. Tags for every new note go in `Default.md`.

### Attributes

19. Notes and list items carry attributes with the syntax `[name: value]`:
    * On a line of its own, or anywhere outside a list item, an attribute belongs to the note.
    * Inline in a list item, an attribute belongs to that item.
    * In view mode an attribute is shown as `name: value` and links to the notes with that value.
20. Attributes are indexed and can be used in search and queries.
21. The `due` attribute has a special meaning: it sets a **due date** (`[due: 2026-12-15]`, or `2026/12/15`) for a note or a list item, and drives the Todo widget.
    * While editing, the value of `[due: …]` gets suggestions: Today, Tomorrow, the next two working days by name, In a week, In a month (each with the date it stands for), and **Pick a date…**, which opens the device's own calendar. They show when `[due: ` is typed (a word typed narrows them), after the toolbar's due date, and when an existing due date is tapped. A choice replaces the date, written `YYYY-MM-DD`, keeping a time after it.
    * The same for `[repeat: …]`: Daily, Weekly, Monthly, Yearly, Weekdays, and **Custom…**, a dialog that builds any other rule: every N days, weeks, months or years, or on the days of the week chosen, showing what it will write, starting from the rule already written. When `[repeat: ` is typed and when an existing rule is tapped.
    * A task with a due date can repeat: `[repeat: monthly]` (also `daily`, `weekly`, `yearly`, `every N days|weeks|months|years`, `weekdays`, or days of the week such as `monday, thursday`). Ticking it in view mode or in a widget keeps it ticked, as a record, and adds an open copy under it due on the next date: counted from the due date, and after today when ticked late.
    * Outside the editor, a due date is coloured by how soon it is, on the device's date: overdue, due today, due tomorrow, and due within a week each have their own colour; later dates, and those of tasks done, are not coloured.
    * The `location` attribute holds a place, latitude then longitude in decimal degrees (`[location: 45.46421, 9.19003]`, five decimals), the form map apps accept when pasted. While editing on a phone, the toolbar's location button watches the device's position for a few seconds (until it is within 20 m, or for a minute at most, keeping the most accurate fix; meanwhile the fix so far can be taken from the toast) and writes the attribute where the cursor was when it was tapped, however the text changed meanwhile; tapping it again cancels. A toast says how accurate the position is, and why there is none (location not allowed, or not found). Browsers give the position only over HTTPS, so the button is not shown on the development server. In view mode a location opens a map instead of a search, in a new tab: Google Maps, or the address set by `maps` in `config.yaml`, where `{lat}` and `{lon}` stand for the place (the file's comments give OpenStreetMap and Apple Maps as examples).
    * Open tasks that are overdue or due today, on the device's date, are signalled: a dot on the menu button (in the overdue colour when any is overdue, else in the due-today colour), and a **Due** item at the top of the menu with both counts (shown only while there are such tasks), opening the search for them (`is:open due<=` the device's date). The dot is also drawn on the tab's icon (favicon), visible in pinned tabs. The number of these tasks also shows before the page title (`(3) Home`) and on the installed app's icon where the browser supports it (Badging API: Chrome and Edge on computers, Safari on iPhone; not Chrome on Android, nor Firefox anywhere). Only tasks count, not a note's own due date. The counts are asked again on every page, when the app comes back to the foreground, after a note changes, and at midnight.
    * **Notifications of tasks due** (Web Push, over HTTPS): once a day, at `notifications.time` in `config.yaml` (08:00 without it, in `TZ`; `off` stops it), each device that turned them on gets one notification while open tasks are overdue or due today, on the server's date: the counts as its title ("1 overdue, 3 due today"), the first three tasks and how many more, opening their search when tapped (in the app's window if one is open; on Android, an app installed from Firefox goes to the search but is not brought to the front, a limitation of Firefox). A new one replaces the last. A server down at that time sends it when it starts, later the same day, and never twice a day.
    * They are turned on for each device in the **Notifications** section of the Account page (39), which says when the daily one is sent and, where a device cannot get them, why (plain HTTP; an iPhone or iPad not added to the Home Screen; a browser without Web Push; blocked in the browser). Its **Send now** sends today's notification at once to every device that has them on, even with nothing due, to try it; it does not count as the day's one. The Devices list marks the devices that get them.
    * A device's subscription is kept with its login session, so it ends with it (logout, ending the device, expiry, `markling reset-password`), and is left out of the ZIP download. One the browser's push service no longer knows is removed at the next send. Only the server's push messages leave it: encrypted for the device (RFC 8291), through the push service of the device's browser maker.

### Search

22. Full-text search covers note contents, note names, hashtags, attributes and attachment names. The search box always shows a magnifier inside it, on the left.
23. A single query syntax is used both in the search box and in widgets, for example: `"exact phrase" #tag status:waiting due<2026-12-31 is:task`.
    * `is:broken` finds the notes with a link or image whose target is gone (a missing file, or a relative link to a missing note); `is:unresolved` the notes with a wikilink to a note that does not exist yet. Each result shows the line of the first such link.
    * `#garden,work` finds the notes with any of these tags (or a tag under one); `is:tagged` the notes with at least one tag.
    * `near:45.4642,9.19` finds the notes and tasks with a `location` (21) within a kilometre of that place; a distance can follow (`near:45.4642,9.19,500m`, `,2km`). `near:here` (`near:here,2km`) searches around the device's own position, which the app finds before searching (over HTTPS only), in the search box and in widgets alike. A task matches by its own location, or else its note's, as for other attributes.
    * `folder:path` finds the notes, files and tasks in that folder or a folder under it (`folder:"My stuff"` with spaces, `folder:/` the top of the notes folder only). Each level of the folder shown under a note links to its search.
24. Search uses a well-known, actively maintained open-source engine that runs inside the container (SQLite FTS5).

### Journal

25. A **Today** action opens the journal note for the current day in the editor, ready to write, creating it from a configurable template if it does not exist.
    * The journal is **off unless its folder is set** (`journal.folder` in `config.yaml`). While it is off, Today and the journal page are not shown, and notes named by a date are ordinary notes.
    * The template is `Journal.md` among the templates (a magic name, like `Default.md`), created on the first start; without it, a built-in one with the same content. Its dates (`{{date}}`, `{{weekday}}`) are the entry's day. It is used for a journal entry however it is opened: Today, a link, or its address.
    * Unlike other new notes, created only once something is written, a new entry is saved with its template as soon as it opens, however it is opened, even when nothing is typed in it. Discard, while editing, deletes it again.
26. Journal notes are ordinary notes, stored one per day in the journal folder of the notes (for example `notes/Journal/2026-11-24.md`), set by `journal.folder` in `config.yaml`.
    * Not every day has an entry. An entry links to the previous and the next entries that exist, skipping the days without one.
    * **Journal** in the menu opens a calendar of the month (`/calendar`, a page of its own), the days with an entry highlighted and today marked, with the previous and next months. Any day opens its entry (a day without one starts it, as Today does). With the journal off, the page only says how to turn it on.

### Widgets

27. Notes can embed predefined widgets that are rendered in view mode:
    * **Query**: the notes, tasks or files matching any search query, for example all notes tagged `#pinned`. It is written as a fenced code block in the `query` language, so it stays readable in other editors. Settings on its opening line set a title, the number of rows, which group to show, how notes are sorted (best match, name, or most recently changed), whether a row opens its note at the top (the default) or at the line the search found, and whether a note's row says when it last changed (by default only when sorted by that). Tasks can be ticked from the widget; a ticked or unticked task stays a few seconds as it now is, even when it no longer matches, so it can be unticked again, before the widget shows its results again. The note holding the widget is not listed among its notes (its tasks are); when it is the only match, the widget says "Only this note matches" instead of "Nothing matches".
    * **Todo**: a query widget for `is:open`. Open tasks across all notes, sorted by due date, overdue items highlighted.
    * **Tags**: all tags, sorted by number of notes (or by name), nested tags under their parent. Written as a fenced code block in the `tags` language; it may name zero or more tags to include (only those and the ones nested under them) and to exclude (`-#tag`: that tag and the ones nested under it). Its title links to the search for the notes with those tags.
    * Widgets look like the rest of the note, not like boxes: no frame, their rows in line with the text. A widget's title is shown only when its settings give one, as a heading one level below the heading the widget sits under.
    * A note's widgets are drawn with it, from their last results on this device, then fetched again and redrawn only if the results changed, so the page neither waits nor jumps. A widget never shown on the device before shows faint bars where its rows will be. The last results are kept with the note (34) and wiped with the session; when the server cannot be reached they stay, saying when they are from, and tasks cannot be ticked.
    * **Writing a widget without remembering its settings.** Each kind's settings are described once (name, values, default, a few words on what it does), and the parser, the Help dialog, the editor's suggestions and the Widget dialog all read that one description.
        * While editing, typing a letter after an opening ` ``` ` (`q`, `ta`) offers `query` and `tags`; a bare ` ``` ` offers nothing, so plain code blocks are not in the way. On the opening line of a `query` or `tags` block, the settings not yet written are offered with what they do, then their values after `name=`, and the other values when one is tapped; the list ends with **Configure…**, also offered by Ctrl+Space anywhere on that line. A setting the widget would refuse is marked on that line. Other code blocks get none of this, nor does a widget's body.
        * **Configure…** opens the **Widget dialog**: the kind, a ready-made start for a new widget (Todo, Pinned, Recently changed, This week), the search (or the tags to include and leave out) and each setting as a control (a choice of values with Default, a number, a title), the block it will write (folded), and a **live preview**: the widget itself as the note will show it, drawn by the same code a few moments after each change, read only (tasks cannot be ticked, links do not open), without the note being edited among its notes. On a phone the preview is under the settings; on a wide screen beside them. Offline it says the preview needs the server. Insert (or Update) writes only that block, as one change to undo: its opening line in the usual order, leaving out what the widget does anyway.
        * In view mode, a widget showing an error has a **Fix…** link opening the editor at its block, with the dialog.
28. Widgets are fixed, built-in features configured with a few parameters. They are not scripts.

### Attachments

29. Files can be attached by pasting or dropping them into the editor, or by picking them (including from the phone camera). A link is inserted into the note.
    * An attached file is saved in an `Attachments` subfolder next to the note: a file attached to `notes/Projects/Plan.md` goes to `notes/Projects/Attachments/`, and the inserted link is relative (`Attachments/photo.jpg`). A folder already there with that name in another case (`attachments`, the name used before) is used instead, never a second one beside it. If a file with that name already exists, a number is added to the new one. One folder per note folder, shared by its notes: not one global folder, and not one per note.
    * Images are inserted as images (`![photo](Attachments/photo.jpg)`) on a line of their own, other files as links. A file without a name of its own (a pasted image, or one called `image.jpg`, `file`…) gets a short one with the date and time (`img-20261127-1430.png`, `file-20261127-1430.pdf`); files with a real name keep it, camera names included. Markdown files are not attached: they would become notes.
30. An attachment manager lists all attachments (every file in the notes folder that is not a note, wherever it is), shows which notes use each one, finds unused attachments, and renames, moves or deletes them. It also lists the missing files: those notes link to or show that are not there, each with the notes linking to it, opening at the line of the link. It is reached from the menu, and from the files in search results and widgets. While files are missing, the menu's Attachments item shows how many and opens on them; unused files are not flagged, as they may be kept on purpose.

### Mobile, PWA and offline

31. Markling is an installable Progressive Web App.
32. The mobile layout is designed first: bottom navigation, touch targets of at least 44px, no interactions that depend on hover, correct handling of the on-screen keyboard and screen safe areas.
33. While editing on a phone, a formatting toolbar sits above the on-screen keyboard: task, wikilink, tag, due date, attachment, location, heading and undo fill the screen, undo at its right edge; then redo, find, bulleted list, numbered list, indent, outdent, bold, italic, highlight, web link, quote, inline code and code block. New bulleted items and tasks are written with `*` (`* [ ] task`); items already written keep their marker.
    * Undo is dimmed, and does nothing, until the note has an edit to undo; Redo, until there is an undone edit to redo. On a computer too.
    * It is one row that scrolls sideways when the buttons do not fit, the edge with hidden buttons faded; when they all fit (a tablet, landscape), they are centred.
    * On a computer, the toolbar is a second row of the top bar while editing, with every button at once, strikethrough too, in groups (undo, redo and find; text; blocks, inline code beside code block; links and attributes), wrapping onto another row in a narrow window rather than scrolling. Each tooltip gives the button's keyboard shortcut.
34. **Minimal offline support**: when the server cannot be reached, a quick note can still be written. It is kept on the device and sent to the server automatically once the connection is back. The notes opened most recently can be read, but editing existing notes offline is not supported.
    * A quick note is written on the "Cannot connect" screen, or in its place when New note cannot reach the server. Each one becomes a new note at the top of the notes folder, named by when it was written, as New note names one ("2026-12-01 14.05", with a number added when the name is taken), and the app says so with a link to it.
    * Each note opened or saved online is kept on the device (the 50 opened last, 5 MB of text at most). Offline, opening one of them shows the kept copy, read only, saying when it was kept; the "Cannot connect" screen lists them. Online too, a kept note opens at once from its copy, with its widgets' last results, while the server is asked: it stays if the server has the same version, and is drawn again, where the reader is, if not; Edit and ticking wait for the server's answer. A note not kept shows "Loading…" only when the answer takes a moment. Links to other kept notes work; widgets show their last results on the device, saying when they are from ("Not available offline" for one never shown); attachments, backlinks and search need the server.
35. On Android, Markling can receive text, links and files shared from other apps (Web Share Target).
    * Whatever is shared becomes a new note at the top of the notes folder, named by the date and time as New note names one, with the files attached next to it, and opens for editing. A web page becomes a link with its title.
    * Offline, shared text and links become a quick note (requirement 34); files need a connection and are not kept.

### Authentication

36. Markling has a single user, protected by a password.
37. Login creates a secure session cookie. Failed login attempts are rate-limited.
    * Only a hash of the password is stored (argon2id), in the data volume, never in environment variables or configuration files.
    * On first run no password is set. Markling prints a one-time **setup code** to its log, and the password is chosen in the app by entering that code, so reaching the server first is not enough to claim it.
    * A forgotten password is reset with `markling reset-password` run inside the container. It ends every session and a new setup code is printed.
    * Notes, journal entries, attachments, the index, configuration and anything else from the data folder are only ever sent to a client with a valid session. Without one, the server serves nothing but the login and setup screens, the app shell, the bundled fonts, the app icon and a health check. No file from the data folder is served directly; content goes through the API, behind the session check. The one exception is the custom app icon (`icon.svg`, `icon.png`), which browsers fetch before logging in.
    * A session ends after 30 days without use. A session in use has no time limit: it lasts until logout or until it is ended from the Account page.
    * Rate limiting counts per client address. Behind a reverse proxy, the client address is taken from `X-Forwarded-For` only when the request comes from a proxy listed in `MARKLING_TRUSTED_PROXIES`.
38. The user can be logged in on several devices and browsers at the same time (for example a phone, a laptop and the installed PWA). Each login creates its own session; logging in or out on one device never ends the sessions on the others. Sessions are stored in the data volume, so they survive a container restart or update.
39. **Remote session wiping**: the **Account** page (Account in the menu, next to Log out) lists every active session (device and browser, when it logged in, when it was last used and from which address, and which one is the current device). From it the user can end any other single session, or all sessions except the current one (the current device has no button there: Log out, in the menu, ends it), for example after losing a phone.
    * The page is built of the same rows as the Settings page: groups Devices (each device a row, End at its right, Log out others on the group's heading), Notifications (this device's switch, or why it cannot have them; Send now), Login (Password, Change…) and Storage (a row per part with its size, then Download and Import).
    * An ended session stops working at once: its next request is refused and the device returns to the login page.
    * At that moment the device also wipes everything Markling keeps on it: cached pages and notes, unsaved edits kept for recovery (requirement 7), and quick notes written offline that were not sent yet (requirement 34).
    * A device that is offline is wiped the next time it reaches the server.
    * Changing the password, on the same page (in a dialog), ends every session except the current one.
    * At the bottom, the same page shows the space used in the data folder on the server: the notes (with how many), the attachments (with how many), everything else (the index, templates, configuration, sessions, and files Markling skips) and the total. It is measured after the page opens, so a large folder does not hold the page up.
    * Below it, the whole data folder can be downloaded as a ZIP file, to keep a copy or move Markling elsewhere; unzipped into an empty data folder, it restores the installation. Its name has the date and time it was made (`markling-2026-12-03-0915.zip`). The search index is left out (Markling rebuilds it), and so are the login sessions: a restored copy keeps the password, but every device logs in again. The archive is streamed as it is written, never held in memory or on disk, so it works on a small host and for a folder of hundreds of megabytes; photos, videos and other files that are compressed already are stored as they are, the rest is compressed.
    * Last, **notes are imported from a ZIP file**: its content is taken as notes (`.md`) and attachments and merged into the notes folder (`Work/Ideas.md` in it becomes the note `Work/Ideas`). A ZIP file holding a single folder (what zipping a folder makes) is taken from inside that folder. A **Markling download** (a `notes` folder with `config.yaml` or `.auth` beside it, at the top or in that single folder) is taken apart instead: its `notes` go into the notes folder and its `templates` into the templates folder (`.md` files directly in it, as templates are, named as the templates there in another case: `default.md` is Default), and the rest (settings, password, icons) is left out without a word; the dialogs say so. Folders and names already there in another case are used, as for every write (1). A file already there with the same content is left as it is; for those there with other content, Markling asks, for each, whether to keep the one there (the default) or use the imported one (a template is named `Template Meeting`), with Keep all and Use all; Cancel changes nothing. Each file keeps its modification time from the ZIP file (in UTC when the ZIP file records it, as macOS, `zip` and 7-Zip do, else its local time read in the server's `TZ`), and so does each folder the import creates, when the ZIP file has an entry for it. Imported files and folders belong to the user Markling runs as (`PUID`/`PGID`, or `--user`), like every note it saves, with the usual permissions; the owners and permissions recorded in the ZIP file (those of the machine that made it) are not used. A replaced file keeps the group and permissions of the one it replaces, and its owner when the server may set it. Left out without a word: dot files and folders (`.obsidian`, `.DS_Store`) and the `__MACOSX` folder; left out and listed with the reason once done: symbolic links, paths leaving the ZIP file's folder, names Markling does not accept or that `ignore` skips (1), encrypted files, compression other than stored and deflated, and a second file named as another in another case. Up to 256 MB for now; refused when the server lacks the space. The upload waits in `.import/` in the data folder until imported or cancelled (deleted after a day otherwise), and is left out of the download.

### Help

40. **Help**, at the bottom of the menu, opens a dialog over the current page, which stays as it was. It shows short references for writing (links, tags, attributes, tasks), the search syntax, widgets, template placeholders and keyboard shortcuts. The README stays the full reference.
    * Every dialog closes when the area around it is tapped, as with Escape.
41. **Keyboard shortcuts**, for hardware keyboards, listed in the Help dialog. Away from the editor, single keys that work only while not typing in a field: `/` search, `?` help, `n` new note, `e` edit, `t` today, and `g h`, `g j`, `g s` to go to Home, the journal and search; Ctrl+K (⌘K) also opens search. While editing: Ctrl+Enter or Escape for Done, Ctrl+S to save now, Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+Shift+X for bold, italic, inline code and strikethrough, Ctrl+K for a link, Ctrl+F for Find, Enter and Shift+Enter (or F3 and Ctrl+G) for the next and previous match, Ctrl+Alt+Enter to replace all. None replaces a shortcut of the browser or the system, except Ctrl+F and Ctrl+G while editing: the browser's own find misses the lines of a long note that the editor has not drawn.

### Agent access

*Agreed, not built yet: the design and its phases are in [docs/decisions.md](docs/decisions.md), "Agent access through MCP".*

42. An AI agent can work with the notes through an **MCP server built into Markling** (`/api/mcp`, MCP's Streamable HTTP transport), never by reading or writing the notes folder directly. Through it the agent searches (the full query syntax of requirement 23), reads and lists notes and tags, creates notes, edits them (replacing a note needs the version it read, so an edit never overwrites a newer one, as in requirement 6), appends to today's journal entry and renames or moves notes (with their links updated, as in requirement 15). It cannot delete notes or change attachments.
    * **Off unless turned on** in `config.yaml` (`mcp.enabled: true`), read again at every use like the other options. While it is off, `/api/mcp` and everything that serves it answers as if it did not exist, and no token works.
    * **Tokens**: the agent sends `Authorization: Bearer …`. A token is either made by hand on the Account page (a name, read or read-write, an optional expiry; shown once) or issued through OAuth, for clients that only support that (a later phase). Both kinds are kept in the same place, only as hashes, are listed on the Account page with when and from where they were last used, and can be revoked at once. Read only is the default.
    * A token works only where it was made for: `/api/mcp`, the REST API (requirement 43), or both. A login session's cookie works on neither, and a token gives no access to the app's own API.
    * `markling reset-password` revokes every token. Changing the password, or logging out other devices, does not.

### REST API

*Agreed, not built yet: the design is in [docs/decisions.md](docs/decisions.md), "REST API". It comes after agent access (42), on what that builds.*

43. A public, documented, versioned **REST API** at `/api/v1`, for scripts, phone shortcuts and anything that cannot speak MCP: create, read, update, rename or move, and delete notes and attachments; search (the full query syntax of requirement 23), tags, backlinks; quick capture into a new note, appending to a note and to today's journal entry.
    * **Off unless turned on** in `config.yaml` (`rest.enabled: true`), separately from MCP, read again at every use. While it is off, every `/api/v1` path answers as if it did not exist.
    * The same tokens as agent access (42), made for the REST API; a read token can only read. A login session's cookie does not work on it.
    * Changes never silently overwrite a newer version (requirement 6): changing, moving or deleting a note needs the version it was read at (`If-Match`), and creating one never replaces a note that exists. Renaming or moving a note or a file updates the links to it (requirement 15). Home cannot be renamed, moved or deleted (requirement 4).
    * Documented in `docs/api.md`, with examples. `v1` only grows; anything that would break a client waits for `v2`.

## Technical requirements

### Packaging and deployment

1. Markling ships as a **single container image** that anyone can run, either with Docker Compose or with plain `docker run`. Both setups are supported and documented at all times.
2. The image is built for **AMD64** by default, or for **ARM64** on request. Either builds on either kind of host without emulation (the build cross-compiles, and the runtime stage runs no commands).
3. The container has one data volume (`/data`) and one HTTP port. HTTPS is provided by a reverse proxy in front of it.
    * **All** application data lives in that volume: notes, journal, attachments, the index, configuration, and any state the app creates at runtime (for example login sessions or secrets). Nothing that must survive a restart is written anywhere else in the container, so the volume alone is enough to back up, move or restore an installation.
4. Configuration comes from environment variables and an optional `/data/config.yaml` (journal folder, ignored names, the map locations open in, etc.). When the file is missing at startup, it is created with every option commented out and explained, so it changes nothing but shows what can be set.
    * The options of `config.yaml` (not the environment variables) can also be changed on a **Settings** page, in the menu. The file stays where they are kept: the page reads it and saves to it, changing only the options changed and keeping everything else in it as written (comments, order, options it does not know). An option back to its default is taken out of the file, back to its commented-out example. A save is refused if the file changed since the page read it, and the page then shows the file as it is; a file that is not valid YAML is never written, only reported.
    * The page is a list of rows in groups, Tasks first (the daily notification), then Notes (Templates, Journal), Locations (maps) and Files (skipped names). Each row has its label, one short muted line saying what it does (replaced by the reason when a value is refused) and its control at the right: a switch, a choice or `›`. What an option needs besides (the journal's folder, the notification's time, a custom map address, the skipped names in a box that opens on a tap) shows under its row only when it applies, with any longer explanation there.
    * Each change is saved at once, with no Save button: switches and choices when changed, text when Enter is pressed or the field is left (or the page). "Saved" shows briefly by the label. A change to another option made in the file meanwhile does not stop it; a change to the same one does, and the page shows the file as it is. The skipped names offer Reset while they differ from the default, and an option whose saved value is not valid offers it too.
5. The container runs as a non-root user, with configurable user and group IDs so that files on the host belong to the right user.
6. The image is built with a multi-stage Dockerfile and kept small.
7. Several people each run their own container, and can share some notes: one host folder mounted into each container as a folder of its notes (`/data/notes/Shared`). Markling treats it as any other folder; moving notes and attachments into and out of it works although it is another mount, and keeps their modification time. This is the setup for now; multiple users in one instance, or instances that talk to each other, may come later. See README.md and docs/decisions.md, "Shared notes between instances".

### Data folder

```
/data
  notes/          Markdown notes and attachments, in subfolders of any depth
    Home.md       the home page (`/`), created on the first start
    Journal/      daily notes (folder name configurable)
    …/Attachments/  files attached from the editor, next to the note they belong to
  templates/      note templates (Markdown, edited in the app or on disk); Default.md and Journal.md created on the first start
  config.yaml     configuration, created at startup if missing (every option commented out)
  icon.svg        optional custom app icon (browser tabs)
  icon.png        optional custom app icon (PNG: home screens, older browsers), square, 512px or more
  .auth/          password hash, login sessions with their notification subscriptions, the push keys (not rebuildable: deleting it logs out every device)
  .index.db       search index, can be deleted and rebuilt at any time
```

### Stack

7. Server: TypeScript on Bun, with the Hono web framework.
8. Index and search: SQLite with FTS5.
9. Editor: CodeMirror 6, loaded only when entering edit mode.
10. Markdown rendering: an actively maintained CommonMark/GFM renderer (markdown-it or remark).
11. Font: one monospace font, Monaspace Argon, for the whole interface, so a note looks the same in the editor and in view mode, with its texture healing and coding ligatures on in both. It is bundled and served by Markling, never loaded from a CDN. See [docs/decisions.md](docs/decisions.md).

### Development

12. No development tools are installed on the developer's Windows machine. Development happens on a Linux host on the local network (a Raspberry Pi 4, reached over SSH; a Linux virtual machine also works), with only Docker, git, tmux and SSH installed, and builds and tests run in containers.
13. Daily development is tested over plain HTTP on the local network, including from a phone.
14. Features that need HTTPS (PWA install, service worker, offline support) are tested on a staging container on the NAS, with its own test data.
15. The development environment is never exposed to the internet.
16. Notes and other user data are never committed to the repository.

## Out of scope

* Multiple users in one instance, for now (several people run one each, with a shared folder: Packaging and deployment, 7; other setups may come later, decisions.md, Shared notes between instances)
* Custom CSS or themes (beyond the built-in light and dark themes)
* Plugins or scripting inside notes
* Full offline editing and sync of existing notes (reading every note offline, not only the recent ones, may come later: decisions.md, Reading recent notes offline)
* Suggestions of the search syntax while typing a search (in the search box and the Widget dialog), for now
* Presets of the user's own in the Widget dialog, for now (only the built-in ones)
* Real-time collaboration

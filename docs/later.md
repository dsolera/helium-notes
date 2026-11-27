# Later

Ideas agreed on but deliberately not built yet, with enough context to pick them up.

## Save unsaved edits in the background (2026-11-26)

**Today.** When a note cannot be saved (offline), Done opens a dialog: keep editing, or leave with the changes kept on the device as a draft. The draft is only saved once the note is opened again and "Restore them" is chosen (decisions.md, Editing and saving).

**Idea.** Done always leaves the editor, and saving carries on in the background:

* View mode shows the user's version, not the server's, with a "Not saved yet" mark in the top bar.
* Markling keeps retrying while the app is open, also after moving to other notes, and at start-up and when the connection returns it saves the drafts of every note, without opening them.
* A note changed elsewhere meanwhile is never overwritten: the draft stays on the device and the conflict choice is offered the next time the note is opened.

**Why later.** It needs a small sync queue over all drafts rather than one saver per open editor, and overlaps with the offline and PWA work (Requirements: Mobile, PWA and offline): the service worker, background sync and quick notes written offline (requirement 34) should share it. "Full offline editing and sync of existing notes" stays out of scope; this only finishes saving edits already made.

## Test the phone toolbar in the installed PWA (2026-11-26)

**When.** As soon as Markling can be installed (Requirements: 31), on the NAS staging container, since installing needs HTTPS.

**Test.** On the Android phone, in the installed app: open a note for editing, open the keyboard, then collapse it. The formatting toolbar must stay 53px tall and sit directly on the navigation bar, with nothing below it and nothing covered by the bar. Repeat with the keyboard open: the toolbar sits directly on the keyboard.

Check the bottom bar too (decisions.md, "Bottom bar on phones"): like the toolbar, it ignores the bottom inset, so it must sit directly on the navigation bar, with nothing below it and nothing covered.

**Why.** In Chrome the toolbar was too tall after the keyboard closed, because Chrome reported the navigation bar's height as `env(safe-area-inset-bottom)` although the page already ended above that bar. Editing now ignores the bottom inset entirely (decisions.md, "No bottom safe-area inset while editing"). Confirmed in a Chrome tab, not yet in the installed app, where there is no address bar. If the installed app draws the page behind the navigation bar (Android 15+ draws apps edge to edge), the bar would cover the bottom of the toolbar, and the column would need to stop above it.

## Notice when an open note changed elsewhere (2026-11-26)

**Today.** A note open on one device is not refreshed when it is changed on another device or by another tool. The change is noticed only when acting on the note: a save reports a conflict (Requirements: 6), and ticking a task shows the latest version instead. Coming back to the app checks only that the session is still valid. The home page's list of notes is not refreshed either.

**Agreed.** Notice the change sooner, but reload only when the user says so (Requirements: 6).

* **When to check:** when the app returns to the foreground (`visibilitychange`), and about once a minute while a note is open and the app is visible. The check asks for the note's version only (its content hash), so it is cheap; a lighter `GET /api/note/version?path=…`, or `HEAD` with an ETag, avoids sending the content.
* **View mode:** a banner, "This note was changed elsewhere", with **Show the latest**. The rendered note stays as it is until then. A note deleted elsewhere says so, with no reload button.
* **Editing, nothing unsaved:** the same banner; Show the latest loads it into the editor.
* **Editing, unsaved changes:** the conflict banner at once, with Keep my version and Use the other version, instead of waiting for the next save to find the conflict. Saving pauses meanwhile, as it does for a conflict today.
* **Home page:** the same check for the list of notes when the app returns to the foreground, with a "Notes changed, refresh" banner rather than a silent update.
* **Offline:** no check, and no banner; checks resume when back online.

**Why later.** Not needed for single-device use, and the offline/PWA work will add a service worker and background sync that should share the same checks.

## Embed files by name, and paths from the top of the notes folder (2026-11-26)

**Today.** Any image or file in the notes folder can be shown or linked from any note, but only with a path relative to that note: from `journal/2026-11-25`, `![Seedlings](../projects/attachments/seedlings.png)`. A path starting with `/` is not recognised (a broken image), Obsidian's `![[seedlings.png]]` is not supported, and spaces need `<…>` or `%20`.

**Idea.**

* **`![[file name]]` embeds**, resolved by name like `[[Note]]` links (Requirements: Links): the only file with that name, or `![[projects/attachments/seedlings.png]]` when several share it; the same preference for the embedding note's folder. Images are shown; other files become a link. `![[file|alt text]]` sets the alternative text. In the editor they get the same colours as wikilinks.
* **Paths from the top of the notes folder**: `![](/projects/attachments/seedlings.png)` and `[seed list](/projects/attachments/seed-list.txt)`, resolved against `notes/` instead of the note's folder, and never outside it.
* Both go through `/api/file` as today, behind the session.

**Why later.** Relative paths already work, and are what attachments will insert (Requirements: 29). These forms fit with the attachment work and with updating links when files move (Requirements: 15), which must then update `![[…]]` embeds and `/…` paths too.


## Delete a note's attachments with it (2026-11-27)

**Today.** Deleting a note deletes only its `.md` file (decisions.md, "Deleting notes"). The images and files it links to stay where they are, even when no other note uses them, and the attachment manager (Requirements: 30) will later list them as unused.

**Idea.** When the note being deleted links to attachments, the confirmation modal **may** also offer to delete them, never by default:

* Only the attachments no other note uses. The index knows which notes link to each file, as the attachment manager will. Files still used elsewhere are not offered. The modal may say how many of those there are.
* An unticked checkbox, "Also delete 3 attachments only this note uses", which lists them (name, and folder if not `attachments/` next to the note) and can be expanded. Nothing extra is deleted unless it is ticked.
* The server checks again when deleting, in the same queue, so a note that started using the file meanwhile keeps it. It then deletes the note and those files together, and removes the folders left empty (`removeEmptyFolders`, as for notes): an `attachments/` folder emptied this way goes too.

**Why later.** It needs the index of which notes use which attachment, which comes with the attachment manager (Requirements: 30), and it should follow whatever is decided in "Revisit where attachments are kept" below.

## Revisit where attachments are kept (2026-11-26)

**Today.** A file attached to a note goes into an `attachments/` folder next to the note (decisions.md, "Notes folder layout"). When a note is moved to another folder, its attachments stay where they are, and its links are rewritten to point back to them (decisions.md, "Renaming and moving notes"). So after a few moves, a note's images can live far from it, and `attachments/` folders can hold files of notes that are elsewhere.

**To decide again**, together with the attachment manager (Requirements: 30) and renaming attachments (the rest of Requirements: 15):

* Move a note's attachments with it when no other note uses them (the index knows which notes use each file), and keep shared ones where they are.
* Or change the default location: one folder per note (`attachments/<note name>/`), a single top-level folder, or Obsidian's choices (same folder as the note, or a fixed folder).
* What a moved file does to links in other notes that use it: rewritten, as for notes.

## Notifications for tasks due today (2026-11-26)

**Today.** Due tasks only show up when you look: in the search page (`is:open due<=today`) or, once built, in a Todo widget. Nothing reminds you.

**Idea.** Two levels, the first one useful on its own:

* **Inside the app:** a badge on the Search (or Today) navigation item with the number of open tasks due today or overdue. Tapping it opens `is:open due<=today`. It's refreshed when the app opens or comes back to the foreground. It needs no new permission and works over plain HTTP in development.
* **Phone notifications (Web Push):**
  * Once a day, at a time set in Settings (for example 08:00 in `TZ`), one notification: "3 tasks due today, 1 overdue", which opens that search.
  * A task with a time (`[due: 2026-12-10 15:00]`) also gets its own notification at that time, or a set number of minutes before it.
  * Then also: the app icon badge (Badging API) on the installed PWA.
* **How:**
  * The server already knows the tasks (the `tasks` table, indexed by `checked, due`). A timer in the server process checks it at the set time and each minute for timed tasks, and sends Web Push messages.
  * The VAPID keys and the browser subscriptions are kept under `/data`, like sessions.
  * Subscribing and unsubscribing needs a new `/api` route behind the session. That route table change is deliberate, and server.test.ts must be updated with it.
  * A task is notified once: what was sent is remembered by note path, line and due value, so a restart or a re-scan doesn't send it again.
  * Times follow `TZ` (README).

**Why later.** Web Push needs HTTPS, a service worker and the installed PWA (Requirements: 31), so it belongs with the offline and PWA work, tested on the NAS staging container. The in-app badge could come earlier, right after the query widget. Requirements should get a new item when this is agreed in detail.

## Recurring due dates (2026-11-27)

**Today.** A task has one due date (`[due: 2026-12-10]`). A task that repeats, like paying rent or watering the plants, has to be written again by hand each time.

**Idea.** A `repeat` attribute beside `due`:

```markdown
- [ ] Pay the rent [due: 2026-12-01] [repeat: monthly]
- [ ] Water the plants [due: 2026-11-28] [repeat: every 3 days]
- [ ] Team report [due: 2026-11-27 16:00] [repeat: weekdays]
```

* **Values:**
  * `daily`, `weekly`, `monthly`, `yearly`;
  * `every N days|weeks|months|years`;
  * `weekdays`;
  * a day of the week (`monday`), or several (`monday, thursday`).
  * English only, matching `today` / `tomorrow` in searches. A value Markling doesn't understand is a plain attribute, shown as is.
* **When ticked** in Markling (view mode, a widget, the editor's task action), the task gets a next occurrence. Two ways, to choose when this is built:
  * **A new line:** the done task stays ticked as a record, and a copy with the next due date goes under it. The history stays in the note.
  * **In place:** the same line moves to the next date and stays open, and a `[done: 2026-11-27]` may be added to keep the last date. The note stays short.
* **Next date:** from the due date, not from the day it was ticked: monthly on the 31st falls on the last day of shorter months. Overdue repeats skip to the first date after today, so ticking a task three weeks late doesn't create three tasks. Any time (`16:00`) is kept. Possibly later: a "from completion" variant (`[repeat: every 2 weeks after done]`).
* **Search:**
  * `has:repeat` and `repeat:weekly` already work as attributes.
  * The task list could mark repeating tasks with a small sign.
  * The Todo widget and the due-today notifications (above) only see the next occurrence, the one written in the note.
* **Ticked elsewhere** (another editor, or the file changed on disk): the index notices a ticked repeating task with no next occurrence. Markling never rewrites files on its own while scanning, so it shows "Create the next one" on that task in the Tasks list and the widget, rather than writing silently.

**Why later.** It builds on ticking from the query widget, which comes first, and on the shared date code (values.ts). Choosing between the two "when ticked" styles needs a decision. Requirements 21 should mention `repeat` when it is built.

## More for widgets (2026-11-27)

Ideas after the query and Tags widgets, agreed for later.

* **"This note" in queries:** for example `links:this` (notes linking here) or `in:this` (this note's own tasks). That makes widgets useful in templates, such as the daily journal note (Requirements: 25) listing the tasks due that day. Needs a design: how `this` is resolved, and what it means on the search page, where there is no note.
* **Refresh when the app comes back:** widgets refresh only when their note is shown. With the app left open on a dashboard, they should refresh when it returns to the foreground (`visibilitychange`). Same trigger as "Notice when an open note changed elsewhere" above.
* **Insert a widget from the editor:** a button in the phone toolbar (Requirements: 33) that adds a ```` ```query ```` block with the cursor inside, since backticks are awkward to type on a phone.
* **Group tasks by note** in a query widget (`group=note`): the note's name as a heading, its tasks under it, for long Todo lists.


## Home is a note: `Home.md` (2026-11-27)

**Today.** Home (`/`) is a fixed page listing every note, top-level ones first, then one group per folder (views.ts). It cannot be changed, and with many notes it becomes a long list.

**Agreed.** Home is an ordinary note, `Home.md` at the top of the notes folder, shown at `/` in view mode like any other note: Edit, widgets and ticking tasks all work there.

* **A magic name**, like `Default.md` among the templates (decisions.md, "New notes and templates"). It is not configurable for now. It could become a setting in `config.yaml` later, next to the journal folder (Requirements: 26).
* **Its first content** starts with a query widget for the last 20 notes changed:

  ````markdown
  # Home

  ```query title="Recently changed" show=notes sort=modified limit=20
  is:note
  ```
  ````

* **Created once**, as `Default.md` is: when the notes folder is created on a first start, and added to the samples. After that, Markling never writes it by itself. A `Home.md` deleted or renamed on purpose does not come back silently. Instead `/` says there is no home note and offers to create it with that content in one tap.
* **Addresses.** `/` shows it, with "Home" as the title. Its own address (`/Home`) works too. The Home buttons (top bar, bottom bar) lead to `/`.
* **Open points:**
  * Home itself shows up in its own "Recently changed" list after it is edited. The query syntax has no way yet to leave one note out by path. Possible fixes: such a term, or the widget leaving out the note it sits in ("This note" in "More for widgets" above).
  * Renaming or deleting Home from `/` must then open the fallback above, not a missing note.
  * The list of every note by folder goes away from Home. The search page covers it (`is:note`, sorted by name). A widget grouping notes by folder could bring it back if missed.

**Why later.** Not built yet. Requirements gets a new item (Viewing and editing, or Widgets) when it is.

## Keyboard shortcuts for formatting in the editor (2026-11-27)

**Today.** The editor has only CodeMirror's standard keys (editor.ts: the default and history keymaps, Tab to indent). Formatting is typed by hand, or comes from the phone toolbar (Requirements: 33), which offers no bold or italic. With a physical keyboard there is no quick way to make text bold.

**Idea.** Shortcuts for the common formatting. The keys below are only a first guess, `Mod` being Ctrl on Windows and Linux and Cmd on macOS. The actual ones get chosen when this is built, after checking how they work across browsers and systems. Each one wraps the selection in the Markdown marks, or removes them if the selection already has them. With nothing selected, it inserts the pair with the cursor between them, or wraps the word under the cursor:

* `Mod-b` bold (`**…**`), `Mod-i` italic (`*…*`).
* `Mod-Shift-x` strikethrough (`~~…~~`), `Mod-Shift-h` highlight (`==…==`), `Mod-e` inline code.
* `Mod-k` link: `[selection](|)` with the cursor in the parentheses. `Mod-Shift-k` wikilink, as the toolbar's button does (editor-commands.ts, `insertWikilink`).
* `Mod-Enter` toggles the task on the current line, as the toolbar's button does (`toggleTask`).
* `Mod-1` to `Mod-3` make the line a heading of that level, and `Mod-0` makes it plain text again.

**Open points:**

* **Choosing the keys.** Some of the keys above replace CodeMirror's own: `Mod-i` (select the enclosing syntax) and `Mod-Enter` (insert a blank line). Browsers use some of these keys too: `Mod-k` for the search bar, and `Mod-1`…`Mod-3` to switch tabs, which a page may not be able to override. Check each shortcut in Chrome, Firefox and Safari, and pick other keys where the browser wins.
* **Showing them.** A list of the shortcuts somewhere: a help page, or the tooltips of the toolbar buttons on desktop.

**Why later.** Notes are mostly written on the phone, where the toolbar matters more. This only affects desktop editing. Requirements gets a new item under editing when it is built.

## Check for known vulnerabilities in the dependency check (2026-11-27)

**When.** Once the app is mostly done, before it is relied on day to day.

**Today.** The daily dependency check (CLAUDE.md, "Keep dependencies up to date") only looks for newer versions: npm packages, the Bun image and the Debian base image. A known vulnerability in a version we still use, or in one of its indirect dependencies, would only be noticed by updating.

**Idea.** The same check also does a quick web search for known vulnerabilities (CVEs, security advisories) in the components used: Bun, Hono, markdown-it, CodeMirror and Lezer, SQLite as Bun bundles it, and the Debian base image. Anything found is fixed by updating, or written down with why it does not apply to Markling. The result goes into the log in dev-environment.md, as the version checks do. `bun audit`, which checks the installed packages against the npm advisory database, could cover the npm side.

**Then.** Add the step to CLAUDE.md's dependency rule.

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


## Revisit where attachments are kept (2026-11-26)

**Today.** A file attached to a note goes into an `attachments/` folder next to the note (decisions.md, "Notes folder layout"). When a note is moved to another folder, its attachments stay where they are, and its links are rewritten to point back to them (decisions.md, "Renaming and moving notes"). So after a few moves, a note's images can live far from it, and `attachments/` folders can hold files of notes that are elsewhere.

**To decide again**, together with the attachment manager (Requirements: 30) and renaming attachments (the rest of Requirements: 15):

* Move a note's attachments with it when no other note uses them (the index knows which notes use each file), and keep shared ones where they are.
* Or change the default location: one folder per note (`attachments/<note name>/`), a single top-level folder, or Obsidian's choices (same folder as the note, or a fixed folder).
* What a moved file does to links in other notes that use it: rewritten, as for notes.

## Query widget: plan for implementation (2026-11-26)

**Agreed design.** One generic widget covers Todo and Query (Requirements: 27). Tags stays a separate widget, for later.

* **Syntax:** a fenced block in the `query` language. The body is the query, as typed in the search box. Settings go on the opening line:

  ````markdown
  ```query title="This week" limit=5 show=tasks sort=name
  is:open due<=today+7
  ```
  ````

  * `title`: the card's heading (default: the query).
  * `limit`: rows per group (default 10).
  * `show`: `notes`, `tasks` or `files`, to show one group only (default: the groups the search page would show).
  * `sort`: `relevance`, `name` or `modified`, for notes. The default is relevance when the query has words or phrases, and name otherwise. Tasks keep their order, by due date.
* **Todo** is ```` ```query is:open ````. Overdue tasks are highlighted as on the search page (search-view.ts already does it).
* **View mode:** the block becomes a card.
  * The title links to the search page for the query, with the same sort.
  * The same groups as search: Notes, Tasks, Files. Rows are compact, with no snippets.
  * Each row opens at its line, and "N more" leads to the search page.
  * There are messages for nothing found, a query error, and offline.
* **Ticking tasks from a widget: yes**, with the same safety as ticking in a note (note-view.ts `toggleTask`).
* **Not indexed as tags:** a widget's `#tag` is inside code, so it doesn't tag the note that holds the widget.
* **Editor:** a plain code block with the `query` language label. No preview.

**Steps**

1. **Parsing the block** (new `src/shared/widgets.ts`): `parseWidget(info, body)` → `{ query, title, limit, show, sort }`, or an error for an unknown setting or bad value. `limit` is clamped to 1–100. Unit tests.
2. **Sort in search** (search-index.ts, search.ts): `search(query, limit, sort)`, and `GET /api/search?…&sort=name|modified|relevance`. This is a new parameter on the existing route, so the route table and server.test.ts are unchanged.
   * name: `ORDER BY n.name_key, n.path`.
   * modified: `ORDER BY n.mtime DESC, n.path`.
   * Tasks and files are unaffected. Tests, and a check in the benchmark at its largest size.
3. **Rendering** (markdown.ts): the `fence` renderer turns `info` starting with `query` into a placeholder `<div class="widget" data-query=… data-settings=… data-line=…>`. The renderer stays synchronous and keeps the source text as a fallback.
4. **Filling the cards** (new `src/client/widget-view.ts`): after a note renders, note-view.ts finds the placeholders and fetches `/api/search` for each, in parallel. It reuses search-view.ts's item builders, split out into small exported functions so the two look the same. The page doesn't jump: the card keeps a minimum height while loading. It refreshes each time the note is shown and after leaving the editor.
5. **Ticking** (widget-view.ts + `src/client/tasks.ts setTask`):
   * GET `/api/note?path=` for the task's note.
   * Check that the line is still that task (same text); otherwise say "This task changed: refreshed" and refresh the card.
   * `setTask`, then PUT with `base`. A 409 refreshes the card with a message.
   * Boxes in that card are disabled while saving, and the card refreshes afterwards.
   * If the task is in the note being shown, reload that note too (its own copy is now stale).
6. **Search page sort:** search-view.ts reads `&sort=` from its URL and passes it on, so the widget's title and "N more" show the same order. No sort control in the UI.
7. **Styles** (styles.css): the card has a light border and the same item list as search, compact, with 44px touch targets on phones. Check light and dark modes.
8. **Help and docs:**
   * the search help mentions the widget;
   * decisions.md gets a "Query widget" entry;
   * Requirements 27 says Todo is a query widget, with the `sort` setting;
   * a sample note in samples/notes shows a Todo, `#pinned` sorted by name, and recently changed notes.
9. **Check:** typecheck and tests. Test in the browser at phone and desktop sizes on a scratch copy of the samples: ticking, a conflict (change the file on disk between rendering and ticking), a bad query, `sort=modified` after an edit.

**Open for tomorrow.** No decisions are left, only details: whether "modified" rows show the date (suggested: yes, as "today" / "2 days ago" / the date), and the card's look on desktop.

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

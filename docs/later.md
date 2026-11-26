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
